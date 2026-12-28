/// <reference lib="dom" />
// "진행 사항" 칸: 다가오는 일정과 할 일(볼트에서 바로), AI가 연구노트와 에이전트들의 최근 답을 요약한 문장들 (../../work/progress.ts), 새로 쓰는 버튼, 근거가 된 결과 한 장.

import { createElement as h, type ReactNode, useEffect, useState } from "react";
import { t } from "../../language.ts";
import { addDays, occurrencesBetween } from "../../vault/calendar.ts";
import type { ProjectView } from "../../vault/project-view.ts";
import type { FindingsStatus, FindingsView } from "../findings-routes.ts";
import { ago } from "./agents-section.ts";
import { fetchFindings } from "./api.ts";
import { daysUntil, todayLocal } from "./dates.ts";
import { renderInline, renderMarkdown } from "./markdown.ts";
import { routeHash } from "./route.ts";

// 도는 동안은 자주, 아니면 뒤에서 저절로 새로 쓴 것을 가끔 본다
const RUNNING_POLL_MS = 2000;
const IDLE_POLL_MS = 60_000;

/** hasPage = 볼트에 결과 한 장이 이미 있는가. */
export function ProgressSection(props: {
	project: string;
	view: ProjectView;
	page: string;
	hasPage: boolean;
}): ReactNode {
	const [status, setStatus] = useState<FindingsView | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const load = (start: boolean) =>
		fetchFindings(props.project, start)
			.then((next) => {
				setStatus(next);
				setError(undefined);
			})
			.catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
	const running = status?.running === true;
	useEffect(() => {
		void load(false);
		const timer = setInterval(() => void load(false), running ? RUNNING_POLL_MS : IDLE_POLL_MS);
		return () => clearInterval(timer);
	}, [props.project, running]);
	const progress = status?.progress;
	const problem = error ?? status?.error;
	return h(
		"section",
		{ className: "section" },
		h("h2", null, t`진행 사항`),
		h(
			"ul",
			{ className: "facts" },
			...factsOf(props.view, todayLocal()).map(({ label, text }) =>
				h(
					"li",
					{ key: label },
					h("span", { className: "faint small" }, label),
					h("span", null, ...renderInline(text)),
				),
			),
		),
		progress === undefined
			? h("p", { className: "faint" }, t`최근 연구노트와 에이전트들의 답을 AI가 몇 문장으로 요약합니다.`)
			: h(
					"div",
					null,
					// 어디서 온 문장인지는 묶음 제목으로 한 번만 적는다
					h(ProgressGroup, {
						label: t`연구노트`,
						project: props.project,
						items: progress.items.filter((item) => item.note !== undefined),
					}),
					h(ProgressGroup, {
						label: t`에이전트`,
						project: props.project,
						items: progress.items.filter((item) => item.note === undefined),
					}),
				),
		progress === undefined
			? null
			: h(
					"p",
					{ className: "faint small" },
					t`연구노트와 에이전트 문장은 AI 요약이라 틀릴 수 있습니다. 누르면 원문이 보입니다 · ${ago(progress.written)}`,
				),
		h(
			"div",
			{ className: "buttons" },
			h(
				"button",
				{ type: "button", className: "secondary", disabled: running, onClick: () => void load(true) },
				running ? working(status) : progress === undefined ? t`요약 쓰기` : t`새로 요약`,
			),
			props.hasPage || status?.result?.outcome === "written"
				? h(
						"a",
						{ className: "link", href: routeHash({ kind: "document", path: props.page }) },
						t`근거: 에이전트 결과 한 장`,
					)
				: null,
		),
		problem === undefined ? null : h("p", { className: "notice error" }, t`요약하지 못했습니다: ${problem}`),
		status?.result === undefined || running ? null : h("p", { className: "notice" }, summary(status.result)),
	);
}

type ProgressItem = NonNullable<FindingsView["progress"]>["items"][number];

/** 같은 곳에서 온 요약 문장들. 문장을 누르면 원문. */
function ProgressGroup(props: { label: string; project: string; items: ProgressItem[] }): ReactNode {
	if (props.items.length === 0) return null;
	return h(
		"div",
		{ className: "progress" },
		h("h3", null, props.label),
		...props.items.map((item) =>
			h(
				"details",
				{ key: `${item.at}-${item.text}` },
				h(
					"summary",
					null,
					h("span", { className: "grow" }, ...renderInline(item.text)),
					h("span", { className: "faint small" }, dayOf(item.at)),
				),
				h("div", { className: "md quote" }, ...renderMarkdown(item.quote)),
				item.note === undefined
					? h("p", { className: "faint small quote-from" }, ...renderInline(t`시킨 일: ${item.request}`))
					: h(
							"p",
							{ className: "small quote-from" },
							h(
								"a",
								{
									className: "link",
									href: routeHash({ kind: "project", name: props.project, tab: "notes", note: item.note }),
								},
								t`연구노트: ${item.request}`,
							),
						),
			),
		),
	);
}

// 일정은 두 달 안의 3개까지
const FACT_DAYS = 60;
const MAX_FACT_EVENTS = 3;

/** 볼트에 적힌 그대로의 사실들: 다가오는 일정(학회 날짜 포함), 할 일. */
function factsOf(view: ProjectView, today: string): { label: string; text: string }[] {
	const events = occurrencesBetween(view.events, today, addDays(today, FACT_DAYS))
		.filter((event, index, all) => all.findIndex((other) => other.raw === event.raw) === index)
		.slice(0, MAX_FACT_EVENTS)
		.map((event) => {
			const days = daysUntil(today, event.date);
			return `${event.title} (${days <= 0 ? t`오늘` : `D-${days}`})`;
		});
	const tasks = view.tasks.filter((task) => task.status !== "cancelled");
	const open = tasks.filter((task) => task.status !== "done");
	const overdue = open.filter((task) => task.due !== undefined && task.due < today).length;
	const doing = open.filter((task) => task.status === "doing").map((task) => task.title);
	const taskText = [
		open.length === 0 ? t`${tasks.length}개를 모두 끝냄` : t`${tasks.length}개 중 ${open.length}개 남음`,
		...(overdue === 0 ? [] : [t`마감 지남 ${overdue}개`]),
		...(doing.length === 0 ? [] : [t`하는 중: ${doing.join(", ")}`]),
	].join(" · ");
	return [
		...(events.length === 0 ? [] : [{ label: t`일정`, text: events.join(", ") }]),
		...(tasks.length === 0 ? [] : [{ label: t`할 일`, text: taskText }]),
	];
}

/** "12. 28." */
function dayOf(at: string): string {
	const date = new Date(at);
	return `${date.getMonth() + 1}. ${date.getDate()}.`;
}

function working(status: FindingsStatus): string {
	return status.total === 0 || status.done >= status.total
		? t`요약하는 중`
		: t`답을 읽는 중 ${status.done} / ${status.total}`;
}

function summary(result: NonNullable<FindingsStatus["result"]>): string {
	const outcome = {
		written: t`새 답 ${result.read}개를 읽고 정리했습니다`,
		same: t`새 답 ${result.read}개를 읽었고, 바뀐 결과는 없습니다`,
		kept: t`연구원님이 Proctor 칸을 고치셔서 그대로 두었습니다. 다시 받으려면 그 파일의 이름을 바꾸거나 옮겨 주세요`,
		nothing: t`최근 7일 답에서 결과를 찾지 못했습니다`,
	}[result.outcome];
	return [
		outcome,
		...(result.failed === 0 ? [] : [t`답 ${result.failed}개는 모델이 답하지 못해 다음에 다시 봅니다`]),
		...(result.modelError === undefined ? [] : [t`모델 오류: ${result.modelError}`]),
		...result.unreachable.map((root) => t`읽지 못한 곳: ${root}`),
	].join(". ");
}
