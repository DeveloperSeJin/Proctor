// 에이전트 결과 정리의 웹 쪽: 프로젝트마다 하나씩 뒤에서 돌리고, 화면은 얼마나 됐는지 묻는다.
//   GET  /api/findings/<p>   지금 상태
//   POST /api/findings/<p>   정리 시작 (도는 중이면 그대로)
import type { ServerResponse } from "node:http";
import { listProjects } from "../vault/project.ts";
import { collectFindings, type FindingsResult } from "../work/findings.ts";
import { runningRuns } from "../work/running.ts";
import type { Engine } from "./engine.ts";
import { sendJson } from "./http.ts";
import type { WorkContext } from "./work-routes.ts";

/** 한 프로젝트의 정리 상태. */
export interface FindingsStatus {
	running: boolean;
	done: number;
	total: number;
	result: FindingsResult | undefined;
	error: string | undefined;
}

const IDLE: FindingsStatus = { running: false, done: 0, total: 0, result: undefined, error: undefined };

/** 정리를 돌리고 상태를 기억한다. 모델 하나를 나눠 쓰므로 프로젝트들을 차례로 돌린다. */
export class FindingsJobs {
	/** 설정을 바꾸면 server.ts가 새것으로 바꾼다. 도는 정리는 앞의 것으로 마친다 */
	context: WorkContext;
	private readonly statuses = new Map<string, FindingsStatus>();
	private last: Promise<unknown> = Promise.resolve();

	constructor(context: WorkContext) {
		this.context = context;
	}

	status(project: string): FindingsStatus {
		return this.statuses.get(project) ?? IDLE;
	}

	/** 정리를 줄 세운다. 이미 도는 프로젝트면 그것을 기다린다. */
	start(project: string, engine: Pick<Engine, "ask">): Promise<unknown> {
		if (this.status(project).running) return this.last;
		const set = (change: Partial<FindingsStatus>) =>
			this.statuses.set(project, { ...this.status(project), ...change });
		set({ ...IDLE, running: true });
		this.last = this.last
			.then(() =>
				collectFindings({
					...this.context,
					project,
					ask: (prompt) => engine.ask(prompt),
					now: new Date(),
					onProgress: (done, total) => set({ done, total }),
				}),
			)
			.then(
				(result) => set({ running: false, result }),
				(error: unknown) => set({ running: false, error: error instanceof Error ? error.message : String(error) }),
			);
		return this.last;
	}
}

/** /api/findings/<p>. */
export function handleFindings(
	method: string | undefined,
	response: ServerResponse,
	project: string,
	jobs: FindingsJobs,
	engine: Engine | undefined,
): void {
	if (method === "POST" && engine === undefined) {
		sendJson(response, 503, { error: "engine not ready" });
	} else if (method === "POST" && engine !== undefined) {
		void jobs.start(project, engine);
		sendJson(response, 202, jobs.status(project));
	} else if (method === "GET") {
		sendJson(response, 200, jobs.status(project));
	} else {
		sendJson(response, 404, { error: "not found" });
	}
}

const EVERY_MINUTES = 10;

/**
 * 10분마다 새로 끝난 답을 정리한다. 모델이 이 컴퓨터에서 돌 때만 (아니면 세션 글이 저절로 밖으로 나간다),
 * 그리고 도는 실험이 없을 때만 (GPU·메모리를 나눠 쓰지 않으려고). 멈추는 함수를 돌려준다.
 */
export function scheduleFindings(
	context: WorkContext,
	jobs: FindingsJobs,
	engine: () => Engine | undefined,
	onError: (error: unknown) => void,
): () => void {
	const timer = setInterval(() => void tidy(context, jobs, engine()).catch(onError), EVERY_MINUTES * 60 * 1000);
	timer.unref();
	return () => clearInterval(timer);
}

/** 지금 저절로 정리해도 되면 모든 프로젝트를 정리하고 true. */
export async function tidy(
	context: WorkContext,
	jobs: Pick<FindingsJobs, "start">,
	engine: Pick<Engine, "ask" | "isLocal"> | undefined,
): Promise<boolean> {
	if (engine === undefined || !engine.isLocal()) return false;
	const { runs } = await runningRuns({ ...context, servers: [], now: new Date() });
	if (runs.length > 0) return false;
	// 작업 폴더가 없는 프로젝트에는 모을 세션이 없다
	const projects = (await listProjects(context.vaultRoot)).filter((project) => project.code.length > 0);
	for (const project of projects) await jobs.start(project.name, engine);
	return true;
}
