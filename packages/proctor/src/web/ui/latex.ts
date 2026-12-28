// 논문에서 붙여 넣은 LaTeX 글을 화면 요소로: 표(table·tabular)와 글 꾸밈(\textbf 등). 수식은 math.ts.
// 모르는 명령은 지우지 않고 쓰인 그대로 보인다. HTML 글을 만들지 않고 React 요소로만 옮긴다.

import { createElement as h, type ReactNode } from "react";
import { t } from "../../language.ts";
import { renderMath } from "./math.ts";

const TABULAR = "tabular\\*?|tabularx|tabulary|longtable";
/** 표의 시작. 이름이 같은 \end까지가 표 하나다. */
const TABLE_START = new RegExp(`\\\\begin\\{(table\\*?|${TABULAR})\\}`);

/** 글을 표와 표가 아닌 부분으로 나눈다. 잘려서 \end가 없는 표는 빈 줄이나 글 끝까지로 본다. */
export function splitTables(text: string): { table: boolean; text: string }[] {
	const parts: { table: boolean; text: string }[] = [];
	let rest = text;
	for (let start = TABLE_START.exec(rest); start !== null; start = TABLE_START.exec(rest)) {
		const close = `\\end{${start[1]}}`;
		const from = rest.slice(start.index);
		const end = from.indexOf(close);
		const blank = from.search(/\n\s*\n/);
		const length = end >= 0 ? end + close.length : blank >= 0 ? blank : from.length;
		if (start.index > 0) parts.push({ table: false, text: rest.slice(0, start.index) });
		parts.push({ table: true, text: from.slice(0, length) });
		rest = from.slice(length);
	}
	if (rest !== "") parts.push({ table: false, text: rest });
	return parts;
}

interface Cell {
	text: string;
	align: string;
	columns: number;
	rows: number;
}

/** 표 하나. 줄을 하나도 읽지 못하면 undefined (앞부분만 남은 표 등). */
export function renderTable(tex: string, key: number): ReactNode {
	const source = withoutComments(tex);
	const rows = readRows(source);
	if (rows.length === 0) return undefined;
	const caption = captionOf(source);
	return h(
		"div",
		{ key, className: "tex-table" },
		h(
			"table",
			null,
			caption === undefined ? null : h("caption", null, ...renderLatexText(caption)),
			h(
				"tbody",
				null,
				...rows.map(({ ruled, cells }, index) =>
					h(
						"tr",
						{ key: index, className: ruled ? "ruled" : undefined },
						...cells.map((cell, at) =>
							h(
								"td",
								{
									key: at,
									colSpan: cell.columns,
									rowSpan: cell.rows,
									style: { textAlign: cell.align as "left" | "center" | "right" },
								},
								...renderLatexText(cell.text),
							),
						),
					),
				),
			),
		),
	);
}

/** 표를 한 줄에 적을 때의 이름: 설명, 없으면 첫 줄의 칸 이름들. */
export function tableLabel(tex: string): string {
	const source = withoutComments(tex);
	const caption = captionOf(source);
	if (caption !== undefined) return t`표: ${caption}`;
	const names = readRows(source)[0]?.cells.map((cell) => cell.text.trim()) ?? [];
	return names.length === 0 ? t`LaTeX 표` : t`표: ${names.filter((name) => name !== "").join(", ")}`;
}

// 한 줄로 눌러 적은 표에서는 %가 어디까지인지 알 수 없어 그대로 둔다
function withoutComments(tex: string): string {
	return tex.includes("\n") ? tex.replace(/(?<!\\)%.*$/gm, "") : tex;
}

function captionOf(tex: string): string | undefined {
	const found = /\\caption\*?\s*(?:\[[^\]]*\])?\s*(?=\{)/.exec(tex);
	return found === null ? undefined : group(tex, found.index + found[0].length)?.text;
}

/** at의 {…} 안쪽 글과 그 뒤 자리. 짝이 없으면 undefined. */
function group(tex: string, at: number): { text: string; end: number } | undefined {
	if (tex[at] !== "{") return undefined;
	let depth = 0;
	for (let index = at; index < tex.length; index++) {
		if (tex[index] === "\\") index++;
		else if (tex[index] === "{") depth++;
		else if (tex[index] === "}" && --depth === 0) return { text: tex.slice(at + 1, index), end: index + 1 };
	}
	return undefined;
}

/** 이어진 {…}를 count개까지 읽는다. */
function groups(tex: string, at: number, count: number): { texts: string[]; end: number } {
	const texts: string[] = [];
	let end = at;
	while (texts.length < count) {
		const next = group(tex, end + (/^\s*/.exec(tex.slice(end))?.[0].length ?? 0));
		if (next === undefined) break;
		texts.push(next.text);
		end = next.end;
	}
	return { texts, end };
}

const RULE =
	/^\s*\\(?:(?:hline|toprule|midrule|bottomrule|addlinespace|cline|cmidrule|specialrule|noalign|rowcolor)(?![a-zA-Z]))(?:\([^)]*\)|\[[^\]]*\]|\{[^}]*\})*/;

function readRows(tex: string): { ruled: boolean; cells: Cell[] }[] {
	const start = new RegExp(`\\\\begin\\{(${TABULAR})\\}(?:\\s*\\[[^\\]]*\\])?`).exec(tex);
	if (start === null) return [];
	const from = start.index + start[0].length;
	// tabular*와 tabularx는 너비를 먼저 받는다
	const count = /\*|x|y/.test(start[1]) ? 2 : 1;
	const head = groups(tex, from, count);
	const aligns = columnAligns(head.texts.at(-1) ?? "");
	const end = tex.indexOf(`\\end{${start[1]}}`, head.end);
	const rows: { ruled: boolean; cells: Cell[] }[] = [];
	// 위 줄의 \multirow가 덮는 칸: 열 번호 → 남은 줄 수
	const covered = new Map<number, number>();
	for (const line of splitTop(tex.slice(head.end, end < 0 ? undefined : end), "\\\\")) {
		let text = line.replace(/^\*?\s*\[[^\]]*\]/, "");
		let ruled = false;
		for (let rule = RULE.exec(text); rule !== null; rule = RULE.exec(text)) {
			ruled ||= !/rowcolor|addlinespace|noalign/.test(rule[0]);
			text = text.slice(rule[0].length);
		}
		if (text.trim() === "") continue;
		const cells: Cell[] = [];
		let column = 0;
		for (const part of splitTop(text, "&")) {
			const left = covered.get(column) ?? 0;
			if (left > 0) covered.set(column, left - 1);
			const cell = readCell(part, aligns[column] ?? "left");
			if (left === 0 || cell.text !== "") cells.push(cell);
			if (cell.rows > 1) covered.set(column, cell.rows - 1);
			column += cell.columns;
		}
		rows.push({ ruled, cells });
	}
	return rows;
}

function readCell(part: string, align: string): Cell {
	const cell: Cell = { text: part.trim(), align, columns: 1, rows: 1 };
	const wide = /^\\multicolumn\s*(?=\{)/.exec(cell.text);
	if (wide !== null) {
		const { texts } = groups(cell.text, wide[0].length, 3);
		if (texts.length === 3) {
			cell.columns = spanOf(texts[0]);
			cell.align = columnAligns(texts[1])[0] ?? align;
			cell.text = texts[2].trim();
		}
	}
	const tall = /^\\multirow\s*(?:\[[^\]]*\])?\s*(?=\{)/.exec(cell.text);
	if (tall !== null) {
		const { texts } = groups(cell.text.replace(/\}\s*\[[^\]]*\]\s*\{/, "}{"), tall[0].length, 3);
		if (texts.length === 3) {
			cell.rows = spanOf(texts[0]);
			cell.text = texts[2].trim();
		}
	}
	return cell;
}

function spanOf(text: string): number {
	return Math.min(100, Math.max(1, Math.abs(Number.parseInt(text, 10)) || 1));
}

const ALIGN: Record<string, string> = { c: "center", r: "right", R: "right", C: "center", S: "right" };

/** 열 지정({l|rr@{}}, *{3}{c} 등)에서 열마다의 맞춤. */
function columnAligns(spec: string): string[] {
	const repeated = spec.replace(/\*\{(\d+)\}\{([^{}]*)\}/g, (_match, times: string, columns: string) =>
		columns.repeat(Math.min(100, Number(times))),
	);
	const aligns: string[] = [];
	for (let index = 0; index < repeated.length; index++) {
		const letter = repeated[index];
		if (/[@!><]/.test(letter)) index = (group(repeated, index + 1)?.end ?? index + 1) - 1;
		else if (/[a-zA-Z]/.test(letter)) {
			aligns.push(ALIGN[letter] ?? "left");
			index = (group(repeated, index + 1)?.end ?? index + 1) - 1;
		}
	}
	return aligns;
}

/** 중괄호 밖의 구분자(\\ 또는 &)로 나눈다. */
function splitTop(tex: string, separator: "\\\\" | "&"): string[] {
	const parts: string[] = [];
	let depth = 0;
	let from = 0;
	for (let index = 0; index < tex.length; index++) {
		if (depth === 0 && tex.startsWith(separator, index)) {
			parts.push(tex.slice(from, index));
			index += separator.length - 1;
			from = index + 1;
		} else if (tex[index] === "\\") index++;
		else if (tex[index] === "{") depth++;
		else if (tex[index] === "}") depth = Math.max(0, depth - 1);
	}
	parts.push(tex.slice(from));
	return parts;
}

// 안쪽 글을 감싸는 명령 → 요소
const WRAP: Record<string, string> = {
	textbf: "strong",
	textit: "em",
	textsl: "em",
	emph: "em",
	underline: "u",
	texttt: "code",
	textsuperscript: "sup",
	textsubscript: "sub",
};
// 안쪽 글만 남기는 명령 → 버리는 앞 인자 수
const UNWRAP: Record<string, number> = {
	text: 0,
	textrm: 0,
	textsf: 0,
	textsc: 0,
	textnormal: 0,
	mbox: 0,
	makecell: 0,
	shortstack: 0,
	url: 0,
	textcolor: 1,
	colorbox: 1,
	href: 1,
	rotatebox: 1,
	scalebox: 1,
	resizebox: 2,
};
// 화면에서는 뜻이 없는 명령 → 함께 버리는 인자 수
const DROP: Record<string, number> = {
	label: 1,
	cellcolor: 1,
	color: 1,
	vspace: 1,
	hspace: 1,
	centering: 0,
	raggedright: 0,
	raggedleft: 0,
	noindent: 0,
	arraybackslash: 0,
	tiny: 0,
	scriptsize: 0,
	footnotesize: 0,
	small: 0,
	normalsize: 0,
	large: 0,
	Large: 0,
};
const SWITCH: Record<string, string> = { bf: "strong", bfseries: "strong", it: "em", itshape: "em", em: "em" };
const TOKEN =
	/(?<!\\)\$(?<math>(?:\\.|[^$\\])+)\$|\\\((?<paren>.+?)\\\)|\\(?<name>[a-zA-Z]+)\*?\s*|\\(?<symbol>[%&_#${}\\ ,;:!])|(?<brace>\{)|(?<dash>-{2,3})|(?<tie>~)|(?<open>``)|(?<close>'')/gs;

/** 표 칸과 설명 같은 LaTeX 글. 안의 수식과 글 꾸밈을 요소로 바꾼다. */
export function renderLatexText(tex: string): ReactNode[] {
	const parts: ReactNode[] = [];
	const token = new RegExp(TOKEN);
	let last = 0;
	for (let found = token.exec(tex); found !== null; found = token.exec(tex)) {
		const made = readToken(tex, found);
		if (made === undefined) continue;
		if (found.index > last) parts.push(tex.slice(last, found.index));
		parts.push(...made.parts);
		last = made.end;
		token.lastIndex = made.end;
	}
	if (last < tex.length) parts.push(tex.slice(last));
	return parts;
}

/** 찾은 자리의 요소들과 그 뒤 자리. 쓰인 그대로 두어야 하면 undefined. */
function readToken(tex: string, found: RegExpExecArray): { parts: ReactNode[]; end: number } | undefined {
	const { math, paren, name, symbol, brace, dash, tie, open, close } = found.groups ?? {};
	const key = found.index;
	const end = found.index + found[0].length;
	if (math !== undefined || paren !== undefined) {
		const drawn = renderMath(math ?? paren, false, key);
		return drawn === undefined ? undefined : { parts: [drawn], end };
	}
	if (dash !== undefined) return { parts: [dash === "--" ? "–" : "—"], end };
	if (tie !== undefined) return { parts: ["\u00a0"], end };
	if (open !== undefined || close !== undefined) return { parts: [open === undefined ? "”" : "“"], end };
	if (symbol !== undefined) {
		if (symbol === "\\") return { parts: [h("br", { key })], end };
		return { parts: [/[%&_#${}]/.test(symbol) ? symbol : symbol === "!" ? "" : " "], end };
	}
	if (brace !== undefined) {
		const inside = group(tex, key);
		return inside === undefined
			? undefined
			: { parts: renderLatexText(inside.text).map(keyed(key)), end: inside.end };
	}
	if (name === undefined) return undefined;
	if (Object.hasOwn(SWITCH, name))
		return { parts: [h(SWITCH[name], { key }, ...renderLatexText(tex.slice(end)))], end: tex.length };
	if (Object.hasOwn(DROP, name)) return { parts: [], end: groups(tex, end, DROP[name]).end };
	const skipped = Object.hasOwn(WRAP, name) ? 0 : Object.hasOwn(UNWRAP, name) ? UNWRAP[name] : undefined;
	if (skipped !== undefined) {
		const { texts, end: after } = groups(tex, end, skipped + 1);
		if (texts.length !== skipped + 1) return undefined;
		const inner = renderLatexText(texts[skipped]);
		return {
			parts: Object.hasOwn(WRAP, name) ? [h(WRAP[name], { key }, ...inner)] : inner.map(keyed(key)),
			end: after,
		};
	}
	// \pm, \uparrow처럼 수식 밖에 적은 기호. 인자가 있는 모르는 명령(\cite{…})은 그대로 둔다
	if (tex[end] === "{") return undefined;
	const drawn = renderMath(`\\${name}`, false, key);
	return drawn === undefined ? undefined : { parts: [drawn], end };
}

/** 안쪽에서 만든 요소의 key가 바깥 것과 겹치지 않게 감싼다. */
function keyed(key: number): (part: ReactNode, index: number) => ReactNode {
	return (part, index) => (typeof part === "string" ? part : h("span", { key: `${key}-${index}` }, part));
}
