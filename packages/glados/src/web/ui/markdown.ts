/// <reference lib="dom" />
// GLaDOS 답의 마크다운을 화면 요소로: 제목·목록·코드 블록·표 줄·굵게·코드만 다룬다.
// 모델 글을 HTML로 넣지 않고 React 요소(글은 React가 이스케이프)로만 만들어, 글 속 태그·스크립트가 실행되지 않는다.
import { createElement as h, type ReactNode } from "react";

/** 마크다운 글을 줄 단위 블록 요소들로. */
export function renderMarkdown(text: string): ReactNode[] {
	const blocks: ReactNode[] = [];
	const lines = text.split("\n");
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		if (line.trimStart().startsWith("```")) {
			const code: string[] = [];
			for (index++; index < lines.length && !lines[index].trimStart().startsWith("```"); index++)
				code.push(lines[index]);
			blocks.push(h("pre", { key: blocks.length, className: "md-code" }, code.join("\n")));
			continue;
		}
		blocks.push(renderLine(line, blocks.length));
	}
	return blocks;
}

function renderLine(line: string, key: number): ReactNode {
	const heading = /^#{1,6}\s+(.*)$/.exec(line);
	if (heading !== null) return h("div", { key, className: "md-heading" }, ...renderInline(heading[1]));
	const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
	if (item !== null)
		return h(
			"div",
			{ key, className: "md-item", style: { paddingLeft: `${1 + Math.floor(item[1].length / 2)}em` } },
			...renderInline(item[2]),
		);
	if (/^\s*\|.*\|\s*$/.test(line)) {
		// 표의 구분 줄(|---|)은 빼고, 칸 사이를 넓게
		if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) return null;
		const cells = line.trim().slice(1, -1).split("|");
		return h(
			"div",
			{ key, className: "md-row" },
			...cells.map((cell, index) => h("span", { key: index }, ...renderInline(cell.trim()))),
		);
	}
	if (line.trim() === "") return h("div", { key, className: "md-gap" });
	return h("div", { key }, ...renderInline(line));
}

/** 줄 안의 `코드`와 **굵게**. 짝이 맞지 않으면 글 그대로. */
export function renderInline(text: string): ReactNode[] {
	const parts: ReactNode[] = [];
	const pattern = /`([^`]+)`|\*\*([^*]+)\*\*/g;
	let last = 0;
	for (const found of text.matchAll(pattern)) {
		const start = found.index ?? 0;
		if (start > last) parts.push(text.slice(last, start));
		parts.push(
			found[1] !== undefined ? h("code", { key: start }, found[1]) : h("strong", { key: start }, found[2] ?? ""),
		);
		last = start + found[0].length;
	}
	if (last < text.length) parts.push(text.slice(last));
	return parts;
}
