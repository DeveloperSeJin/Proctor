// tasks.md 글을 고치는 순수 함수: 할 일 한 줄 붙이기, 한 줄의 상태 글자 바꾸기. 다른 줄은 한 글자도 건드리지 않는다.
import { parseTasks, type Task, type TaskPriority, type TaskStatus } from "./tasks.ts";

/** 새 할 일. */
export interface NewTask {
	title: string;
	due: string | undefined;
	priority: TaskPriority | undefined;
}

const MARK_BY_STATUS: Record<Exclude<TaskStatus, "other">, string> = {
	todo: " ",
	doing: "/",
	review: "r",
	done: "x",
	cancelled: "-",
};

const EMOJI_BY_PRIORITY: Record<TaskPriority, string> = {
	highest: "🔺",
	high: "⏫",
	medium: "🔼",
	low: "🔽",
	lowest: "⏬",
};

/** 바꿀 수 있는 상태인가 (other는 연구원님이 쓴 모르는 글자라 GLaDOS가 만들지 않는다). */
export function isSettableStatus(value: unknown): value is Exclude<TaskStatus, "other"> {
	return typeof value === "string" && value in MARK_BY_STATUS;
}

/** 다음 GLaDOS id: 이미 있는 glados-N 중 가장 큰 N + 1. */
export function nextTaskId(tasks: Task[]): string {
	const numbers = tasks.map((task) => /^glados-(\d+)$/.exec(task.id ?? "")?.[1]).filter((n) => n !== undefined);
	return `glados-${Math.max(0, ...numbers.map(Number)) + 1}`;
}

/** 글 끝에 할 일 한 줄을 붙인다. 제목의 줄바꿈은 빈칸으로. */
export function appendTask(text: string, task: NewTask): string {
	const id = nextTaskId(parseTasks(text));
	const parts = [
		`- [ ] ${task.title.replace(/\s+/g, " ").trim()}`,
		...(task.priority === undefined ? [] : [EMOJI_BY_PRIORITY[task.priority]]),
		...(task.due === undefined ? [] : [`📅 ${task.due}`]),
		`🆔 ${id}`,
	];
	const body = text === "" || text.endsWith("\n") ? text : `${text}\n`;
	return `${body}${parts.join(" ")}\n`;
}

// Obsidian Tasks가 끝낸 날로 붙이는 표시
const DONE_DATE = /\s*✅\s*\d{4}-\d{2}-\d{2}/u;

/**
 * line 번째 줄의 상태 글자를 바꾼다. 그 줄이 화면이 본 raw와 다르면(그사이 고쳐짐) undefined.
 * 끝냄으로 바꾸면 "✅ 오늘"을 붙이고, 끝냄에서 다른 상태로 바꾸면 뗀다 (Obsidian Tasks와 같음).
 */
export function setTaskStatus(
	text: string,
	line: number,
	raw: string,
	status: Exclude<TaskStatus, "other">,
	today: string,
): string | undefined {
	const lines = text.split("\n");
	const found = /^([-*]) \[(.)\] (.*?)(\r?)$/.exec(lines[line] ?? "");
	if (found === null || found[3] !== raw) return undefined;
	let rest = found[3].replace(DONE_DATE, "");
	if (status === "done") rest = `${rest} ✅ ${today}`;
	lines[line] = `${found[1]} [${MARK_BY_STATUS[status]}] ${rest}${found[4]}`;
	return lines.join("\n");
}
