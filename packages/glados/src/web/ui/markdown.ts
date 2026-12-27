/// <reference lib="dom" />
// GLaDOS 답의 마크다운을 화면 요소로: 제목·목록·코드 블록·인용(접힌 콜아웃 포함)·표 줄·굵게·코드만 다룬다.
// 모델 글을 HTML로 넣지 않고 React 요소(글은 React가 이스케이프)로만 만들어, 글 속 태그·스크립트가 실행되지 않는다.
import { createElement as h, type ReactNode } from "react";

// Obsidian 이미지 줄: ![[파일.png]] 또는 ![[파일.png|300]]. 폴더가 붙어 있으면 파일 이름만 (attachments/에서 찾는다)
const IMAGE = /!\[\[(?:[^\]|]*\/)?([^\]|/]+\.(?:png|jpe?g|gif|webp))(?:\|[^\]]*)?\]\]/gi;

/** 글 속 Obsidian 이미지의 파일 이름들 (겹치지 않게). */
export function imagesIn(text: string): string[] {
	return [...new Set([...text.matchAll(IMAGE)].map((found) => found[1]))];
}

/** 마크다운 글을 줄 단위 블록 요소들로. imageUrl을 주면 이미지 줄을 그림으로 보인다. */
export function renderMarkdown(text: string, imageUrl?: (file: string) => string): ReactNode[] {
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
		if (line.startsWith(">")) {
			const quoted: string[] = [];
			for (; index < lines.length && lines[index].startsWith(">"); index++)
				quoted.push(lines[index].replace(/^> ?/, ""));
			index--;
			blocks.push(renderQuote(quoted, blocks.length));
			continue;
		}
		const images = imageUrl === undefined ? [] : imagesIn(line);
		if (imageUrl !== undefined && images.length > 0) {
			for (const file of images)
				blocks.push(h("img", { key: blocks.length, className: "md-image", src: imageUrl(file), alt: file }));
			if (line.replace(IMAGE, "").trim() === "") continue;
		}
		blocks.push(renderLine(line, blocks.length));
	}
	return blocks;
}

/** 인용 묶음. Obsidian 콜아웃 "[!note]- 제목"은 접고 펴는 칸으로 (-가 있으면 접힌 채). */
function renderQuote(lines: string[], key: number): ReactNode {
	const callout = /^\[!(\w+)\]([-+]?)\s*(.*)$/.exec(lines[0]);
	if (callout === null) return h("blockquote", { key }, ...renderMarkdown(lines.join("\n")));
	return h(
		"details",
		{ key, className: "callout", open: callout[2] !== "-" },
		h("summary", null, ...renderInline(callout[3] === "" ? callout[1] : callout[3])),
		...renderMarkdown(lines.slice(1).join("\n")),
	);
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
	// Obsidian 주석 한 줄 (GLaDOS 칸의 표시 등)은 보이지 않게
	if (/^%%.*%%$/.test(line)) return null;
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
