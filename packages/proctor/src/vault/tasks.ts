// tasks.md(Obsidian Tasks 형식)의 할 일을 읽는다. 줄은 고치지 않고, 알아보는 표시만 뽑는다 (docs/record.md 2장).
// 예: - [/] EEG 전처리 #실험 ⏫ 📅 2026-10-01 🆔 rpm-12

/** 할 일 상태. [ ] 할 일 · [/] 진행 · [r] 검토 · [x] 완료 · [-] 취소(Obsidian Tasks), 그 밖의 글자는 other. */
export type TaskStatus = "todo" | "doing" | "review" | "done" | "cancelled" | "other";

/** Obsidian Tasks의 우선순위 표시. */
export type TaskPriority = "highest" | "high" | "medium" | "low" | "lowest";

/** 할 일 한 줄과 그 아래 들여쓴 설명. */
export interface Task {
	/** 파일 안 줄 번호 (0부터) */
	line: number;
	status: TaskStatus;
	/** [ ] 안의 글자 그대로 */
	mark: string;
	/** 표시(태그·날짜·우선순위·id)를 뺀 제목 */
	title: string;
	/** 체크박스 뒤 글 전체 그대로 */
	raw: string;
	id: string | undefined;
	/** 마감 📅 YYYY-MM-DD */
	due: string | undefined;
	priority: TaskPriority | undefined;
	tags: string[];
	/** 들여쓴 줄들 (모두에 있는 앞 공백을 뺀 글. 더 들여쓴 것은 남는다) */
	description: string[];
}

const STATUS_BY_MARK: Record<string, TaskStatus> = {
	" ": "todo",
	"/": "doing",
	r: "review",
	x: "done",
	X: "done",
	"-": "cancelled",
};

const PRIORITY_BY_EMOJI: Record<string, TaskPriority> = {
	"🔺": "highest",
	"⏫": "high",
	"🔼": "medium",
	"🔽": "low",
	"⏬": "lowest",
};

// 맨 앞(들여쓰기 없음)의 체크박스 줄만 할 일로 본다. 들여쓴 줄은 바로 위 할 일의 설명
const TASK_LINE = /^[-*] \[(.)\] (.*)$/;

/** tasks.md 글에서 할 일을 순서대로 뽑는다. */
export function parseTasks(text: string): Task[] {
	const tasks: Task[] = [];
	const lines = text.split(/\r?\n/);
	lines.forEach((line, index) => {
		const found = TASK_LINE.exec(line);
		if (found !== null) {
			tasks.push(taskFromLine(index, found[1], found[2]));
			return;
		}
		const last = tasks.at(-1);
		if (last !== undefined && /^\s+\S/.test(line) && last.line + last.description.length + 1 === index)
			last.description.push(line.trimEnd());
	});
	for (const task of tasks) {
		const indent = commonIndent(task.description);
		task.description = task.description.map((line) => line.slice(indent.length));
	}
	return tasks;
}

/** 모든 줄이 함께 갖는 앞 공백. */
export function commonIndent(lines: string[]): string {
	const indents = lines.map((line) => /^\s*/.exec(line)?.[0] ?? "");
	return indents.reduce((common, indent) => {
		let length = 0;
		while (length < common.length && common[length] === indent[length]) length++;
		return common.slice(0, length);
	}, indents[0] ?? "");
}

function taskFromLine(line: number, mark: string, raw: string): Task {
	const priorityEmoji = Object.keys(PRIORITY_BY_EMOJI).find((emoji) => raw.includes(emoji));
	return {
		line,
		status: STATUS_BY_MARK[mark] ?? "other",
		mark,
		title: titleOf(raw),
		raw,
		id: /🆔\s*(\S+)/u.exec(raw)?.[1],
		due: /📅\s*(\d{4}-\d{2}-\d{2})/u.exec(raw)?.[1],
		priority: priorityEmoji === undefined ? undefined : PRIORITY_BY_EMOJI[priorityEmoji],
		tags: [...raw.matchAll(/(?:^|\s)#([^\s#]+)/gu)].map((tag) => tag[1]),
		description: [],
	};
}

// 표시: 날짜 붙은 이모지(📅 마감 ⏳ 예정 🛫 시작 ✅ 끝남 ➕ 만듦 ❌ 취소), 🆔 id, 🔁 반복 규칙, 우선순위, 태그
const TAG = /(?:^|\s)#[^\s#]+/gu;
const MARKERS = [
	/[📅⏳🛫✅➕❌]\s*\d{4}-\d{2}-\d{2}/gu,
	/🆔\s*\S+/gu,
	/🔁[^📅⏳🛫✅➕❌🆔🔺⏫🔼🔽⏬]*/gu,
	/[🔺⏫🔼🔽⏬]/gu,
];

/** 표시를 모두 뺀 제목. */
function titleOf(raw: string): string {
	return titleWithTags(raw).replace(TAG, " ").replace(/\s+/g, " ").trim();
}

/** 제목과 태그 (고칠 때 한 칸에 보이는 글). */
export function titleWithTags(raw: string): string {
	return MARKERS.reduce((text, marker) => text.replace(marker, " "), raw)
		.replace(/\s+/g, " ")
		.trim();
}

/** 끝나지 않은 할 일인가 (완료·취소가 아님). */
export function isOpen(task: Task): boolean {
	return task.status !== "done" && task.status !== "cancelled";
}
