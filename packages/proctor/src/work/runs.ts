// 감시 에이전트(agent/proctor_agent.py)가 남긴 실험 실행 기록에서 그날 것을 읽는다: <홈>/.proctor-agent/events/<날짜>.jsonl.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { WATCHERS } from "../old-names.ts";
import { localDate } from "../vault/today.ts";
import type { WorkHome } from "./homes.ts";

/** 실험 실행 하나. */
export interface RunDigest {
	run: string;
	/** 시작 시각 (ISO) */
	start: string;
	command: string;
	cwd: string;
	/** 돌린 컴퓨터의 홈 폴더 */
	home: string | undefined;
	/** 공유 서버에서 돌렸으면 그 별칭 */
	server: string | undefined;
	commit: string | undefined;
	/** 커밋하지 않은 변경이 있는 채로 돌았는가 */
	dirty: boolean;
	log: string | undefined;
	/** 지금까지 쓴 GPU들 */
	gpus: string[];
	/** 끝 기록. 없으면 아직 돌거나 감시가 꺼져 있다 */
	end: RunEnd | undefined;
}

/** 실행의 끝 기록. */
export interface RunEnd {
	/** 끝난 것을 알아챈 시각 (ISO) */
	at: string;
	seconds: number;
	/** run 도우미로 돌렸을 때만 안다 */
	exitCode: number | undefined;
	/** 로그의 마지막 줄 (빈 줄 빼고) */
	lastLine: string | undefined;
	/** 짧은 로그면 그 전체, 아니면 없음 */
	wholeLog: string[] | undefined;
	/** 로그의 끝부분만 있으면 그것 (rpm-agent의 기록) */
	partialLog: string[] | undefined;
	metrics: RunMetric[];
}

/** 로그에 나온 이름=숫자 하나. min·max는 nan·inf를 뺀 범위. */
export interface RunMetric {
	name: string;
	/** 로그에 적힌 그대로 */
	last: string;
	min: number | null;
	max: number | null;
	count: number;
}

/** 그날 시작했거나 끝난 실행을 시작한 순서로. */
export async function readRunsOn(date: string, home: WorkHome): Promise<RunDigest[]> {
	return (await readRuns(home)).filter((run) => isOn(run, date));
}

/** 홈 하나의 모든 실행을 시작한 순서로. 에이전트를 쓰지 않는 홈이면 빈 목록. */
export async function readRuns(home: WorkHome): Promise<RunDigest[]> {
	const folders = WATCHERS.map(({ folder }) => join(home.root, folder, "events"));
	const texts = await Promise.all(folders.map(readEvents));
	return digestRuns(texts.join(""));
}

/** 폴더 하나의 기록을 날짜 순서로 이은 글. 폴더가 없으면 빈 글. */
async function readEvents(folder: string): Promise<string> {
	let names: string[];
	try {
		names = await readdir(folder);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
		throw error;
	}
	const texts = await Promise.all(names.sort().map((name) => readFile(join(folder, name), "utf8")));
	return texts.join("");
}

/** 그날 시작했거나 끝났는가. */
export function isOn(run: RunDigest, date: string): boolean {
	return [run.start, run.end?.at].some((time) => time !== undefined && localDate(new Date(time)) === date);
}

/** 기록 줄들을 실행마다 하나로 묶는다. 깨진 줄(쓰는 중)은 건너뛴다. */
export function digestRuns(text: string): RunDigest[] {
	const runs = new Map<string, RunDigest>();
	const ends = new Map<string, RunEnd>();
	const gpus = new Map<string, string[]>();
	const git = new Map<string, Pick<RunDigest, "commit" | "dirty">>();
	for (const line of text.split("\n")) {
		const event = parseEvent(line);
		if (event === undefined) continue;
		if (event.gpus !== undefined) gpus.set(event.run, event.gpus);
		if (event.event === "git") git.set(event.run, { commit: event.commit, dirty: event.dirty === true });
		else if (event.event === "start")
			runs.set(event.run, {
				run: event.run,
				start: event.at,
				command: event.command ?? "",
				cwd: event.cwd ?? "",
				home: event.home,
				server: undefined,
				commit: event.git?.commit,
				dirty: (event.git?.diff_bytes ?? 0) > 0,
				log: event.log ?? undefined,
				gpus: [],
				end: undefined,
			});
		else if (event.event === "end")
			ends.set(event.run, {
				at: event.at,
				seconds: event.seconds ?? 0,
				exitCode: event.exit_code ?? undefined,
				lastLine: event.log_tail?.findLast((tail) => tail.trim() !== ""),
				wholeLog: event.log_whole === true ? event.log_tail : undefined,
				partialLog: event.log_partial === true ? event.log_tail : undefined,
				metrics: event.metrics ?? [],
			});
	}
	return [...runs.values()]
		.map((run) => ({ ...run, ...git.get(run.run), end: ends.get(run.run), gpus: gpus.get(run.run) ?? [] }))
		.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** 에이전트가 쓰는 줄 (proctor_agent.py의 Watcher). gpus = 쓰는 GPU가 늘어남. */
interface AgentEvent {
	event: "start" | "gpus" | "git" | "end" | "snapshot";
	run: string;
	at: string;
	command?: string;
	cwd?: string | null;
	home?: string;
	log?: string | null;
	git?: { commit: string; diff_bytes: number } | null;
	seconds?: number;
	gpus?: string[];
	exit_code?: number | null;
	log_tail?: string[];
	log_whole?: boolean;
	/** 아래 셋은 rpm-agent의 기록을 바꾼 줄에만 (servers/rpm-agent.ts) */
	log_partial?: boolean;
	commit?: string;
	dirty?: boolean;
	metrics?: RunMetric[];
}

function parseEvent(line: string): AgentEvent | undefined {
	if (line.trim() === "") return undefined;
	try {
		return JSON.parse(line) as AgentEvent;
	} catch {
		return undefined;
	}
}
