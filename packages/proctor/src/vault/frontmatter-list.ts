// 노트 앞머리(YAML)의 목록 하나에 항목을 더하고 빼는 순수 함수. 다른 줄은 한 글자도 바꾸지 않는다
// (YAML을 다시 쓰면 연구원님이 쓴 순서·주석이 바뀐다). 고친 글을 다시 읽어 바라던 목록이 될 때만 돌려준다.

/** 앞머리의 목록 하나: 이름과, 글에서 그 목록을 읽는 법 (앞머리를 읽을 수 없으면 undefined). */
export interface FrontmatterList {
	key: string;
	read: (text: string) => string[] | undefined;
	/** 값을 YAML 한 항목으로 */
	write: (item: string) => string;
}

/** 목록 끝에 더한다. key가 없으면 앞머리 끝에 넣는다. 이미 있거나 안전하게 더할 수 없으면 undefined. */
export function addListItem(text: string, list: FrontmatterList, item: string): string | undefined {
	const before = list.read(text);
	if (before === undefined || before.includes(item)) return undefined;
	const written = list.write(item);
	return edit(text, list, [...before, item], (lines, at, end) => {
		if (at < 0) return void lines.splice(end, 0, `${list.key}: ${written}`);
		const value = valueText(lines[at]);
		if (value.startsWith("[") && value.endsWith("]")) {
			const inner = value.slice(1, -1).trim();
			lines[at] = `${list.key}: [${inner === "" ? written : `${inner}, ${written}`}]`;
		} else if (value !== "") lines[at] = `${list.key}: [${value}, ${written}]`;
		else if (before.length === 0) lines[at] = `${list.key}: ${written}`;
		else {
			// 아래로 이어진 "- 값" 목록: 마지막 줄 다음에 같은 들여쓰기로
			const last = itemLines(lines, at, end).at(-1) ?? at;
			lines.splice(last + 1, 0, `${/^\s*/.exec(lines[last])?.[0] ?? ""}- ${written}`);
		}
	});
}

/** 목록에서 뺀다. 없거나 안전하게 뺄 수 없으면 undefined. */
export function removeListItem(text: string, list: FrontmatterList, item: string): string | undefined {
	const before = list.read(text);
	const index = before?.indexOf(item) ?? -1;
	if (before === undefined || index < 0) return undefined;
	const after = before.toSpliced(index, 1);
	return edit(text, list, after, (lines, at, end) => {
		if (at < 0) return;
		if (valueText(lines[at]) !== "" || after.length === 0) {
			const items = itemLines(lines, at, end);
			lines[at] = `${list.key}: [${after.map(list.write).join(", ")}]`;
			lines.splice(at + 1, items.length);
		} else lines.splice(itemLines(lines, at, end)[index], 1);
	});
}

function edit(
	text: string,
	list: FrontmatterList,
	wanted: string[],
	change: (lines: string[], at: number, end: number) => void,
): string | undefined {
	const lines = text.split("\n");
	const end = frontmatterEnd(lines);
	if (end === undefined) return undefined;
	change(lines, keyLine(lines, list.key, end), end);
	const result = lines.join("\n");
	return JSON.stringify(list.read(result)) === JSON.stringify(wanted) ? result : undefined;
}

/** 앞머리를 닫는 --- 줄. 앞머리가 없으면 undefined. */
export function frontmatterEnd(lines: string[]): number | undefined {
	if (lines[0]?.trim() !== "---") return undefined;
	const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
	return end < 0 ? undefined : end;
}

/** 앞머리에서 key가 있는 줄. 없으면 -1. */
export function keyLine(lines: string[], key: string, end: number): number {
	return lines.findIndex((line, index) => index > 0 && index < end && new RegExp(`^${key}\\s*:`).test(line));
}

function valueText(line: string): string {
	return line.replace(/^[^:]*:/, "").trim();
}

/** key 줄 바로 밑으로 이어진 "- " 줄들. */
function itemLines(lines: string[], at: number, end: number): number[] {
	const found: number[] = [];
	for (let line = at + 1; line < end && /^\s*-\s/.test(lines[line]); line++) found.push(line);
	return found;
}
