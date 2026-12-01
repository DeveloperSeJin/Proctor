// research_today 도구 글과 웹의 마크다운 렌더러 시험.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isValidElement } from "react";
import type { TodayData } from "../src/vault/today.ts";
import { describeToday } from "../src/vault/tool.ts";
import { renderInline } from "../src/web/ui/markdown.ts";

const TODAY: TodayData = {
	date: "2026-12-01",
	projects: [{ name: "EEG", title: "EEG 감정 인식" }],
	tasks: [
		{
			project: "EEG",
			projectTitle: "EEG 감정 인식",
			title: "피드백 반영",
			status: "review",
			due: "2026-11-28",
			priority: undefined,
			tags: [],
			overdue: true,
		},
		{
			project: "EEG",
			projectTitle: "EEG 감정 인식",
			title: "논문 읽기",
			status: "todo",
			due: undefined,
			priority: "high",
			tags: [],
			overdue: false,
		},
	],
	events: [{ date: "2026-12-01", time: "14:00", title: "랩미팅", tags: [], end: undefined, project: "EEG" }],
	warnings: [],
};

describe("describeToday", () => {
	it("states the date and marks overdue tasks so the model does not compare dates itself", () => {
		assert.equal(
			describeToday(TODAY),
			[
				"Today: 2026-12-01 (Tue)",
				"Open tasks (2):",
				"- OVERDUE (due 2026-11-28) | 피드백 반영 | project: EEG 감정 인식 | status: review",
				"- no due date | 논문 읽기 | project: EEG 감정 인식 | status: todo | priority: high",
				"Events, next 14 days (1):",
				"- 2026-12-01 14:00 | 랩미팅 | project: EEG",
			].join("\n"),
		);
	});
});

describe("renderInline", () => {
	it("makes bold and code elements and keeps the rest as text", () => {
		const parts = renderInline("p는 **0.003**이고 `scipy`로 셈");
		assert.equal(parts.length, 5);
		assert.equal(parts[0], "p는 ");
		assert.ok(isValidElement(parts[1]) && parts[1].type === "strong");
		assert.ok(isValidElement(parts[3]) && parts[3].type === "code");
	});

	it("keeps markup from the model as plain text (React escapes it)", () => {
		assert.deepEqual(renderInline("<script>alert(1)</script>"), ["<script>alert(1)</script>"]);
	});
});
