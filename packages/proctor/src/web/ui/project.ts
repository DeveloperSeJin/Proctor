/// <reference lib="dom" />
// 프로젝트 화면 (docs/design.md 8-2): 이름·태그 + 탭(개요 · 할 일 · 연구노트). 개요는 이 파일, 나머지 탭은 project-tasks.ts·project-notes.ts.

import { createElement as h, type ReactNode, useCallback, useEffect, useState } from "react";
import { say, t } from "../../language.ts";
import { addDays, occurrencesBetween } from "../../vault/calendar.ts";
import type { DayRecord, ProjectTask, ProjectView } from "../../vault/project-view.ts";
import type { RunningRun } from "../../work/running.ts";
import { AgentsSection } from "./agents-section.ts";
import { fetchProject } from "./api.ts";
import { todayLocal } from "./dates.ts";
import { EventList } from "./events.ts";
import { GitHubSection } from "./github-section.ts";
import { renderFirstLine, renderInline, renderMarkdown } from "./markdown.ts";
import { ProgressSection } from "./progress-section.ts";
import { NewNoteForm, NotesTab } from "./project-notes.ts";
import { TasksTab } from "./project-tasks.ts";
import { goBack, type ProjectTab, replaceRoute, routeHash, TABS, tabLabel } from "./route.ts";
import { RunningSection } from "./running-section.ts";
import { byDue, STATUS_ICON } from "./task-display.ts";
import { Unfold } from "./unfold.ts";
import { TargetSection } from "./venues.ts";

/** 프로젝트 화면. refreshKey가 바뀌면(Proctor 답이 끝남 등) 볼트를 다시 읽는다. */
export function ProjectScreen(props: {
	name: string;
	tab: ProjectTab;
	note: string | undefined;
	/** 오늘 연구노트를 새로 쓰는 중 */
	newNote: boolean;
	refreshKey: number;
	/** 이 프로젝트에서 돌고 있는 실험들 */
	running: RunningRun[];
}): ReactNode {
	const [view, setView] = useState<ProjectView | undefined | "missing">(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const reload = useCallback(() => {
		fetchProject(props.name)
			.then((data) => {
				setView(data ?? "missing");
				setError(undefined);
			})
			.catch((reason: unknown) => setError(String(reason)));
	}, [props.name]);
	useEffect(() => {
		reload();
	}, [reload, props.refreshKey]);

	if (error !== undefined) return h("p", { className: "notice error" }, t`프로젝트를 읽지 못했습니다: ${error}`);
	if (view === undefined) return h("p", { className: "faint" }, t`읽는 중`);
	if (view === "missing") return h("p", { className: "notice" }, t`볼트에 "${props.name}" 프로젝트가 없습니다.`);
	return h(
		"div",
		null,
		h("h1", null, ...renderInline(view.project.title)),
		h(
			"p",
			{ className: "summary" },
			...view.project.tags.map((tag) => h("span", { key: tag, className: "tag" }, `#${tag} `)),
			view.project.status === undefined ? null : h("span", { className: "faint small" }, view.project.status),
		),
		h(
			"nav",
			{ className: "tabs" },
			...TABS.map((tab) =>
				h(
					"a",
					{
						key: tab,
						className: tab === props.tab ? "tab active" : "tab",
						href: routeHash({ kind: "project", name: props.name, tab }),
					},
					tabLabel(tab),
				),
			),
		),
		props.tab === "overview" ? h(Overview, { name: props.name, view, onChanged: reload }) : null,
		props.tab === "tasks" ? h(TasksTab, { name: props.name, view, onChanged: reload }) : null,
		props.tab === "agents" ? h(RunningSection, { running: props.running, onLinked: reload }) : null,
		props.tab === "agents" ? h(AgentsSection, { project: props.name, projects: [] }) : null,
		props.newNote
			? h(NewNoteForm, {
					name: props.name,
					date: todayLocal(),
					onDone: (file: string | undefined) => {
						reload();
						if (file === undefined) goBack({ kind: "project", name: props.name, tab: "overview" });
						else replaceRoute({ kind: "project", name: props.name, tab: "notes", note: file });
					},
				})
			: null,
		props.tab === "notes" && !props.newNote
			? h(NotesTab, { key: props.note ?? "", name: props.name, note: props.note, view, onChanged: reload })
			: null,
		view.warnings.length === 0
			? null
			: h(
					"section",
					{ className: "section" },
					h("h2", null, t`볼트에서 고칠 것`),
					...view.warnings.map((warning) => h("p", { key: warning, className: "faint small" }, warning)),
				),
	);
}

// 개요에 보일 지금 할 일·최근 노트 수 (docs/design.md 8-2)
const NOW_TASKS = 7;
const RECENT_NOTES = 5;
const RECENT_RECORDS = 5;
const UPCOMING_DAYS = 30;

// 순서는 연구원님이 정했다 (12-28): 다가오는 일정, 진행, 진행 사항, 목표, 최근 연구노트. 그 뒤는 지금 일어나는 것부터 지난 기록까지
function Overview(props: { name: string; view: ProjectView; onChanged: () => void }): ReactNode {
	const { view } = props;
	const counted = view.tasks.filter((task) => task.status !== "cancelled");
	const done = counted.filter((task) => task.status === "done").length;
	const open = view.tasks.filter((task) => task.status !== "done" && task.status !== "cancelled").sort(byDue);
	const today = todayLocal();
	const occurrences = occurrencesBetween(view.events, today, addDays(today, UPCOMING_DAYS - 1));
	// 매주 일정은 다음 한 번만: 한 달 치를 다 적으면 맨 위 칸이 길어진다
	const upcoming = occurrences.filter(
		(event, index) => !event.weekly || occurrences.findIndex((other) => other.raw === event.raw) === index,
	);
	return h(
		"div",
		{ className: "overview" },
		h(
			"section",
			{ className: "section" },
			h("h2", null, t`다가오는 일정`),
			upcoming.length === 0
				? h("p", { className: "faint" }, t`앞으로 ${UPCOMING_DAYS}일 동안 일정이 없습니다.`)
				: null,
			h(EventList, {
				project: props.name,
				events: upcoming,
				date: today,
				showDate: true,
				onChanged: props.onChanged,
			}),
		),
		h(
			"section",
			{ className: "section" },
			h("h2", null, t`진행`),
			h("p", null, t`할 일 ${counted.length}개 중 ${done}개 끝남`),
			h(
				"div",
				{ className: "bar" },
				h("div", { className: "bar-fill", style: { width: `${percent(done, counted.length)}%` } }),
			),
			...open.slice(0, NOW_TASKS).map((task) => h(TaskLine, { key: task.line, task })),
			open.length > NOW_TASKS
				? h(
						"a",
						{ className: "link", href: routeHash({ kind: "project", name: props.name, tab: "tasks" }) },
						t`할 일 모두 보기 (${open.length})`,
					)
				: null,
		),
		h(ProgressSection, { project: props.name, view, page: view.findings.path, hasPage: view.findings.exists }),
		h(
			"section",
			{ className: "section" },
			h("h2", null, t`목표`),
			view.goals === ""
				? h(
						"p",
						{ className: "faint" },
						t`목표가 아직 없습니다. _project.md 본문에 연구 질문·가설·기여를 적어 주세요.`,
					)
				: h(Goals, { text: withoutTitle(view.goals, view.project.title) }),
			view.project.code.length === 0
				? null
				: h(
						"details",
						{ className: "folders faint small" },
						h("summary", null, t`작업 폴더 ${view.project.code.length}개`),
						...view.project.code.map((folder) => h("div", { key: folder, className: "path" }, folder)),
					),
		),
		h(
			"section",
			{ className: "section" },
			h("h2", null, t`최근 연구노트`),
			view.notes.length === 0 ? h("p", { className: "faint" }, t`연구노트가 없습니다.`) : null,
			...view.notes.slice(0, RECENT_NOTES).map((note) =>
				h(
					"a",
					{
						key: note.file,
						className: "row link-row",
						href: routeHash({ kind: "project", name: props.name, tab: "notes", note: note.file }),
					},
					h("span", { className: "date mono" }, note.date?.slice(5) ?? ""),
					h("span", { className: "title" }, ...renderInline(note.title)),
					h("span", { className: "faint small clip" }, ...renderFirstLine(note.firstLine)),
				),
			),
		),
		h(TargetSection, { project: props.name, targets: view.project.targets, onChanged: props.onChanged }),
		h(GitHubSection, { project: props.name }),
		h(RecordSection, { records: view.records }),
	);
}

/** 하루 기록 목록 (Proctor가 모은 작업 기록). 누르면 그 글을 연다. */
function RecordSection(props: { records: DayRecord[] }): ReactNode {
	const [all, setAll] = useState(false);
	const shown = all ? props.records : props.records.slice(0, RECENT_RECORDS);
	return h(
		Unfold,
		{ as: "section", className: "section", state: all },
		h("h2", null, t`작업 기록`),
		props.records.length === 0
			? h("p", { className: "faint" }, t`작업 기록이 없습니다. 오늘 화면에서 모을 수 있습니다.`)
			: null,
		...shown.map((record) => h(RecordLine, { key: record.path, record })),
		props.records.length > RECENT_RECORDS && !all
			? h(
					"button",
					{ type: "button", className: "link", onClick: () => setAll(true) },
					t`모두 보기 (${props.records.length})`,
				)
			: null,
	);
}

/** 하루 기록 한 줄. */
export function RecordLine(props: { record: DayRecord }): ReactNode {
	return h(
		"a",
		{ className: "row link-row", href: routeHash({ kind: "document", path: props.record.path }) },
		h("span", { className: "date mono" }, props.record.date.slice(5)),
		h("span", { className: "title" }, ...renderInline(say(props.record.title))),
	);
}

// 목표가 길면 처음 몇 줄만 보이고 접는다 (docs/design.md 8-1: 정보는 지우지 않고 접음. 12-02 진짜 볼트의 목표가 3,800자)
const GOAL_LINES = 12;

/** 맨 앞 제목이 화면 제목과 같으면 뺀다 (바로 위에 이미 크게 있다). */
function withoutTitle(goals: string, title: string): string {
	const [first, ...rest] = goals.split("\n");
	return first.replace(/^#\s+/, "").trim() === title ? rest.join("\n").trimStart() : goals;
}

function Goals(props: { text: string }): ReactNode {
	const [all, setAll] = useState(false);
	const lines = props.text.split("\n");
	const shown = all ? props.text : lines.slice(0, GOAL_LINES).join("\n");
	return h(
		Unfold,
		{ state: all },
		h("div", { className: "md goals" }, ...renderMarkdown(shown)),
		lines.length > GOAL_LINES
			? h(
					"button",
					{ type: "button", className: "link", onClick: () => setAll(!all) },
					all ? t`접기` : t`모두 보기 (${lines.length}줄)`,
				)
			: null,
	);
}

function TaskLine(props: { task: ProjectTask }): ReactNode {
	const { task } = props;
	return h(
		"div",
		{ className: "row" },
		h("span", { className: `status ${task.status}` }, STATUS_ICON[task.status]),
		h("span", { className: "title" }, ...renderInline(task.title)),
		h("span", { className: "grow" }),
		task.due === undefined
			? null
			: h(
					"span",
					{ className: task.overdue ? "due overdue" : "due" },
					task.overdue ? t`${task.due.slice(5)} 지남` : task.due.slice(5),
				),
	);
}

function percent(part: number, whole: number): number {
	return whole === 0 ? 0 : Math.round((part / whole) * 100);
}
