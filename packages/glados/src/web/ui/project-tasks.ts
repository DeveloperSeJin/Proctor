/// <reference lib="dom" />
// 프로젝트 · 할 일 탭 (docs/design.md 8-2): 추가 칸, 진행 중 · 할 일 · 검토 · 끝남(접힘) 묶음, 줄을 펼치면 설명, 그 할 일로 쓴 연구노트(앞머리 task:), 상태 버튼, 수정과 삭제.
// 쓰기는 서버가 tasks.md의 그 할 일만 바꾼다. 그사이 Obsidian에서 바뀌었으면 쓰지 않고 다시 읽는다.

import { createElement as h, type ReactNode, useState } from "react";
import { say, t } from "../../language.ts";
import type { NoteSummary } from "../../vault/notes.ts";
import type { ProjectTask, ProjectView } from "../../vault/project-view.ts";
import type { TaskChange } from "../../vault/task-edit.ts";
import { type TaskPriority, type TaskStatus, titleWithTags } from "../../vault/tasks.ts";
import { addTask, createNote, deleteTask, editTask, type SaveResult, setTaskStatus } from "./api.ts";
import { todayLocal } from "./dates.ts";
import { renderInline, renderMarkdown } from "./markdown.ts";
import { routeHash } from "./route.ts";
import { byDue, STATUS_ICON } from "./task-display.ts";
import { Unfold } from "./unfold.ts";

type SettableStatus = Exclude<TaskStatus, "other">;

const GROUPS: { label: string; statuses: TaskStatus[]; collapsed: boolean }[] = [
	{ label: "진행 중", statuses: ["doing"], collapsed: false },
	{ label: "할 일", statuses: ["todo", "other"], collapsed: false },
	{ label: "검토", statuses: ["review"], collapsed: false },
	{ label: "끝남", statuses: ["done", "cancelled"], collapsed: true },
];

const STATUS_BUTTONS: { status: SettableStatus; label: string }[] = [
	{ status: "todo", label: "할 일" },
	{ status: "doing", label: "진행" },
	{ status: "review", label: "검토" },
	{ status: "done", label: "끝냄" },
];

/** 할 일 탭. onChanged는 쓴 뒤 볼트를 다시 읽는다. */
export function TasksTab(props: { name: string; view: ProjectView; onChanged: () => void }): ReactNode {
	const [message, setMessage] = useState<string | undefined>(undefined);
	const after = (result: SaveResult) => {
		setMessage(
			result.kind === "changed" ? t`그사이 볼트에서 tasks.md가 바뀌어 쓰지 않았습니다. 다시 읽었습니다.` : undefined,
		);
		props.onChanged();
		return result.kind === "ok";
	};
	const fail = (error: unknown) => {
		setMessage(t`쓰지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
		return false;
	};
	const openNote = (file: string) => {
		window.location.hash = routeHash({ kind: "project", name: props.name, tab: "notes", note: file });
	};
	const writeNote = (task: ProjectTask) =>
		createNote(props.name, { date: todayLocal(), title: task.title, body: "", task: task.id }).then((file) => {
			props.onChanged();
			openNote(file);
		}, fail);
	return h(
		"div",
		null,
		h(AddTaskForm, {
			onAdd: (task: Parameters<typeof addTask>[1]) => addTask(props.name, task).then(after).catch(fail),
		}),
		message === undefined ? null : h("p", { className: "notice warning" }, message),
		...GROUPS.map((group) =>
			h(TaskGroup, {
				key: group.label,
				label: say(group.label, "status"),
				collapsed: group.collapsed,
				tasks: props.view.tasks.filter((task) => group.statuses.includes(task.status)).sort(byDue),
				notes: props.view.notes,
				onOpenNote: openNote,
				onWriteNote: writeNote,
				onEdit: (task: ProjectTask, change: TaskChange) => editTask(props.name, task, change).then(after, fail),
				onDelete: (task: ProjectTask) => void deleteTask(props.name, task).then(after, fail),
				onStatus: (task: ProjectTask, status: SettableStatus) =>
					setTaskStatus(props.name, { line: task.line, raw: task.raw, status }).then(after).catch(fail),
			}),
		),
		h("p", { className: "faint small" }, t`볼트의 tasks.md와 같은 내용입니다. Obsidian에서 고쳐도 됩니다.`),
	);
}

function AddTaskForm(props: { onAdd: (task: Parameters<typeof addTask>[1]) => void }): ReactNode {
	const [title, setTitle] = useState("");
	const [due, setDue] = useState("");
	const [urgent, setUrgent] = useState(false);
	return h(
		"form",
		{
			className: "add-task",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				if (title.trim() === "") return;
				props.onAdd({
					title: title.trim(),
					due: due === "" ? undefined : due,
					priority: urgent ? "high" : undefined,
				});
				setTitle("");
				setDue("");
				setUrgent(false);
			},
		},
		h("input", {
			className: "grow",
			placeholder: t`할 일 추가`,
			value: title,
			onChange: (event: { target: { value: string } }) => setTitle(event.target.value),
		}),
		h("input", {
			type: "date",
			value: due,
			"aria-label": t`마감`,
			onChange: (event: { target: { value: string } }) => setDue(event.target.value),
		}),
		h(
			"label",
			{ className: "faint small check" },
			h("input", {
				type: "checkbox",
				checked: urgent,
				onChange: (event: { target: { checked: boolean } }) => setUrgent(event.target.checked),
			}),
			t`급함`,
		),
		h("button", { type: "submit", className: "secondary" }, t`추가`),
	);
}

/** 할 일 줄에서 하는 일. */
interface TaskActions {
	notes: NoteSummary[];
	onOpenNote: (file: string) => void;
	onWriteNote: (task: ProjectTask) => void;
	onStatus: (task: ProjectTask, status: SettableStatus) => void;
	/** 썼으면 true */
	onEdit: (task: ProjectTask, change: TaskChange) => Promise<boolean>;
	onDelete: (task: ProjectTask) => void;
}

function TaskGroup(props: { label: string; collapsed: boolean; tasks: ProjectTask[] } & TaskActions): ReactNode {
	const [open, setOpen] = useState(!props.collapsed);
	const { label, collapsed: _collapsed, tasks, ...actions } = props;
	if (tasks.length === 0) return null;
	return h(
		Unfold,
		{ as: "section", className: "section", state: `${open} ${tasks.map((task) => task.id ?? task.raw).join("\n")}` },
		h(
			"h2",
			null,
			h(
				"button",
				{ type: "button", className: "link group-toggle", onClick: () => setOpen(!open) },
				`${open ? "▾" : "▸"} ${label} ${tasks.length}`,
			),
		),
		...(open
			? // 줄 번호만으로 가르면, 하나를 지웠을 때 다음 할 일이 그 펼친 모습을 물려받는다
				tasks.map((task) => h(TaskRow, { key: task.id ?? `${task.line} ${task.raw}`, task, ...actions }))
			: []),
	);
}

function TaskRow(props: { task: ProjectTask } & TaskActions): ReactNode {
	const { task } = props;
	const [expanded, setExpanded] = useState(false);
	const [mode, setMode] = useState<"read" | "edit" | "delete">("read");
	const button = (label: string, onClick: () => void, className = "secondary") =>
		h("button", { key: label, type: "button", className, onClick }, label);
	const notes = task.id === undefined ? [] : props.notes.filter((note) => note.task === task.id);
	const urgent = task.priority === "high" || task.priority === "highest";
	return h(
		Unfold,
		{ className: "task", state: `${expanded} ${mode}` },
		h(
			"button",
			{
				type: "button",
				className: "row row-button",
				onClick: () => setExpanded(!expanded),
				"aria-expanded": expanded,
			},
			h("span", { className: `status ${task.status}` }, STATUS_ICON[task.status]),
			h(
				"span",
				{ className: task.status === "done" || task.status === "cancelled" ? "title faint" : "title" },
				...renderInline(task.title),
			),
			urgent ? h("span", { className: "pill" }, t`급함`) : null,
			...task.tags.map((tag) => h("span", { key: tag, className: "tag" }, `#${tag}`)),
			h("span", { className: "grow" }),
			task.due === undefined
				? null
				: h(
						"span",
						{ className: task.overdue ? "due overdue" : "due" },
						task.overdue ? t`${task.due.slice(5)} 지남` : task.due.slice(5),
					),
		),
		expanded && mode === "edit"
			? h(EditTaskForm, {
					task,
					onCancel: () => setMode("read"),
					onSave: async (seen: ProjectTask, change: TaskChange) => {
						if (await props.onEdit(seen, change)) setMode("read");
					},
				})
			: null,
		expanded && mode !== "edit"
			? h(
					Unfold,
					{ className: "task-detail", state: mode },
					...(task.description.length === 0
						? [h("p", { key: "none", className: "faint small" }, t`설명 없음 ([수정]에서 적을 수 있습니다)`)]
						: [
								h(
									"div",
									{ key: "description", className: "md" },
									...renderMarkdown(task.description.join("\n")),
								),
							]),
					...notes.map((note) =>
						h(
							"button",
							{
								key: note.file,
								type: "button",
								className: "row row-button",
								onClick: () => props.onOpenNote(note.file),
							},
							h("span", { className: "date mono" }, note.date?.slice(5) ?? ""),
							h("span", { className: "title" }, ...renderInline(note.title)),
						),
					),
					h(
						"div",
						{ className: "buttons" },
						// 번호(🆔)가 있어야 노트와 이어진다
						task.id === undefined
							? null
							: h(
									"button",
									{ type: "button", className: "secondary", onClick: () => props.onWriteNote(task) },
									t`오늘 연구노트 쓰기`,
								),
						...STATUS_BUTTONS.filter((button) => button.status !== task.status).map((button) =>
							h(
								"button",
								{
									key: button.status,
									type: "button",
									className: "secondary",
									onClick: () => props.onStatus(task, button.status),
								},
								say(button.label, "status"),
							),
						),
						button(t`수정`, () => setMode("edit")),
						button(t`삭제`, () => setMode("delete")),
					),
					mode === "delete"
						? h(
								"div",
								{ className: "buttons" },
								h(
									"span",
									{ className: "small" },
									t`이 할 일을 ${task.description.length === 0 ? "" : t`설명까지 `}지울까요? 되살릴 수 없습니다.${notes.length === 0 ? "" : t` 연구노트는 남습니다.`}`,
								),
								button(t`취소`, () => setMode("read")),
								button(t`지우기`, () => props.onDelete(task), "decide"),
							)
						: null,
				)
			: null,
	);
}

const PRIORITIES: { value: TaskPriority | ""; label: string }[] = [
	{ value: "", label: "보통" },
	{ value: "highest", label: "가장 급함 🔺" },
	{ value: "high", label: "급함 ⏫" },
	{ value: "medium", label: "조금 높음 🔼" },
	{ value: "low", label: "낮음 🔽" },
	{ value: "lowest", label: "가장 낮음 ⏬" },
];

type Change = { target: { value: string } };

/** 할 일 고치기. 그사이 볼트에서 바뀐 것을 알아보게, 처음 본 할 일을 기억해 함께 보낸다. */
function EditTaskForm(props: {
	task: ProjectTask;
	onSave: (seen: ProjectTask, change: TaskChange) => void;
	onCancel: () => void;
}): ReactNode {
	const [seen] = useState(props.task);
	const [title, setTitle] = useState(titleWithTags(seen.raw));
	const [due, setDue] = useState(seen.due ?? "");
	const [priority, setPriority] = useState<string>(seen.priority ?? "");
	const [description, setDescription] = useState(seen.description.join("\n"));
	return h(
		"form",
		{
			className: "event-form task-detail",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				props.onSave(seen, {
					title,
					due: due === "" ? undefined : due,
					priority: PRIORITIES.find((option) => option.value === priority)?.value || undefined,
					description: description.split("\n"),
				});
			},
		},
		h("input", {
			className: "event-title",
			"aria-label": t`할 일 제목`,
			placeholder: t`할 일 (#태그도 됩니다)`,
			required: true,
			autoFocus: true,
			value: title,
			onChange: (event: Change) => setTitle(event.target.value),
		}),
		h(
			"label",
			{ className: "field small faint" },
			t`마감 (선택)`,
			h("input", { type: "date", value: due, onChange: (event: Change) => setDue(event.target.value) }),
		),
		h(
			"label",
			{ className: "field small faint" },
			t`급한 정도`,
			h(
				"select",
				{ className: "pick", value: priority, onChange: (event: Change) => setPriority(event.target.value) },
				...PRIORITIES.map(({ value, label }) => h("option", { key: value, value }, say(label))),
			),
		),
		h("textarea", {
			className: "event-title",
			rows: 4,
			"aria-label": t`설명`,
			placeholder: t`설명 (마크다운, 빈 줄은 빠집니다)`,
			value: description,
			onChange: (event: Change) => setDescription(event.target.value),
		}),
		h(
			"div",
			{ className: "buttons" },
			h("button", { type: "button", className: "secondary", onClick: props.onCancel }, t`취소`),
			h("button", { type: "submit", className: "primary" }, t`저장`),
		),
	);
}
