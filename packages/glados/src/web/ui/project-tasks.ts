/// <reference lib="dom" />
// 프로젝트 · 할 일 탭 (docs/design.md 8-2): 추가 칸, 진행 중 · 할 일 · 검토 · 끝남(접힘) 묶음, 줄을 펼치면 설명, 그 할 일로 쓴 연구노트(앞머리 task:), 상태 버튼.
// 쓰기는 서버가 tasks.md의 그 줄만 바꾼다. 그사이 Obsidian에서 바뀌었으면 쓰지 않고 다시 읽는다.
import { createElement as h, type ReactNode, useState } from "react";
import type { NoteSummary } from "../../vault/notes.ts";
import type { ProjectTask, ProjectView } from "../../vault/project-view.ts";
import type { TaskStatus } from "../../vault/tasks.ts";
import { addTask, createNote, type SaveResult, setTaskStatus } from "./api.ts";
import { todayLocal } from "./dates.ts";
import { renderInline, renderMarkdown } from "./markdown.ts";
import { routeHash } from "./route.ts";
import { byDue, STATUS_ICON } from "./task-display.ts";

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
			result.kind === "changed" ? "그사이 볼트에서 tasks.md가 바뀌어 쓰지 않았습니다. 다시 읽었습니다." : undefined,
		);
		props.onChanged();
	};
	const fail = (error: unknown) => setMessage(`쓰지 못했습니다: ${String(error)}`);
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
				label: group.label,
				collapsed: group.collapsed,
				tasks: props.view.tasks.filter((task) => group.statuses.includes(task.status)).sort(byDue),
				notes: props.view.notes,
				onOpenNote: openNote,
				onWriteNote: writeNote,
				onStatus: (task: ProjectTask, status: SettableStatus) =>
					setTaskStatus(props.name, { line: task.line, raw: task.raw, status }).then(after).catch(fail),
			}),
		),
		h("p", { className: "faint small" }, "볼트의 tasks.md와 같은 내용입니다. Obsidian에서 고쳐도 됩니다."),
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
			placeholder: "할 일 추가",
			value: title,
			onChange: (event: { target: { value: string } }) => setTitle(event.target.value),
		}),
		h("input", {
			type: "date",
			value: due,
			"aria-label": "마감",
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
			"급함",
		),
		h("button", { type: "submit", className: "secondary" }, "추가"),
	);
}

/** 할 일 줄에서 하는 일. */
interface TaskActions {
	notes: NoteSummary[];
	onOpenNote: (file: string) => void;
	onWriteNote: (task: ProjectTask) => void;
	onStatus: (task: ProjectTask, status: SettableStatus) => void;
}

function TaskGroup(props: { label: string; collapsed: boolean; tasks: ProjectTask[] } & TaskActions): ReactNode {
	const [open, setOpen] = useState(!props.collapsed);
	const { notes, onOpenNote, onWriteNote, onStatus } = props;
	if (props.tasks.length === 0) return null;
	return h(
		"section",
		{ className: "section" },
		h(
			"h2",
			null,
			h(
				"button",
				{ type: "button", className: "link group-toggle", onClick: () => setOpen(!open) },
				`${open ? "▾" : "▸"} ${props.label} ${props.tasks.length}`,
			),
		),
		...(open
			? props.tasks.map((task) => h(TaskRow, { key: task.line, task, notes, onOpenNote, onWriteNote, onStatus }))
			: []),
	);
}

function TaskRow(props: { task: ProjectTask } & TaskActions): ReactNode {
	const { task } = props;
	const [expanded, setExpanded] = useState(false);
	const notes = task.id === undefined ? [] : props.notes.filter((note) => note.task === task.id);
	const urgent = task.priority === "high" || task.priority === "highest";
	return h(
		"div",
		{ className: "task" },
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
			urgent ? h("span", { className: "pill" }, "급함") : null,
			...task.tags.map((tag) => h("span", { key: tag, className: "tag" }, `#${tag}`)),
			h("span", { className: "grow" }),
			task.due === undefined
				? null
				: h(
						"span",
						{ className: task.overdue ? "due overdue" : "due" },
						task.overdue ? `${task.due.slice(5)} 지남` : task.due.slice(5),
					),
		),
		expanded
			? h(
					"div",
					{ className: "task-detail" },
					...(task.description.length === 0
						? [
								h(
									"p",
									{ key: "none", className: "faint small" },
									"설명 없음 (tasks.md에서 할 일 아래 줄을 들여 쓰면 설명이 됩니다)",
								),
							]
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
									"오늘 연구노트 쓰기",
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
								button.label,
							),
						),
					),
				)
			: null,
	);
}
