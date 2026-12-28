// Research PM의 감시 에이전트(rpm-agent 2.0.0)가 서버에 남긴 기록을 Proctor 감시의 줄 모양(work/runs.ts)으로 바꾼다. 순수 함수.
// 옮기지 않는 것 (12-27 진짜 기록 388개에서 확인):
// - 종료 코드: 모두 로그로 짐작한 값이고, 60%에서 끊긴 학습도 0(성공)으로 적혀 있다
// - 지표: 이름이 잘린다 (topk_recall → recall). 대신 로그 끝을 글자 그대로 옮긴다
import { normalizeFolder } from "../work/folder.ts";
import { maskSecrets } from "../work/secrets.ts";

/** rpm-agent의 한 줄 → Proctor 감시의 한 줄. 모르는 모양이면 undefined. home은 서버의 홈 폴더. */
export function convertRpmEvent(event: Record<string, unknown>, home: string): Record<string, unknown> | undefined {
	const { t: kind, id: run, ts: at } = event;
	if (typeof run !== "string" || typeof at !== "string") return undefined;
	const base = { run: `rpm-${run}`, at, recorded: at };
	const gpus = typeof event.gpus === "string" ? event.gpus.split(",").map((gpu) => gpu.trim()) : undefined;
	switch (kind) {
		case "start":
			return {
				...base,
				event: "start",
				command: maskSecrets(text(event.cmd) ?? ""),
				cwd: text(event.cwd),
				home: normalizeFolder(home),
				log: Array.isArray(event.logs) ? text(event.logs[0]) : undefined,
				gpus,
			};
		case "git":
			return {
				...base,
				event: "git",
				commit: text(event.commit),
				dirty: typeof event.dirty === "number" && event.dirty > 0,
			};
		case "gpu":
			return gpus === undefined ? undefined : { ...base, event: "gpus", gpus };
		case "end": {
			const tail = Array.isArray(event.tail) ? event.tail.filter((line) => typeof line === "string") : [];
			return {
				...base,
				event: "end",
				seconds: typeof event.sec === "number" ? event.sec : 0,
				log_tail: maskSecrets(lastBars(tail).join("\n")).split("\n"),
				log_partial: true,
			};
		}
		default:
			return undefined;
	}
}

// tqdm 진행 막대: " 60%|██████    | 1635/2722 [19:01<11:46, ...]"
const PROGRESS_BAR = /\d+%\|.*\|\s*\d+\/\d+ \[/;

/** 이어진 진행 막대는 마지막 것만. 터미널에서는 한 줄을 덮어쓴 것이라, 남은 25줄을 막대가 다 채운다. */
function lastBars(lines: string[]): string[] {
	return lines.filter((line, index) => !PROGRESS_BAR.test(line) || !PROGRESS_BAR.test(lines[index + 1] ?? ""));
}

function text(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}
