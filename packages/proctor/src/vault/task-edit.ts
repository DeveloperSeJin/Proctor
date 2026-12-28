// tasks.md 글을 고치는 순수 함수: 할 일 붙이기, 상태 바꾸기, 고치기, 지우기. 다른 줄은 한 글자도 건드리지 않는다.
import { isDate } from "./calendar-edit.ts";
import { commonIndent, parseTasks, type Task, type TaskPriority, type TaskStatus } from "./tasks.ts";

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

/** 바꿀 수 있는 상태인가 (other는 연구원님이 쓴 모르는 글자라 Proctor가 만들지 않는다). */
export function isSettableStatus(value: unknown): value is Exclude<TaskStatus, "other"> {
	return typeof value === "string" && value in MARK_BY_STATUS;
}

/** 다음 Proctor id: 이미 있는 proctor-N(옛 이름 glados-N) 중 가장 큰 N + 1. */
export function nextTaskId(tasks: Task[]): string {
	const numbers = tasks
		.map((task) => /^(?:proctor|glados)-(\d+)$/.exec(task.id ?? "")?.[1])
		.filter((n) => n !== undefined);
	return `proctor-${Math.max(0, ...numbers.map(Number)) + 1}`;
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

/** 화면이 본 할 일 하나. 파일의 그 자리가 이것과 다르면 그사이 고쳐진 것이다. */
export type SeenTask = Pick<Task, "line" | "raw" | "description">;

/** 고친 할 일. title에는 태그도 들어간다. */
export interface TaskChange extends NewTask {
	description: string[];
}

// 화면에서 고치지 않는 표시들. 고칠 때 그대로 옮긴다
const KEPT_MARKERS = /[⏳🛫✅➕❌]\s*\d{4}-\d{2}-\d{2}|🆔\s*\S+|🔁[^📅⏳🛫✅➕❌🆔🔺⏫🔼🔽⏬]*/gu;
const NEW_INDENT = "    ";

/** 할 일의 제목·태그·마감·우선순위·설명을 고친다. 그사이 바뀌었거나, 다시 읽었을 때 그 할 일이 되지 않으면 undefined. */
export function editTask(text: string, seen: SeenTask, change: TaskChange): string | undefined {
	const lines = text.split("\n");
	const found = findTask(lines, text, seen);
	if (found === undefined || (change.due !== undefined && !isDate(change.due))) return undefined;
	const eol = lines[seen.line].endsWith("\r") ? "\r" : "";
	const title = change.title.replace(/\s+/g, " ").trim();
	const raw = [
		title,
		...(change.priority === undefined ? [] : [EMOJI_BY_PRIORITY[change.priority]]),
		...(change.due === undefined ? [] : [`📅 ${change.due}`]),
		...[...seen.raw.matchAll(KEPT_MARKERS)].map((marker) => marker[0].trim()),
	].join(" ");
	const old = lines.slice(seen.line + 1, seen.line + 1 + found.description.length);
	const indent = commonIndent(old) || NEW_INDENT;
	// 빈 줄은 설명을 끊으므로 뺀다
	const description = change.description.map((line) => line.trimEnd()).filter((line) => line !== "");
	const head = `${lines[seen.line].slice(0, "- [ ] ".length)}${raw}${eol}`;
	lines.splice(seen.line, 1 + old.length, head, ...description.map((line) => `${indent}${line}${eol}`));
	const result = lines.join("\n");
	const read = parseTasks(result).find((task) => task.line === seen.line);
	// 제목에 📅 같은 표시를 적으면 다른 뜻이 된다
	const isRight =
		read !== undefined &&
		read.title !== "" &&
		read.due === change.due &&
		read.priority === change.priority &&
		read.id === found.id &&
		read.description.length === description.length;
	return isRight ? result : undefined;
}

/** 할 일을 설명까지 지운다. 그사이 바뀌었으면 undefined. */
export function removeTask(text: string, seen: SeenTask): string | undefined {
	const lines = text.split("\n");
	const found = findTask(lines, text, seen);
	return found === undefined ? undefined : lines.toSpliced(seen.line, 1 + found.description.length).join("\n");
}

function findTask(lines: string[], text: string, seen: SeenTask): Task | undefined {
	if (lines[seen.line] === undefined) return undefined;
	const found = parseTasks(text).find((task) => task.line === seen.line);
	const isSame = found?.raw === seen.raw && found.description.join("\n") === seen.description.join("\n");
	return isSame ? found : undefined;
}
