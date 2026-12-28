// 통과율 요약(summary.md): 자동 점검과 연구원님 표시를 합쳐 사례마다 통과 수를 센다.
import { formatDuration, type Mark, markKeys, type ReviewEntry } from "./review.ts";

/** 실행 하나의 판정. 표시가 덜 되었으면 pending. */
export type Verdict = { kind: "pass" } | { kind: "fail"; failed: string[] } | { kind: "pending"; failed: string[] };

/** 실행 하나를 판정한다: 모든 자동 점검과 모든 연구원님 점검이 통과해야 통과. */
export function judgeRun(entry: ReviewEntry, marks: Map<string, Mark>): Verdict {
	const keys = markKeys(entry);
	const failed = [
		...entry.autoResults.filter((result) => !result.pass).map((result) => result.label),
		...entry.evalCase.manual.filter((_, index) => marks.get(keys[index]) === "n"),
	];
	const unmarked = keys.some((key) => !marks.has(key));
	if (unmarked) return { kind: "pending", failed };
	return failed.length === 0 ? { kind: "pass" } : { kind: "fail", failed };
}

/** 요약 글을 만든다. 표시가 덜 된 실행이 있으면 그 수를 함께 보인다. */
export function renderSummary(
	entries: ReviewEntry[],
	marks: Map<string, Mark>,
	skipped: string[],
	title: string,
): string {
	const caseIds = [...new Set(entries.map((entry) => entry.evalCase.id))];
	const rows = caseIds.map((caseId) =>
		summaryRow(
			entries.filter((entry) => entry.evalCase.id === caseId),
			marks,
		),
	);
	return [
		`# ${title}`,
		"",
		"| 사례 | 통과 | 표시 안 됨 | 평균 시간 | 평균 도구 수 | 실패한 칸 (횟수) |",
		"|---|---|---|---|---|---|",
		...rows,
		...(skipped.length === 0 ? [] : ["", "재지 않은 사례", ...skipped.map((line) => `- ${line}`)]),
		"",
	].join("\n");
}

function summaryRow(runs: ReviewEntry[], marks: Map<string, Mark>): string {
	const verdicts = runs.map((run) => judgeRun(run, marks));
	const passed = verdicts.filter((verdict) => verdict.kind === "pass").length;
	const pending = verdicts.filter((verdict) => verdict.kind === "pending").length;
	const failures = new Map<string, number>();
	for (const verdict of verdicts)
		if (verdict.kind !== "pass")
			for (const label of verdict.failed) failures.set(label, (failures.get(label) ?? 0) + 1);
	const avgMs = average(runs.map((run) => run.meta.durationMs));
	const avgTools = average(runs.map((run) => run.trace.toolCalls.length));
	const failedText = [...failures].map(([label, count]) => `${label} (${count})`).join(", ");
	const evalCase = runs[0].evalCase;
	return `| ${evalCase.id} ${evalCase.title} | ${passed}/${runs.length} | ${pending} | ${formatDuration(avgMs)} | ${avgTools.toFixed(1)} | ${failedText} |`;
}

function average(values: number[]): number {
	return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}
