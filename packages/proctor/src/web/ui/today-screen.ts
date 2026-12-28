/// <reference lib="dom" />
// 오늘 화면 (docs/design.md 8-2): 날짜와 숫자 네 개, 잔디(지난 1년 활동), 에이전트, 돌고 있는 실험, 모든 프로젝트의 할 일(마감 순, 누르면 그 프로젝트의 할 일 탭), 앞으로 2주 일정.

import { createElement as h, type ReactNode, useState } from "react";
import { t } from "../../language.ts";
import type { TodayEvent, TodayTask } from "../../vault/today.ts";
import type { RunningRun } from "../../work/running.ts";
import { ActivitySection } from "./activity-section.ts";
import { AgentsSection } from "./agents-section.ts";
import type { TodayResponse } from "./api.ts";
import { dateTitle } from "./dates.ts";
import { renderInline } from "./markdown.ts";
import { routeHash } from "./route.ts";
import { STATUS_ICON } from "./task-display.ts";
import { Unfold } from "./unfold.ts";
import { WorkSection } from "./work-section.ts";

/** 오늘 화면. */
export function TodayView(props: { data: TodayResponse }): ReactNode {
	if (props.data.vault === "missing")
		return h(
			"section",
			{ className: "card" },
			h("h2", null, t`볼트 위치를 모릅니다`),
			h(
				"p",
				null,
				h("a", { className: "link", href: "#/settings" }, t`설정`),
				t`에서 Obsidian 볼트 폴더를 정해 주세요.`,
			),
		);
	const { today } = props.data;
	const { runs: running, limits } = props.data.running;
	const overdue = today.tasks.filter((task) => task.overdue).length;
	return h(
		"div",
		{ className: "overview today" },
		h("h1", null, dateTitle(today.date)),
		h(
			"dl",
			{ className: "figures" },
			h(Figure, { label: t`돌고 있는 실험`, value: running.length }),
			h(Figure, { label: t`남은 할 일`, value: today.tasks.length }),
			h(Figure, { label: t`마감 지남`, value: overdue }),
			h(Figure, { label: t`2주 안 일정`, value: today.events.length }),
		),
		h(ActivitySection, { refreshKey: props.data }),
		limits.length === 0
			? null
			: h(
					"section",
					{ className: "section" },
					h("h2", null, t`공유 서버 한도`),
					...limits.map((limit) => h("p", { key: limit, className: "notice warning" }, limit)),
				),
		h(AgentsSection, { project: undefined, projects: today.projects }),
		running.length === 0 ? null : h(RunningSection, { running, projects: today.projects }),
		h(TaskSection, { tasks: today.tasks }),
		h(EventSection, { events: today.events, today: today.date, projects: today.projects }),
		h(WorkSection, { projects: today.projects }),
		today.warnings.length === 0
			? null
			: h(
					"section",
					{ className: "section" },
					h("h2", null, t`볼트에서 고칠 것`),
					...today.warnings.map((warning) => h("p", { key: warning, className: "faint small" }, warning)),
				),
	);
}

/** 위쪽의 숫자 하나. 0이면 흐리게. */
function Figure(props: { label: string; value: number }): ReactNode {
	return h(
		"div",
		{ className: props.value === 0 ? "figure none" : "figure" },
		h("dt", null, props.label),
		h("dd", null, props.value),
	);
}

function RunningSection(props: { running: RunningRun[]; projects: { name: string; title: string }[] }): ReactNode {
	return h(
		"section",
		{ className: "section" },
		h("h2", null, t`돌고 있는 것`),
		...props.running.map((run) =>
			h(
				"div",
				{ key: run.run, className: "row" },
				h("span", { className: "status doing" }, STATUS_ICON.doing),
				h("span", { className: "title mono small" }, run.command),
				h("span", { className: "grow" }),
				h(
					"span",
					{ className: "faint small" },
					[
						run.server,
						props.projects.find((project) => project.name === run.project)?.title ?? t`프로젝트 없음`,
						elapsed(run.start),
					]
						.filter((part) => part !== undefined)
						.join(" · "),
				),
			),
		),
	);
}

function elapsed(start: string): string {
	const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(start)) / 60_000));
	return minutes < 60 ? t`${minutes}분째` : t`${Math.floor(minutes / 60)}시간 ${minutes % 60}분째`;
}

// 오늘 화면에 처음 보일 할 일 수 (나머지는 "모두 보기")
const FIRST_TASKS = 10;

function TaskSection(props: { tasks: TodayTask[] }): ReactNode {
	const [all, setAll] = useState(false);
	const shown = all ? props.tasks : props.tasks.slice(0, FIRST_TASKS);
	return h(
		Unfold,
		{ as: "section", className: "section", state: all },
		h("h2", null, t`할 일`),
		props.tasks.length === 0 ? h("p", { className: "faint" }, t`끝나지 않은 할 일이 없습니다.`) : null,
		...shown.map((task, index) => h(TaskRow, { key: `${task.project}-${index}`, task })),
		props.tasks.length > FIRST_TASKS && !all
			? h(
					"button",
					{ type: "button", className: "link", onClick: () => setAll(true) },
					t`모두 보기 (${props.tasks.length})`,
				)
			: null,
	);
}

function TaskRow(props: { task: TodayTask }): ReactNode {
	const { task } = props;
	const urgent = task.priority === "high" || task.priority === "highest";
	return h(
		"a",
		{ className: "row link-row", href: routeHash({ kind: "project", name: task.project, tab: "tasks" }) },
		h("span", { className: `status ${task.status}` }, STATUS_ICON[task.status]),
		h("span", { className: "title" }, ...renderInline(task.title)),
		urgent ? h("span", { className: "pill" }, t`급함`) : null,
		...task.tags.map((tag) => h("span", { key: tag, className: "tag" }, `#${tag}`)),
		h("span", { className: "grow" }),
		h("span", { className: "faint small" }, ...renderInline(task.projectTitle)),
		task.due === undefined ? null : h("span", { className: task.overdue ? "due overdue" : "due" }, dueLabel(task)),
	);
}

function EventSection(props: {
	events: TodayEvent[];
	today: string;
	projects: { name: string; title: string }[];
}): ReactNode {
	const titleOf = (name: string | undefined) =>
		name === undefined ? t`볼트` : (props.projects.find((project) => project.name === name)?.title ?? name);
	return h(
		"section",
		{ className: "section" },
		h("h2", null, t`일정`),
		props.events.length === 0 ? h("p", { className: "faint" }, t`앞으로 2주 동안 일정이 없습니다.`) : null,
		...props.events.map((event, index) =>
			h(
				"div",
				{ key: `${event.date}-${index}`, className: "row" },
				h("span", { className: "date mono" }, event.date === props.today ? t`오늘` : event.date.slice(5)),
				h("span", { className: "time mono faint" }, event.time ?? ""),
				h("span", { className: "title" }, ...renderInline(event.title)),
				event.end === undefined ? null : h("span", { className: "faint small" }, `~ ${event.end.slice(5)}`),
				h("span", { className: "grow" }),
				h(
					"span",
					{ className: "faint small" },
					...renderInline(event.venue === undefined ? titleOf(event.project) : t`학회`),
				),
			),
		),
	);
}

function dueLabel(task: TodayTask): string {
	return task.overdue ? t`${task.due?.slice(5)} 지남` : (task.due?.slice(5) ?? "");
}
