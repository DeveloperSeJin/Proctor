/// <reference lib="dom" />
// 오늘 화면의 잔디: 지난 1년을 주마다 한 줄로, 활동이 많은 날일수록 진하게. 날을 누르면 그날의 기록이 아래에 열린다.
import { createElement as h, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { t } from "../../language.ts";
import type { Activity, ActivityDay, ProjectDay } from "../../vault/activity.ts";
import { addDays } from "../../vault/calendar.ts";
import { fetchActivity } from "./api.ts";
import { dateTitle, monthName, weekdayNames } from "./dates.ts";
import { renderInline } from "./markdown.ts";
import { noteRoute, routeHash } from "./route.ts";
import { Unfold } from "./unfold.ts";

// 진하기 1~4단계가 시작하는 수
const LEVELS = [1, 3, 6, 10];
const ARROWS: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };

/** 활동 수를 진하기 0~4로. */
export function levelOf(total: number): number {
	return LEVELS.filter((start) => total >= start).length;
}

/** 잔디 칸. refreshKey가 바뀌면 다시 읽는다. */
export function ActivitySection(props: { refreshKey: unknown }): ReactNode {
	const [activity, setActivity] = useState<Activity | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const [picked, setPicked] = useState<string | undefined>(undefined);
	const { refreshKey } = props;
	useEffect(() => {
		let stopped = false;
		fetchActivity().then(
			(next) => {
				if (stopped) return;
				setActivity(next);
				setError(undefined);
			},
			(reason: unknown) => {
				if (!stopped) setError(String(reason));
			},
		);
		return () => {
			stopped = true;
		};
	}, [refreshKey]);
	const days = new Map(activity?.days.map((day) => [day.date, day]));
	return h(
		Unfold,
		{ as: "section", className: "section activity", state: picked ?? "" },
		h(
			"div",
			{ className: "activity-head" },
			h("h2", null, t`활동`),
			activity === undefined
				? null
				: h("span", { className: "faint small" }, t`지난 1년 중 ${activity.days.length}일 기록`),
		),
		error === undefined ? null : h("p", { className: "notice error" }, t`읽지 못했습니다: ${error}`),
		activity === undefined
			? h("div", { className: "grass-space" })
			: h(Grass, { activity, days, picked, onPick: (day) => setPicked(day === picked ? undefined : day) }),
		picked === undefined ? null : h(DayDetail, { key: picked, date: picked, day: days.get(picked) }),
	);
}

function Grass(props: {
	activity: Activity;
	days: Map<string, ActivityDay>;
	picked: string | undefined;
	onPick: (day: string) => void;
}): ReactNode {
	const { from, today } = props.activity;
	const box = useRef<HTMLDivElement>(null);
	// 칸이 370개라 Tab으로는 한 칸에만 들어가고, 그 안에서는 화살표로 옮긴다
	const [focused, setFocused] = useState(props.picked ?? today);
	const move = (event: KeyboardEvent) => {
		const step = ARROWS[event.key];
		if (step === undefined) return;
		event.preventDefault();
		const next = addDays(focused, step);
		if (next < from || next > today) return;
		setFocused(next);
		box.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus();
	};
	const weeks: string[][] = [];
	for (let start = from; start <= today; start = addDays(start, 7))
		weeks.push(Array.from({ length: 7 }, (_, index) => addDays(start, index)).filter((day) => day <= today));
	return h(
		"div",
		null,
		h(
			"div",
			{ className: "grass", ref: box, onKeyDown: move },
			h(
				"div",
				{ className: "grass-days", "aria-hidden": true },
				...weekdayNames().map((name, index) => h("span", { key: name }, index % 2 === 1 ? name : "")),
			),
			...weeks.map((week, index) =>
				h(
					"div",
					{ key: week[0], className: "grass-week" },
					h("span", { className: "grass-month", "aria-hidden": true }, monthLabel(weeks, index)),
					...week.map((day) => {
						const total = props.days.get(day)?.total ?? 0;
						const label = t`${dateTitle(day)} · 활동 ${total}개`;
						return h("button", {
							key: day,
							type: "button",
							className: `grass-day level-${levelOf(total)}${day === today ? " today" : ""}`,
							"data-day": day,
							title: label,
							"aria-label": label,
							"aria-pressed": day === props.picked,
							tabIndex: day === focused ? 0 : -1,
							onClick: () => {
								setFocused(day);
								props.onPick(day);
							},
						});
					}),
				),
			),
		),
		h(
			"div",
			{ className: "grass-legend faint", "aria-hidden": true },
			t`적음`,
			...[0, ...LEVELS].map((start) => h("span", { key: start, className: `grass-day level-${levelOf(start)}` })),
			t`많음`,
		),
	);
}

/** 달이 바뀌는 주에만 달 이름. 첫 주는 바로 다음 이름과 겹치지 않을 때만. */
function monthLabel(weeks: string[][], index: number): string {
	const month = (at: number) => weeks[at]?.[0].slice(0, 7);
	const isNew = index === 0 ? month(0) === month(2) : month(index) !== month(index - 1);
	return isNew ? monthName(weeks[index][0]) : "";
}

function DayDetail(props: { date: string; day: ActivityDay | undefined }): ReactNode {
	return h(
		"div",
		{ className: "day-detail" },
		h("h3", null, dateTitle(props.date)),
		props.day === undefined
			? h("p", { className: "faint" }, t`이날은 기록이 없습니다.`)
			: props.day.projects.map((project) => h(ProjectRow, { key: project.project, day: project })),
	);
}

function ProjectRow(props: { day: ProjectDay }): ReactNode {
	const { day } = props;
	const counts = [
		day.notes.length > 0 ? t`연구노트 ${day.notes.length}` : "",
		day.done > 0 ? t`끝낸 할 일 ${day.done}` : "",
		day.sessions > 0 ? t`세션 ${day.sessions}` : "",
		day.runs > 0 ? t`실행 ${day.runs}` : "",
		day.commits > 0 ? t`커밋 ${day.commits}` : "",
		day.pulls > 0 ? `PR ${day.pulls}` : "",
	].filter((part) => part !== "");
	return h(
		"div",
		{ className: "day-project" },
		h(
			"div",
			null,
			h(
				"a",
				{ className: "title", href: routeHash({ kind: "project", name: day.project, tab: "overview" }) },
				...renderInline(day.title),
			),
			h("span", { className: "faint small" }, counts.join(" · ")),
		),
		...day.notes.map((note) =>
			h(
				"a",
				{ key: note.path, className: "link small", href: routeHash(noteRoute(note.path, undefined)) },
				...renderInline(note.title),
			),
		),
		day.log === undefined
			? null
			: h("a", { className: "link small", href: routeHash({ kind: "document", path: day.log }) }, t`작업 기록`),
	);
}
