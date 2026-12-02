/// <reference lib="dom" />
// 프로젝트 · 할 일 탭 (docs/design.md 8-2): 추가 칸, 진행 중 · 할 일 · 검토 · 끝남(접힘) 묶음, 줄을 펼치면 설명과 상태 버튼.
// 쓰기는 서버가 tasks.md의 그 줄만 바꾼다. 그사이 Obsidian에서 바뀌었으면 쓰지 않고 다시 읽는다.
import { createElement as h, type ReactNode, useState } from "react";
import type { ProjectTask, ProjectView } from "../../vault/project-view.ts";
import type { TaskStatus } from "../../vault/tasks.ts";
import { addTask, type SaveResult, setTaskStatus } from "./api.ts";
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

function TaskGroup(props: {
	label: string;
	collapsed: boolean;
	tasks: ProjectTask[];
	onStatus: (task: ProjectTask, status: SettableStatus) => void;
}): ReactNode {
	const [open, setOpen] = useState(!props.collapsed);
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
		...(open ? props.tasks.map((task) => h(TaskRow, { key: task.line, task, onStatus: props.onStatus })) : []),
	);
}

function TaskRow(props: {
	task: ProjectTask;
	onStatus: (task: ProjectTask, status: SettableStatus) => void;
}): ReactNode {
	const { task } = props;
	const [expanded, setExpanded] = useState(false);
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
				task.title,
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
						: task.description.map((line, index) => h("p", { key: index }, line))),
					h(
						"div",
						{ className: "buttons" },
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
