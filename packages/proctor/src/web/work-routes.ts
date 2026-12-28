// 작업 모으기의 웹 쪽: POST /api/work/collect {date?}와, 서버가 켜져 있는 동안 하루 한 번 모으기 (docs/plan.md 4장 13번).
import type { IncomingMessage, ServerResponse } from "node:http";
import { fetchGitHub } from "../github/activity.ts";
import type { GitHubClient } from "../github/client.ts";
import { type AgentServer, fetchAgentEvents, type RunSsh } from "../servers/agent-runs.ts";
import { fetchAgentSessions, fetchFromServers } from "../servers/agent-sessions.ts";
import { addDays } from "../vault/calendar.ts";
import { localDate } from "../vault/today.ts";
import { type CollectResult, collectWork } from "../work/collect.ts";
import type { WorkHome } from "../work/homes.ts";
import { readJson, sendJson, stringField } from "./http.ts";

/** 모으기에 필요한 것. */
export interface WorkContext {
	vaultRoot: string;
	ledgerPath: string;
	homes: WorkHome[];
	servers: AgentServer[];
	/** GitHub 연결. undefined = 꺼짐 */
	github: GitHubClient | undefined;
	/** GitHub에서 읽은 것을 두는 폴더 */
	githubDir: string;
}

/** 서버와 GitHub에서 새 기록을 가져온다. 문제마다 글 하나. */
async function fetchOutside(context: WorkContext): Promise<string[]> {
	const problems = await Promise.all([fetchFromServers(context.servers), fetchFromGitHub(context)]);
	return problems.flat();
}

function fetchFromGitHub(context: WorkContext): Promise<string[]> {
	const { github: client, githubDir: dir, vaultRoot } = context;
	return fetchGitHub({ client, dir, vaultRoot, now: new Date() });
}

/** POST /api/work/collect: 그날(기본 오늘) 작업을 모아 결과를 돌려준다. */
export async function postCollect(
	request: IncomingMessage,
	response: ServerResponse,
	context: WorkContext,
): Promise<void> {
	const date = stringField(await readJson(request), "date") ?? localDate(new Date());
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return sendJson(response, 400, { error: "bad date" });
	const problems = await fetchOutside(context);
	const result = await collect(date, context);
	sendJson(response, 200, { ...result, unreachable: [...result.unreachable, ...problems] });
}

function collect(date: string, context: WorkContext): Promise<CollectResult> {
	return collectWork({ ...context, date });
}

// 서버와 GitHub의 기록을 가져오는 간격 (docs/servers.md 4장)
const FETCH_MINUTES = 10;

/** 10분마다 서버의 실행 기록과 AI 세션을 가져온다. 같은 문제는 한 번만 알린다. 멈추는 함수를 돌려준다. */
export function scheduleAgentFetch(
	context: Pick<WorkContext, "servers">,
	onError: (error: unknown) => void,
	runSsh?: RunSsh,
): () => void {
	if (context.servers.length === 0) return () => {};
	return repeatFetch(() => fetchFromServers(context.servers, runSsh), onError);
}

// 에이전트 칸을 보고 있는 동안 서버를 다시 보는 간격. 접속하지 못한 서버는 10분 뒤에
const WATCH_MINUTES = 1;

/** 연구원님이 에이전트 칸(오늘 화면에도 있음)을 보고 있을 때만 서버의 AI 세션과 실행 기록을 자주 가져온다. 칸을 읽을 때마다 부른다. */
export class ServerWatch {
	private readonly nextAt = new Map<string, number>();

	/** 볼 때가 된 서버에서 가져온다. 화면은 기다리지 않고, 다음에 읽을 때 새것을 본다. */
	async refresh(servers: AgentServer[], now: number, runSsh?: RunSsh): Promise<void> {
		await Promise.all(
			servers
				.filter((server) => now >= (this.nextAt.get(server.alias) ?? 0))
				.map(async (server) => {
					// 가져오는 동안에는 겹쳐 부르지 않는다
					this.nextAt.set(server.alias, Number.POSITIVE_INFINITY);
					// 실행 기록의 문제는 간격을 바꾸지 않는다: 감시만 꺼진 서버에서도 세션은 자주 본다. 알리는 것은 scheduleAgentFetch가 한다
					const [problem] = await Promise.all([
						fetchAgentSessions(server, runSsh),
						fetchAgentEvents(server, runSsh).catch(() => undefined),
					]);
					const minutes = problem === undefined ? WATCH_MINUTES : FETCH_MINUTES;
					this.nextAt.set(server.alias, now + minutes * 60_000);
				}),
		);
	}
}

/** 10분마다 GitHub를 새로 읽는다. 꺼져 있으면 아무것도 하지 않는다. */
export function scheduleGitHubFetch(context: WorkContext, onError: (error: unknown) => void): () => void {
	return context.github === undefined ? () => {} : repeatFetch(() => fetchFromGitHub(context), onError);
}

function repeatFetch(fetchAll: () => Promise<string[]>, onError: (error: unknown) => void): () => void {
	let known = new Set<string>();
	const timer = setInterval(
		() => {
			fetchAll().then((problems) => {
				for (const problem of problems) if (!known.has(problem)) onError(problem);
				known = new Set(problems);
			}, onError);
		},
		FETCH_MINUTES * 60 * 1000,
	);
	timer.unref();
	return () => clearInterval(timer);
}

// 하루 기록을 쓰는 시각 (그날 마지막 작업까지 넣으려고 자정 직전)
const DAILY_HOUR = 23;
const DAILY_MINUTE = 50;
// 켤 때 거슬러 모으는 날 수. Claude Code가 세션을 지우기까지의 기본 기간(30일)에 맞춤
const CATCH_UP_DAYS = 30;

/**
 * 하루 한 번 모으기: 켜자마자 지난 30일과 오늘을 모으고(꺼져 있던 동안 놓친 것 따라잡기), 그 뒤 매일 23:50에 그날을 모은다.
 * 연구원님이 고친 기록은 다시 쓰지 않으니 여러 번 모아도 된다. 멈추는 함수를 돌려준다.
 */
export function scheduleDailyCollect(context: WorkContext, onError: (error: unknown) => void): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const run = (date: string) => collect(date, context).catch(onError);
	const fetchRuns = async () => {
		for (const problem of await fetchOutside(context)) onError(problem);
	};
	const scheduleNext = () => {
		if (stopped) return;
		const now = new Date();
		const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), DAILY_HOUR, DAILY_MINUTE);
		if (next <= now) next.setDate(next.getDate() + 1);
		timer = setTimeout(() => {
			void fetchRuns()
				.catch(onError)
				.then(() => run(localDate(new Date())))
				.finally(scheduleNext);
		}, next.getTime() - now.getTime());
		timer.unref();
	};
	const today = localDate(new Date());
	const catchUp = async () => {
		await fetchRuns().catch(onError);
		for (let back = CATCH_UP_DAYS; back >= 0 && !stopped; back--) await run(addDays(today, -back));
	};
	void catchUp().finally(scheduleNext);
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}
