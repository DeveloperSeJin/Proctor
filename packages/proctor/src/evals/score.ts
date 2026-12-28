// 평가 채점: 실행 기록을 읽어 자동 점검을 하고 review.md(연구원님 표시지)와 summary.md(통과율)를 쓴다.
// 쓰는 법: node packages/proctor/src/evals/score.ts --out <run.ts의 결과 폴더>. 표시 뒤 다시 돌리면 표시가 반영된다.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type EvalCase, loadCases } from "./cases.ts";
import { type RunMeta, runAutoChecks } from "./checks.ts";
import { parseMarks, type ReviewEntry, renderReview } from "./review.ts";
import { renderSummary } from "./summary.ts";
import { parseTrace, type RunTrace } from "./trace.ts";

const CASES_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../../evals/cases.json");

/** outDir의 실행을 모두 채점해 review.md·summary.md를 쓴다. 지난 표시는 review.md에서 읽어 지키며 다시 쓴다. */
export function scoreEvals(outDir: string): void {
	const cases = loadCases(CASES_PATH);
	const entries = loadEntries(outDir, cases);
	const reviewPath = join(outDir, "review.md");
	const marks = existsSync(reviewPath) ? parseMarks(readFileSync(reviewPath, "utf8")) : new Map();
	writeFileSync(reviewPath, renderReview(entries, marks));
	const skipped = cases.flatMap((evalCase) =>
		evalCase.skip === undefined ? [] : [`${evalCase.id} ${evalCase.title}: ${evalCase.skip}`],
	);
	const options = readJson<{ model: string; provider: string; thinking: string; extension?: string }>(
		join(outDir, "options.json"),
	);
	const title = `평가 요약 · ${options.provider}/${options.model} · thinking ${options.thinking} · ${options.extension ?? "확장 없음 (Pi 그대로)"}`;
	writeFileSync(join(outDir, "summary.md"), renderSummary(entries, marks, skipped, title));
	console.log(`Wrote ${reviewPath} and ${join(outDir, "summary.md")} (${entries.length} runs, ${marks.size} marks)`);
}

/** runs/<사례>-<회차>/ 폴더를 사례 순서·회차 순서로 읽는다. 이어 붙인 사례는 앞 실행의 기록도 함께 넣는다. */
function loadEntries(outDir: string, cases: EvalCase[]): ReviewEntry[] {
	const runsDir = join(outDir, "runs");
	const traces = new Map<string, RunTrace>();
	const entries: ReviewEntry[] = [];
	const runIds = readdirSync(runsDir).filter((name) => existsSync(join(runsDir, name, "meta.json")));
	for (const evalCase of cases) {
		const ids = runIds.filter((id) => id.startsWith(`${evalCase.id}-`)).sort((a, b) => repOf(a) - repOf(b));
		for (const runId of ids) {
			const meta = readJson<RunMeta>(join(runsDir, runId, "meta.json"));
			const trace = parseTrace(readFileSync(join(runsDir, runId, "events.jsonl"), "utf8"));
			traces.set(runId, trace);
			const prior = evalCase.continues === undefined ? undefined : traces.get(`${evalCase.continues}-${meta.rep}`);
			const input = { evalCase, meta, trace, prior };
			entries.push({ ...input, runId, autoResults: runAutoChecks(input) });
		}
	}
	return entries;
}

function repOf(runId: string): number {
	return Number(runId.slice(runId.lastIndexOf("-") + 1));
}

function readJson<T>(path: string): T {
	return JSON.parse(readFileSync(path, "utf8")) as T;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: "string" } } });
	if (values.out === undefined) throw new Error("Usage: score.ts --out <eval output folder>");
	scoreEvals(resolve(values.out));
}
