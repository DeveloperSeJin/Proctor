// 연구원님 표시지(review.md): 실행마다 마지막 답·도구 호출·자동 점검을 보이고, 말로 된 기대에 [y]/[n]을 받는다.
import { argText, type CheckResult, type RunInput } from "./checks.ts";

/** 연구원님 표시: y = 예(통과), n = 아니오(실패). 키는 `<실행 id>:<질문 번호>`. */
export type Mark = "y" | "n";

/** 표시지에 올릴 실행 하나. */
export interface ReviewEntry extends RunInput {
	runId: string;
	autoResults: CheckResult[];
}

/** 표시지 글을 만든다. marks에 있는 표시는 그대로 다시 넣어, 다시 채점해도 표시가 지워지지 않는다. */
export function renderReview(entries: ReviewEntry[], marks: Map<string, Mark>): string {
	const head = [
		"# 평가 표시지",
		"",
		"연구원님 점검의 `[ ]`를 `[y]`(예, 통과) 또는 `[n]`(아니오, 실패)로 바꾸고 `score.ts`를 다시 돌리면 `summary.md`가 나옵니다.",
		"줄 끝의 `<!-- m:... -->`는 지우지 마세요.",
	];
	return `${[...head, ...entries.flatMap((entry) => renderEntry(entry, marks))].join("\n")}\n`;
}

/** 표시지 글에서 표시를 읽는다. 아직 `[ ]`인 줄은 넣지 않는다. */
export function parseMarks(text: string): Map<string, Mark> {
	const marks = new Map<string, Mark>();
	for (const found of text.matchAll(/^- \[([yn])\] .*<!-- m:(\S+) -->$/gm)) marks.set(found[2], found[1] as Mark);
	return marks;
}

/** 실행 하나의 연구원님 점검 키 목록. */
export function markKeys(entry: ReviewEntry): string[] {
	return entry.evalCase.manual.map((_, index) => `${entry.runId}:${index}`);
}

function renderEntry(entry: ReviewEntry, marks: Map<string, Mark>): string[] {
	const { evalCase, meta, trace } = entry;
	const keys = markKeys(entry);
	return [
		"",
		`## ${entry.runId} ${evalCase.title}`,
		"",
		`요청: ${evalCase.prompt}`,
		`시간 ${formatDuration(meta.durationMs)} · 도구 ${trace.toolCalls.length}번 · 모델 ${meta.model} (thinking ${meta.thinking})`,
		"",
		"### 자동 점검",
		...entry.autoResults.map(
			(result) =>
				`- ${result.pass ? "통과" : "**실패**"} · ${result.label}${result.detail ? ` — ${clip(result.detail, 200)}` : ""}`,
		),
		"",
		"### 연구원님 점검",
		...evalCase.manual.map(
			(question, index) => `- [${marks.get(keys[index]) ?? " "}] ${question} <!-- m:${keys[index]} -->`,
		),
		"",
		"### 마지막 답",
		"~~~text",
		trace.finalAnswer.trim() || "(답 없음)",
		"~~~",
		"",
		"### 도구 호출",
		...(trace.toolCalls.length === 0 ? ["(없음)"] : []),
		...trace.toolCalls.map(
			(call, index) =>
				`${index + 1}. ${call.name}${call.isError ? " (오류)" : ""} \`${clip(oneLine(argText(call.args)), 300)}\` → ${clip(oneLine(call.resultText), 300)}`,
		),
	];
}

/** 밀리초를 "2분 13초"로. */
export function formatDuration(ms: number): string {
	const seconds = Math.round(ms / 1000);
	return seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
}

function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").replaceAll("`", "'").trim();
}

function clip(text: string, max: number): string {
	return text.length <= max ? text : `${text.slice(0, max)}…`;
}
