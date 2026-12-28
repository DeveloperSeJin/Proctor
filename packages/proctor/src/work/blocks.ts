// 에이전트의 답(마크다운)을 뜻이 통하는 조각으로 나눈다: 문단, 목록 항목(딸린 줄 포함), 표, 코드 블록.
// 모델은 조각의 번호만 고르고 글은 원문 그대로 쓴다 (findings.ts). 순수 함수.

/** 조각 하나. */
export interface Block {
	/** 이 조각이 든 제목이나, 목록·표를 여는 줄 ("**남은 순서**", "비용:") */
	heading: string | undefined;
	/** 원문 그대로 */
	text: string;
}

/** 답을 조각들로. */
export function splitBlocks(text: string): Block[] {
	const blocks: Block[] = [];
	const lines = text.split("\n").map((line) => line.trimEnd());
	let title: string | undefined;
	let lead: string | undefined;
	let index = 0;
	const take = (more: (line: string) => boolean) => {
		const start = index++;
		while (index < lines.length && more(lines[index])) index++;
		return lines.slice(start, index).join("\n");
	};
	const add = (body: string) =>
		blocks.push({ heading: [title, lead].filter((part) => part !== undefined).join(" · ") || undefined, text: body });
	while (index < lines.length) {
		const line = lines[index];
		if (line === "") {
			index++;
		} else if (/^\s*```/.test(line)) {
			const start = index++;
			while (index < lines.length && !/^\s*```/.test(lines[index])) index++;
			index++;
			add(lines.slice(start, index).join("\n"));
		} else if (/^#{1,6}\s/.test(line)) {
			title = plain(line.replace(/^#+\s+/, ""));
			lead = undefined;
			index++;
		} else if (isTable(line)) {
			add(take(isTable));
		} else if (isItem(line)) {
			// 더 들여쓴 줄은 이 항목에 딸린 것이다
			const indent = indentOf(line);
			add(take((next) => next !== "" && indentOf(next) > indent));
		} else {
			const paragraph = take(
				(next) => next !== "" && !isItem(next) && !isTable(next) && !/^(#{1,6}\s|\s*```)/.test(next),
			);
			const next = lines.slice(index).find((following) => following !== "");
			// "**남은 순서**"처럼 굵은 글만 있거나, ":"로 끝나고 목록·표가 이어지면 여는 줄이다
			const opens = /^\*\*[^*]+\*\*(?:\s*\([^)]*\))?:?$/.test(paragraph);
			const introduces = paragraph.endsWith(":") && next !== undefined && (isItem(next) || isTable(next));
			if (opens || introduces) lead = plain(paragraph);
			else {
				lead = undefined;
				add(paragraph);
			}
		}
	}
	return blocks;
}

function isTable(line: string): boolean {
	return /^\s*\|.*\|$/.test(line);
}

function isItem(line: string): boolean {
	return /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(line);
}

function indentOf(line: string): number {
	return line.length - line.trimStart().length;
}

function plain(line: string): string {
	return line.replaceAll("**", "").replace(/:$/, "").trim();
}
