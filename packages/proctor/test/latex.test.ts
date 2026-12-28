// LaTeX 표·글 꾸밈·여러 줄 수식 시험: 논문에서 붙여 넣은 표, 잘린 표, 한 줄 제목.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasLatex, renderFirstLine, renderInline, renderMarkdown } from "../src/web/ui/markdown.ts";

const html = (nodes: ReactNode[]) => renderToStaticMarkup(createElement("div", null, ...nodes));
const count = (text: string, part: string) => text.split(part).length - 1;

const TABLE = `\\begin{table}[t]
  \\centering
  \\setlength{\\tabcolsep}{2pt}
  \\begin{tabular*}{\\columnwidth}{@{\\extracolsep{\\fill}}lrr@{}}
    \\hline % 머리
    \\textbf{Model} & \\textbf{Pred.} & $U_{x}$ \\\\
    \\hline
    \\multicolumn{3}{l}{\\textit{ZuCo}} \\\\
    A \\& B (50\\%) & 1,073 & -- \\\\[2pt]
    \\hline
  \\end{tabular*}
  \\caption{Counts for \\emph{real} input.}
  \\label{tab:x}
\\end{table}`;

describe("LaTeX tables", () => {
	it("draws rows, spans, alignment, styles and math, and keeps the text around", () => {
		const drawn = html(renderMarkdown(`앞\n${TABLE}\n\n이거 **맞아**?`));
		assert.equal(count(drawn, "<table"), 1);
		assert.equal(count(drawn, "<tr"), 3);
		assert.match(drawn, /<td[^>]*text-align:left"><strong>Model<\/strong><\/td><td[^>]*text-align:right">/);
		assert.match(drawn, /<td colSpan="3"[^>]*><em>ZuCo<\/em><\/td>/i);
		assert.match(drawn, />A &amp; B \(50%\)<\/td>.*1,073.*>–<\/td>/);
		assert.match(drawn, /<caption>Counts for <em>real<\/em> input\.<\/caption>/);
		assert.equal(count(drawn, "<math"), 1);
		assert.match(drawn, /<div>앞<\/div>.*이거 <strong>맞아<\/strong>\?/);
		assert.doesNotMatch(drawn, /\\|tab:x|머리/);
	});

	it("draws a table that was cut short, in quotes, and with rows covered by \\multirow", () => {
		assert.equal(count(html(renderMarkdown(TABLE.slice(0, TABLE.indexOf("1,073")))), "<tr"), 3);
		assert.equal(count(html(renderMarkdown(TABLE.replace(/^/gm, "> "))), "<table"), 1);
		const tall = html(
			renderMarkdown("\\begin{tabular}{|c|*{2}{r}|}\\multirow{2}{*}{X} & 1 & 2 \\\\ & 3 & 4 \\\\\\end{tabular}"),
		);
		assert.match(tall, /rowspan="2"/i);
		assert.equal(count(tall, "<td"), 5);
	});

	it("leaves tables in code as they were written", () => {
		const drawn = html(renderMarkdown(`\`\`\`latex\n${TABLE}\n\`\`\`\n\`\\begin{table}\` 뒤`));
		assert.equal(count(drawn, "<table"), 0);
		assert.match(drawn, /<code>\\begin\{table\}<\/code> 뒤/);
	});

	it("shows what was said with the table on one line, or else the table's name", () => {
		assert.equal(html(renderFirstLine(`${TABLE}\n\n이거 틀리지 않았냐?`)), "<div>이거 틀리지 않았냐?</div>");
		assert.equal(
			html(renderFirstLine(TABLE)),
			html(["표: Counts for ", createElement("span", { key: 0 }, createElement("em", null, "real")), " input."]),
		);
		assert.equal(
			html(renderInline("### 21:38 \\begin{table}[t] \\centering \\renewcommand{\\arrayst…")),
			"<div>### 21:38 LaTeX 표</div>",
		);
		assert.equal(html(renderFirstLine("## **제목** `x`\n둘째")), "<div><strong>제목</strong> <code>x</code></div>");
	});
});

describe("LaTeX outside $", () => {
	it("draws \\(…\\), \\[…\\], equation environments and text styles", () => {
		assert.equal(count(html(renderMarkdown("값 \\(x_1\\)과 \\textbf{굵게}")), "<math"), 1);
		assert.match(html(renderMarkdown("\\textbf{굵게}")), /<strong>굵게<\/strong>/);
		for (const text of [
			"\\[\nx = \\frac{1}{2}\n\\]",
			"\\begin{equation}\n\\label{eq:a}\nx = 1\n\\end{equation}",
			"\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}",
		])
			assert.equal(count(html(renderMarkdown(`앞\n${text}\n뒤`)), "<math"), 1, text);
	});

	it("draws math typed without $, as far as it can be read", () => {
		const drawn = html(renderInline("마지막 logp+\\lambda B 이걸로 \\lambda=0일 때"));
		assert.equal(count(drawn, "<math"), 2);
		assert.match(drawn, /<div>마지막 <math.*<\/math> 이걸로 <math.*<\/math>일 때<\/div>/);
		assert.match(html(renderInline("\\Delta_i=\\log P(y_i\\mid E),\\qquad \\bar…")), /<\/math> \\bar…<\/div>/);
		for (const text of ["D:\\alpha\\beta", "\\\\pi\\beta", "src\\work\\pi.ts 열기", "grep '\\btemp'"])
			assert.equal(count(html(renderInline(text)), "<math"), 0, text);
	});

	it("leaves unknown commands and unfinished blocks as they were written", () => {
		for (const text of ["\\cite{kim}", "\\[끝없음", "C:\\Users\\me", "\\textbf{끝없음"])
			assert.ok(html(renderMarkdown(text)).includes(text), text);
	});

	it("knows when a note has something to draw", () => {
		assert.equal(hasLatex("값 $x$"), true);
		assert.equal(hasLatex(`> ${TABLE.replaceAll("\n", "\n> ")}`), true);
		assert.equal(hasLatex("$5에서 $6, **굵게**, `$x$`"), false);
	});
});
