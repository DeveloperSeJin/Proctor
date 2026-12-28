/// <reference lib="dom" />
// Proctor 답의 마크다운을 화면 요소로: 제목·목록·코드 블록·인용(접힌 콜아웃 포함)·표 줄·굵게·코드·LaTeX(수식, 표, 글 꾸밈)만 다룬다.
// 모델 글을 HTML로 넣지 않고 React 요소(글은 React가 이스케이프)로만 만들어, 글 속 태그·스크립트가 실행되지 않는다.
import { createElement as h, isValidElement, type ReactNode } from "react";
import { renderLatexText, renderTable, splitTables, tableLabel } from "./latex.ts";
import { renderMath } from "./math.ts";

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
	// 여러 줄을 한 덩어리로 넣고, 그 마지막 줄 번호를 돌려준다
	const pushMath = (from: number, to: number): boolean => {
		const math = renderMath(displayMath(lines.slice(from, to + 1).join("\n")), true, blocks.length);
		if (math !== undefined) blocks.push(math);
		return math !== undefined;
	};
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		if (line.trimStart().startsWith("```")) {
			const code: string[] = [];
			for (index++; index < lines.length && !lines[index].trimStart().startsWith("```"); index++)
				code.push(lines[index]);
			blocks.push(h("pre", { key: blocks.length, className: "md-code" }, code.join("\n")));
			continue;
		}
		if (/^\s*\$\$/.test(line) && line.split("$$").length === 2) {
			// 여러 줄에 걸친 $$ 수식. 닫는 $$가 없으면 글 그대로 둔다
			const end = lines.findIndex((other, at) => at > index && other.includes("$$"));
			if (end > 0) {
				blocks.push(h("div", { key: blocks.length }, ...renderInline(lines.slice(index, end + 1).join("\n"))));
				index = end;
				continue;
			}
		}
		const close = mathEnd(line);
		if (close !== undefined) {
			const end = lines.findIndex((other, at) => at >= index && other.includes(close));
			if (end >= 0 && lines[end].trimEnd().endsWith(close) && pushMath(index, end)) {
				index = end;
				continue;
			}
		}
		// 표가 시작되는 줄이면 표 끝까지 함께 읽는다. 표 앞뒤의 글은 보통 글로
		if (!line.startsWith(">") && /\\begin\{(?:table|tabular|longtable)/.test(line.replace(/`[^`]*`/g, ""))) {
			const [first, second, ...others] = splitTables(lines.slice(index).join("\n"));
			const [before, table] = first.table ? ["", first.text] : [first.text, second.text];
			const drawn = renderTable(table, blocks.length + 1);
			if (drawn !== undefined) {
				if (before.trim() !== "") blocks.push(renderLine(before, blocks.length));
				blocks.push(h("div", { key: blocks.length }, drawn));
				const after = [...(first.table && second !== undefined ? [second] : []), ...others];
				const rest = after
					.map((part) => part.text)
					.join("")
					.replace(/^[ \t]*\n/, "");
				if (rest !== "") blocks.push(h("div", { key: blocks.length }, ...renderMarkdown(rest, imageUrl)));
				break;
			}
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

const MATH_BLOCK =
	/^\s*\\begin\{((?:equation|align|alignat|gather|multline|eqnarray|split|aligned|gathered|cases|[pbvBV]?matrix|array)\*?)\}/;

/** 줄이 여러 줄 수식(\[ 또는 \begin{equation} 등)의 시작이면 그 끝 표시. */
function mathEnd(line: string): string | undefined {
	if (/^\s*\\\[/.test(line)) return "\\]";
	const name = MATH_BLOCK.exec(line)?.[1];
	return name === undefined ? undefined : `\\end{${name}}`;
}

/** 여러 줄 수식에서 감싸는 \[ \]와 화면에 쓸모없는 \label을 뺀다. */
function displayMath(tex: string): string {
	return tex
		.trim()
		.replace(/^\\\[|\\\]$/g, "")
		.replace(/\\label\{[^}]*\}/g, "");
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
		const cells = line
			.trim()
			.slice(1, -1)
			.split(/(?<!\\)\|/)
			.map((cell) => cell.replaceAll("\\|", "|"));
		return h(
			"div",
			{ key, className: "md-row" },
			...cells.map((cell, index) => h("span", { key: index }, ...renderInline(cell.trim()))),
		);
	}
	// Obsidian 주석 한 줄 (Proctor 칸의 표시 등)은 보이지 않게
	if (/^%%.*%%$/.test(line)) return null;
	if (line.trim() === "") return h("div", { key, className: "md-gap" });
	return h("div", { key }, ...renderInline(line));
}

// 코드, $$수식$$, \(수식\), $수식$, 굵게, \textbf{…} 같은 글 꾸밈 순서로 찾는다 (코드 안의 $는 수식이 아니다).
// $수식$은 Obsidian처럼 $ 바로 안쪽이 빈칸이 아니고 닫는 $ 뒤가 숫자가 아닐 때만: "$5에서 $6"은 돈이다
const INLINE =
	/`(?<code>[^`]+)`|(?<!\\)\$\$(?<display>[^$]+)\$\$|(?<![\\$])\$(?<math>(?![\s$])(?:\\.|[^$\\\n`])*(?<!\s))\$(?![\d$])|\\\((?<paren>.+?)\\\)|\*\*(?<bold>(?:(?!\*\*).)+)\*\*|(?<styled>\\(?:textbf|textit|emph|underline|texttt)\{(?:[^{}]|\{[^{}]*\})*\})/g;

/** 줄 안의 `코드`, 수식, **굵게**. 짝이 맞지 않거나 읽을 수 없는 수식이면 글 그대로. */
export function renderInline(source: string): ReactNode[] {
	const parts: ReactNode[] = [];
	const text = namedTables(source);
	let last = 0;
	for (const found of text.matchAll(INLINE)) {
		const element = inlineElement(found.groups ?? {}, found.index);
		if (element === undefined) continue;
		if (found.index > last) parts.push(...renderBareMath(text.slice(last, found.index), last));
		parts.push(element);
		last = found.index + found[0].length;
	}
	if (last < text.length) parts.push(...renderBareMath(text.slice(last), last));
	return parts;
}

// \lambda=0처럼 수식 명령이 든 덩어리 (빈칸·한글에서 끊긴다)
const MATH_CHUNK = "[^\\s\\u3131-\\ud7a3`$…]*\\\\[a-zA-Z]{2,}[^\\s\\u3131-\\ud7a3`$…]*";
// 그런 덩어리가 이어지면 하나로. 사이나 뒤의 대문자 하나·숫자·연산자도 함께 (\lambda B, \alpha + 1)
const BARE_MATH = new RegExp(
	`${MATH_CHUNK}(?:[ \\t]+(?:${MATH_CHUNK}|[A-Z](?![^\\s\\u3131-\\ud7a3])|[-+=<>]|\\d+(?![^\\s\\u3131-\\ud7a3])))*`,
	"g",
);
const WINDOWS_PATH = /[A-Za-z]:\\|^\\\\|~\\/;

/** $ 없이 적은 수식. 뒤에서부터 줄여 가며 읽히는 데까지만 그리고, 읽히지 않으면(경로, 정규식 등) 글 그대로. */
function renderBareMath(text: string, offset: number): ReactNode[] {
	if (!text.includes("\\")) return [text];
	const parts: ReactNode[] = [];
	let last = 0;
	for (const found of text.matchAll(BARE_MATH)) {
		if (WINDOWS_PATH.test(found[0])) continue;
		const chunks = found[0].split(/(?<=\S)(?=[ \t])/);
		for (; chunks.length > 0; chunks.pop()) {
			const tex = chunks.join("");
			const math = /\\[a-zA-Z]{2,}/.test(tex) ? renderMath(tex, false, `bare-${offset + found.index}`) : undefined;
			if (math === undefined) continue;
			if (found.index > last) parts.push(text.slice(last, found.index));
			parts.push(math);
			last = found.index + tex.length;
			break;
		}
	}
	if (last < text.length) parts.push(text.slice(last));
	return parts;
}

function inlineElement(found: Record<string, string | undefined>, key: number): ReactNode {
	if (found.code !== undefined) return h("code", { key }, found.code);
	if (found.bold !== undefined) return h("strong", { key }, ...renderInline(found.bold));
	if (found.styled !== undefined) return h("span", { key }, ...renderLatexText(found.styled));
	return renderMath(found.display ?? found.paren ?? found.math ?? "", found.display !== undefined, key);
}

/** 한 줄 안의 표는 그릴 자리가 없으므로 이름으로 바꾼다 (코드 안은 그대로). */
function namedTables(text: string): string {
	if (!text.includes("\\begin{")) return text;
	return text
		.split(/(`[^`]+`)/)
		.map((part) =>
			part.startsWith("`")
				? part
				: splitTables(part)
						.map((piece) => (piece.table ? tableLabel(piece.text) : piece.text))
						.join(""),
		)
		.join("");
}

/** 그려서 보여 줄 수식이나 표가 있는 글인가. */
export function hasLatex(text: string): boolean {
	return renderMarkdown(text).some(hasDrawn);
}

function hasDrawn(node: ReactNode): boolean {
	if (Array.isArray(node)) return node.some(hasDrawn);
	if (!isValidElement<{ children?: ReactNode }>(node)) return false;
	return node.type === "math" || node.type === "table" || hasDrawn(node.props.children);
}

/** 글의 첫 줄만 한 줄로 (제목·미리보기). 표보다 함께 쓴 말이 먼저고, 표뿐이면 표의 이름. */
export function renderFirstLine(text: string): ReactNode[] {
	const parts = splitTables(text);
	const said = parts
		.filter((part) => !part.table)
		.flatMap((part) => part.text.split("\n"))
		.map((line) => line.replace(/^[#>\-+*\s]*\s/, "").trim())
		.find((line) => line !== "");
	const table = parts.find((part) => part.table);
	return renderInline(said ?? (table === undefined ? text : tableLabel(table.text)));
}
