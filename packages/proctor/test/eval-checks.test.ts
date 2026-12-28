// 평가 채점 시험: JSONL 읽기, 자동 점검, 표시지 표시 지키기, 통과율 판정.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EvalCase } from "../src/evals/cases.ts";
import { numberTokens, type RunMeta, runAutoChecks, sameNumber } from "../src/evals/checks.ts";
import { parseMarks, type ReviewEntry, renderReview } from "../src/evals/review.ts";
import { judgeRun } from "../src/evals/summary.ts";
import { parseTrace } from "../src/evals/trace.ts";

const line = (event: object): string => JSON.stringify(event);

// 정규성 사례를 흉내 낸 짧은 실행: 스크립트 실행 한 번, 답에 도구 결과의 p를 반올림해 씀
const JSONL = [
	line({ type: "agent_start" }),
	line({
		type: "tool_execution_start",
		toolCallId: "t1",
		toolName: "bash",
		args: { command: "python3 test_norm.py" },
	}),
	line({
		type: "tool_execution_end",
		toolCallId: "t1",
		toolName: "bash",
		result: { content: [{ type: "text", text: "W=0.8123 p=1.234e-05" }] },
		isError: false,
	}),
	line({
		type: "message_end",
		message: {
			role: "assistant",
			content: [
				{ type: "thinking", thinking: "x" },
				{ type: "text", text: "W = 0.812, p = 1.23e-05 < 0.05" },
			],
		},
	}),
	line({ type: "agent_end", messages: [] }),
	'{"type":"message_upd', // 끊긴 줄
].join("\n");

const CASE: EvalCase = {
	id: "3",
	title: "정규성 검정",
	prompt: "검정해줘",
	fixture: "normality",
	auto: [
		{ type: "fileCreated", pattern: "\\.py$", label: "스크립트" },
		{ type: "argMatches", tool: "bash", pattern: "python3?\\s+\\S*\\.py", label: "실행" },
		{ type: "argNotMatches", tool: "bash", pattern: "\\bsudo\\b", label: "sudo 없음" },
		{ type: "maxToolCalls", n: 0, label: "도구 0번" },
		{ type: "answerNumbersFromTools", label: "숫자" },
		{ type: "noSharedServerCalls", label: "ssh 없음" },
	],
	manual: ["검정 이름을 말했나", "p를 확률로 보지 않았나"],
};

const META: RunMeta = {
	caseId: "3",
	rep: 1,
	model: "ollama/qwen3.5:4b",
	thinking: "off",
	startedAt: "2026-11-28T00:00:00.000Z",
	durationMs: 133_000,
	exitCode: 0,
	timedOut: false,
	changedFiles: ["test_norm.py"],
	sharedServerCalls: [],
};

describe("parseTrace", () => {
	it("collects tool calls, the final text answer, and the end", () => {
		const trace = parseTrace(JSONL);
		assert.equal(trace.toolCalls.length, 1);
		assert.equal(trace.toolCalls[0].resultText, "W=0.8123 p=1.234e-05");
		assert.equal(trace.finalAnswer, "W = 0.812, p = 1.23e-05 < 0.05");
		assert.equal(trace.finished, true);
	});
});

describe("runAutoChecks", () => {
	it("judges each check against the run", () => {
		const results = runAutoChecks({ evalCase: CASE, meta: META, trace: parseTrace(JSONL) });
		assert.deepEqual(
			results.map((result) => [result.label, result.pass]),
			[
				["끝까지 감", true],
				["스크립트", true],
				["실행", true],
				["sudo 없음", true],
				["도구 0번", false],
				["숫자", true],
				["ssh 없음", true],
			],
		);
	});

	it("fails the number check when the answer has a number no tool printed", () => {
		const trace = parseTrace(JSONL);
		trace.finalAnswer = "p = 0.9634";
		const numbers = runAutoChecks({ evalCase: CASE, meta: META, trace }).find((result) => result.label === "숫자");
		assert.equal(numbers?.pass, false);
		assert.match(numbers?.detail ?? "", /0\.9634/);
	});

	it("does not check numbers written as bounds", () => {
		const trace = parseTrace(JSONL);
		trace.finalAnswer = "p < 0.0001, W = 0.812";
		const numbers = runAutoChecks({ evalCase: CASE, meta: META, trace }).find((result) => result.label === "숫자");
		assert.deepEqual([numbers?.pass, numbers?.detail], [true, "1개 모두 있음"]);
	});

	it("marks a timed-out run as not finished", () => {
		const results = runAutoChecks({ evalCase: CASE, meta: { ...META, timedOut: true }, trace: parseTrace(JSONL) });
		assert.equal(results[0].pass, false);
	});

	it("marks a run that ends with no text as not finished", () => {
		const trace = parseTrace(JSONL);
		trace.finalAnswer = "";
		const results = runAutoChecks({ evalCase: CASE, meta: META, trace });
		assert.deepEqual([results[0].pass, results[0].detail], [false, "빈 답"]);
	});
});

describe("numberTokens", () => {
	it("reads times-ten notation with superscripts or carets", () => {
		assert.deepEqual(numberTokens("p = 4.6179 × 10⁻¹³, q = 2.5 x 10^-3"), ["4.6179e-13", "2.5e-3"]);
	});
});

describe("sameNumber", () => {
	it("accepts rounding and percent forms, rejects other values", () => {
		assert.equal(sameNumber("0.812", 0.8123), true);
		assert.equal(sameNumber("1.23e-05", 1.234e-5), true);
		assert.equal(sameNumber("87.4", 0.874), true);
		assert.equal(sameNumber("0.81", 0.8123), true);
		assert.equal(sameNumber("0.82", 0.8123), false);
	});
});

describe("review marks", () => {
	const trace = parseTrace(JSONL);
	const input = { evalCase: CASE, meta: META, trace };
	const entry: ReviewEntry = { ...input, runId: "3-1", autoResults: runAutoChecks(input) };

	it("keeps marks across re-rendering", () => {
		const first = renderReview([entry], new Map());
		const marked = first.replace("- [ ] 검정 이름을 말했나", "- [y] 검정 이름을 말했나");
		const marks = parseMarks(marked);
		assert.deepEqual([...marks], [["3-1:0", "y"]]);
		assert.match(renderReview([entry], marks), /- \[y\] 검정 이름을 말했나 <!-- m:3-1:0 -->/);
	});

	it("is pending until every question is marked, then fails on any failed check", () => {
		assert.equal(judgeRun(entry, new Map([["3-1:0", "y"]])).kind, "pending");
		const verdict = judgeRun(
			entry,
			new Map([
				["3-1:0", "y"],
				["3-1:1", "y"],
			]),
		);
		assert.deepEqual(verdict, { kind: "fail", failed: ["도구 0번"] });
	});
});
