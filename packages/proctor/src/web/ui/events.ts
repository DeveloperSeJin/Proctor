/// <reference lib="dom" />
// 일정 넣기와 지우기 (볼트의 calendar.md 한 줄). 개요와 연구노트 달력이 같이 쓴다.

import { createElement as h, type ReactNode, useState } from "react";
import { t } from "../../language.ts";
import type { Occurrence } from "../../vault/calendar.ts";
import { addEvent, deleteEvent, type SaveResult } from "./api.ts";
import { todayLocal, weekdayName } from "./dates.ts";
import { renderInline } from "./markdown.ts";
import { routeHash } from "./route.ts";
import { Unfold } from "./unfold.ts";

/** 일정 줄들과 [일정 추가]. date는 새 일정의 처음 날짜, showDate면 줄마다 날짜를 적는다. */
export function EventList(props: {
	project: string;
	events: Occurrence[];
	date: string;
	showDate: boolean;
	onChanged: () => void;
}): ReactNode {
	const [adding, setAdding] = useState(false);
	const [message, setMessage] = useState<string | undefined>(undefined);
	const run = (change: Promise<SaveResult>, onDone: () => void) =>
		change.then(
			(result) => {
				setMessage(
					result.kind === "changed"
						? t`그사이 볼트에서 calendar.md가 바뀌어 쓰지 않았습니다. 다시 읽었습니다.`
						: undefined,
				);
				if (result.kind === "ok") onDone();
				props.onChanged();
			},
			(error: unknown) => setMessage(error instanceof Error ? error.message : String(error)),
		);
	return h(
		Unfold,
		{ state: [props.date, adding, ...props.events.map((event) => `${event.date} ${event.raw}`)].join("\n") },
		...props.events.map((event) =>
			h(EventRow, {
				key: `${event.date} ${event.raw}`,
				event,
				showDate: props.showDate,
				onDelete: () => void run(deleteEvent(props.project, event.raw), () => {}),
			}),
		),
		message === undefined ? null : h("p", { className: "notice warning" }, message),
		adding
			? h(EventForm, {
					// 달력에서 다른 날을 고르면 그 날로
					key: props.date,
					date: props.date,
					onCancel: () => setAdding(false),
					onAdd: (event: NewEvent) => void run(addEvent(props.project, event), () => setAdding(false)),
				})
			: h(
					"div",
					{ className: "buttons" },
					h("button", { type: "button", className: "secondary", onClick: () => setAdding(true) }, t`일정 추가`),
				),
	);
}

function EventRow(props: { event: Occurrence; showDate: boolean; onDelete: () => void }): ReactNode {
	const { event } = props;
	const [asking, setAsking] = useState(false);
	const end = event.end === undefined ? "" : ` ~ ${event.end.slice(5)}`;
	return h(
		Unfold,
		{ className: "row", state: asking },
		props.showDate
			? h("span", { className: "date" }, `${event.date === todayLocal() ? t`오늘` : event.date.slice(5)}${end}`)
			: null,
		event.time === undefined ? null : h("span", { className: "time faint" }, event.time),
		h("span", { className: "title" }, ...renderInline(event.title)),
		...event.tags.map((tag) => h("span", { key: tag, className: "tag" }, `#${tag}`)),
		event.weekly ? h("span", { className: "faint small" }, t`매주`) : null,
		h("span", { className: "grow" }),
		...(event.venue !== undefined
			? [h("a", { key: "venue", className: "link small", href: routeHash({ kind: "venues" }) }, t`학회`)]
			: asking
				? [
						h(
							"span",
							{ key: "ask", className: "small" },
							event.weekly ? t`매주 일정을 모두 지울까요?` : t`이 일정을 지울까요?`,
						),
						h("button", { key: "yes", type: "button", className: "link", onClick: props.onDelete }, t`지우기`),
						h(
							"button",
							{ key: "no", type: "button", className: "link", onClick: () => setAsking(false) },
							t`취소`,
						),
					]
				: [
						h(
							"button",
							{ key: "delete", type: "button", className: "link", onClick: () => setAsking(true) },
							t`삭제`,
						),
					]),
	);
}

type NewEvent = Parameters<typeof addEvent>[1];

function EventForm(props: { date: string; onAdd: (event: NewEvent) => void; onCancel: () => void }): ReactNode {
	const [title, setTitle] = useState("");
	const [date, setDate] = useState(props.date);
	const [end, setEnd] = useState("");
	const [time, setTime] = useState("");
	const [weekly, setWeekly] = useState(false);
	const field = (label: string, type: string, value: string, set: (value: string) => void, more: object = {}) =>
		h(
			"label",
			{ className: "field small faint" },
			label,
			h("input", {
				type,
				value,
				onChange: (event: { target: { value: string } }) => set(event.target.value),
				...more,
			}),
		);
	return h(
		"form",
		{
			className: "event-form",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				props.onAdd({ title, date, end: end || undefined, time: time || undefined, weekly });
			},
		},
		h("input", {
			className: "event-title",
			placeholder: t`일정 이름 (#태그도 됩니다)`,
			"aria-label": t`일정 이름`,
			required: true,
			autoFocus: true,
			value: title,
			onChange: (event: { target: { value: string } }) => setTitle(event.target.value),
		}),
		field(t`날짜`, "date", date, setDate, { required: true }),
		field(t`시각 (선택)`, "time", time, setTime),
		field(weekly ? t`마지막 날 (선택)` : t`끝나는 날 (선택)`, "date", end, setEnd, { min: date }),
		h(
			"label",
			{ className: "faint small check" },
			h("input", {
				type: "checkbox",
				checked: weekly,
				onChange: (event: { target: { checked: boolean } }) => setWeekly(event.target.checked),
			}),
			date === "" ? t`매주` : t`매주 ${weekdayName(date)}요일`,
		),
		h(
			"div",
			{ className: "buttons" },
			h("button", { type: "button", className: "secondary", onClick: props.onCancel }, t`취소`),
			h("button", { type: "submit", className: "primary" }, t`추가`),
		),
	);
}
