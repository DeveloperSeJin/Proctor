// research_today 도구 글과 웹의 마크다운 렌더러(접힌 콜아웃 포함) 시험.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TodayData } from "../src/vault/today.ts";
import { describeToday } from "../src/vault/tool.ts";
import { imagesIn, renderInline, renderMarkdown } from "../src/web/ui/markdown.ts";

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
	events: [
		{
			date: "2026-12-01",
			time: "14:00",
			title: "랩미팅",
			tags: [],
			end: undefined,
			weekly: false,
			raw: "",
			project: "EEG",
		},
	],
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

describe("math", () => {
	const html = (text: string) => renderToStaticMarkup(createElement("div", null, ...renderMarkdown(text)));
	const count = (text: string) => html(text).split("<math").length - 1;

	it("draws inline, bold and display math", () => {
		assert.equal(count("신호 $X$를 $f_\\theta:\\mathcal{X}\\to\\mathcal{Z}$로"), 2);
		assert.match(html("**역할($P(Y)$)만 한다**"), /<strong>역할\(<math.*<\/math>\)만 한다<\/strong>/);
		assert.match(html("$$D = \\frac{1}{5}$$"), /<math display="block"[\s\S]*<mfrac>/);
		assert.equal(count("앞\n$$\nD =\n\\sum_j x_j\n$$\n뒤"), 1);
		assert.equal(count("| 식 | $P(Y\\|E)$ |"), 1);
	});

	it("leaves money, code, unknown commands and unfinished math as they were written", () => {
		for (const text of ["$5에서 $6으로", "값 $ x $ 은", "\\$a$ b", "$\\nosuch{x}$", "$$\n끝없음"]) {
			assert.equal(count(text), 0, text);
			assert.ok(html(text).includes(text.split("\n")[0]), text);
		}
		assert.match(html("`echo $A $B$`"), /<code>echo \$A \$B\$<\/code>/);
	});

	it("does not turn math into links, pictures or markup", () => {
		for (const text of ["$\\href{javascript:alert(1)}{x}$", "$\\includegraphics{/x.png}$", "$\\text{<img src=x>}$"])
			assert.doesNotMatch(html(text), /<a |<img|href=/, text);
	});
});

describe("renderMarkdown", () => {
	it("folds Obsidian callouts written with a minus", () => {
		const blocks = renderMarkdown("앞\n> [!note]- 돌린 명령 (1)\n> - `ls`\n뒤");
		assert.equal(blocks.length, 3);
		const callout = blocks[1];
		assert.ok(isValidElement<{ open: boolean }>(callout) && callout.type === "details");
		assert.equal(callout.props.open, false);
	});
});

describe("images", () => {
	it("shows Obsidian image embeds only when it knows where they are", () => {
		const text = "앞\n![[attachments/그림 1.png|300]]\n![[논문.pdf]]";
		assert.deepEqual(imagesIn(text), ["그림 1.png"]);
		const blocks = renderMarkdown(text, (file) => `/i/${file}`);
		assert.equal(blocks.length, 3);
		assert.ok(isValidElement<{ src: string }>(blocks[1]) && blocks[1].props.src === "/i/그림 1.png");
	});
});
