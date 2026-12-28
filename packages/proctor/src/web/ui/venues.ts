/// <reference lib="dom" />
// 학회 화면(모든 학회·저널)과 프로젝트 개요의 "타겟 학회" 칸. 날짜는 볼트 40_Venues/의 앞머리에 적힌다.

import { createElement as h, type ReactNode, useCallback, useEffect, useState } from "react";
import { say, t } from "../../language.ts";
import { presetFor, VENUE_PRESETS } from "../../vault/venue-presets.ts";
import type { Venue, VenueDate } from "../../vault/venues.ts";
import type { VenueCheck } from "../venue-checks.ts";
import type { VenuesView } from "../venue-routes.ts";
import { changeVenue, checkVenue, createPresetVenue, createVenue, fetchVenues, type SaveResult } from "./api.ts";
import { dayOf, daysUntil, todayLocal } from "./dates.ts";
import { renderInline } from "./markdown.ts";
import { routeHash } from "./route.ts";
import { Unfold } from "./unfold.ts";

/** 학회 데이터와, 쓰고 나서 다시 읽는 함수. refreshKey가 바뀌면 다시 읽는다. */
function useVenues(refreshKey: unknown): {
	view: VenuesView | undefined;
	message: string | undefined;
	run: (change: Promise<SaveResult>, onDone?: () => void) => void;
} {
	const [view, setView] = useState<VenuesView | undefined>(undefined);
	const [message, setMessage] = useState<string | undefined>(undefined);
	const fail = useCallback((error: unknown) => setMessage(error instanceof Error ? error.message : String(error)), []);
	const load = useCallback(() => fetchVenues().then(setView, fail), [fail]);
	useEffect(() => {
		void load();
	}, [load, refreshKey]);
	const run = (change: Promise<SaveResult>, onDone?: () => void) => {
		change.then((result) => {
			setMessage(
				result.kind === "changed"
					? t`쓰지 않았습니다. 같은 것이 이미 있거나 그사이 볼트에서 바뀌었습니다. 다시 읽었습니다.`
					: undefined,
			);
			if (result.kind === "ok") onDone?.();
			void load();
		}, fail);
	};
	return { view, message, run };
}

/** 학회 화면. */
export function VenuesScreen(props: { refreshKey: number }): ReactNode {
	const { view, message, run } = useVenues(props.refreshKey);
	const [adding, setAdding] = useState(false);
	if (view === undefined) return h("p", { className: "faint" }, message ?? t`읽는 중`);
	return h(
		Unfold,
		{ state: `${adding} ${view.venues.map((venue) => venue.name).join("\n")}` },
		h("h1", null, t`학회`),
		h(
			"p",
			{ className: "summary" },
			t`노리는 학회와 저널의 날짜입니다. 프로젝트에 묶으면 그 프로젝트의 일정에도 보입니다.`,
		),
		message === undefined ? null : h("p", { className: "notice warning" }, message),
		view.venues.length === 0 ? h("p", { className: "faint" }, t`아직 적은 학회가 없습니다.`) : null,
		...view.venues.map((venue) =>
			h(VenueCard, {
				key: venue.name,
				venue,
				check: view.checks[venue.name],
				projects: view.projects,
				run,
			}),
		),
		adding
			? h(
					"section",
					{ className: "section" },
					h("h2", null, t`학회 추가`),
					h(PresetPicker, { venues: view.venues, run }),
					h("h3", null, t`목록에 없는 곳`),
					h(VenueForm, {
						onCancel: () => setAdding(false),
						// 주소를 적었으면 날짜도 바로 읽어 온다
						onAdd: (venue: NewVenue) =>
							run(
								createVenue(venue).then(async (result) => {
									if (result.kind === "ok" && venue.kind === "conference" && venue.url !== "")
										await checkVenue(venue.name.trim());
									return result;
								}),
								() => setAdding(false),
							),
					}),
				)
			: h(
					"div",
					{ className: "buttons" },
					h("button", { type: "button", className: "secondary", onClick: () => setAdding(true) }, t`학회 추가`),
				),
	);
}

/** 개요의 "타겟 학회": 이 프로젝트에 묶은 학회의 남은 날짜와, 묶기·풀기. */
export function TargetSection(props: { project: string; targets: string[]; onChanged: () => void }): ReactNode {
	const { project, targets } = props;
	const { view, message, run } = useVenues(targets.join("\n"));
	const others = (view?.venues ?? []).filter((venue) => !targets.includes(venue.name));
	const change = (method: "POST" | "DELETE", venue: string) =>
		run(changeVenue(method, venue, "projects", { project }), props.onChanged);
	// 아직 볼트에 없는 유명한 학회도 여기서 바로 고른다: 파일을 만들고 묶는다
	const presets = VENUE_PRESETS.filter((preset) => !view?.venues.some((venue) => presetFor(venue.name) === preset));
	const pick = (name: string) =>
		presets.some((preset) => preset.name === name)
			? run(
					createPresetVenue(name).then(() => changeVenue("POST", name, "projects", { project })),
					props.onChanged,
				)
			: change("POST", name);
	return h(
		Unfold,
		{ as: "section", className: "section", state: targets.join("\n") },
		h("h2", null, t`타겟 학회`),
		targets.length === 0 ? h("p", { className: "faint" }, t`묶은 학회가 없습니다.`) : null,
		...targets.map((name) => {
			const venue = view?.venues.find((candidate) => candidate.name === name);
			return h(
				"div",
				{ key: name, className: "venue" },
				h(
					"div",
					{ className: "row venue-head" },
					h("span", { className: "title" }, ...renderInline(name)),
					venue === undefined ? null : h(OfficialLink, { venue }),
					h("span", { className: "grow" }),
					h("button", { type: "button", className: "link", onClick: () => change("DELETE", name) }, t`빼기`),
				),
				view !== undefined && venue === undefined
					? h(MissingVenue, {
							name,
							project,
							same: view.venues.find(
								(other) => presetFor(name) !== undefined && presetFor(other.name) === presetFor(name),
							),
							run,
							onChanged: props.onChanged,
						})
					: null,
				...(venue === undefined
					? []
					: [
							h(DateList, { key: "dates", venue }),
							h(CheckLine, {
								key: "check",
								venue,
								check: view?.checks[name],
								run,
								onChecked: props.onChanged,
							}),
						]),
			);
		}),
		message === undefined ? null : h("p", { className: "notice warning" }, message),
		h(
			"div",
			{ className: "buttons" },
			view === undefined || others.length + presets.length === 0
				? null
				: h(
						"select",
						{
							className: "pick",
							value: "",
							"aria-label": t`이 프로젝트에 묶을 학회`,
							onChange: (event: { target: { value: string } }) => pick(event.target.value),
						},
						h("option", { value: "", disabled: true }, t`학회 묶기`),
						...[...others, ...presets].map(({ name }) => h("option", { key: name, value: name }, name)),
					),
			h("a", { className: "link", href: routeHash({ kind: "venues" }) }, t`학회 날짜 고치기`),
		),
	);
}

type Run = ReturnType<typeof useVenues>["run"];

/** target:에 적혀 있는데 파일이 없는 학회: 파일을 만들거나, 같은 학회(same)가 다른 이름으로 있으면 그 이름으로 바꾼다. */
function MissingVenue(props: {
	name: string;
	project: string;
	same: Venue | undefined;
	run: Run;
	onChanged: () => void;
}): ReactNode {
	const { name, project, same } = props;
	const [busy, setBusy] = useState(false);
	const start = (change: Promise<SaveResult>) => {
		setBusy(true);
		props.run(
			change.finally(() => setBusy(false)),
			props.onChanged,
		);
	};
	const create = async (): Promise<SaveResult> => {
		const preset = presetFor(name);
		const created = await createVenue({ name, kind: preset?.kind ?? "conference", url: preset?.url ?? "" });
		if (created.kind === "ok" && preset?.kind === "conference") await checkVenue(name);
		return created;
	};
	const rename = async (to: string): Promise<SaveResult> => {
		// 이미 묶여 있으면 "changed"가 오는데, 옛 이름만 빼면 된다
		await changeVenue("POST", to, "projects", { project });
		return changeVenue("DELETE", name, "projects", { project });
	};
	return h(
		"div",
		{ className: "buttons" },
		h(
			"span",
			{ className: "faint small" },
			same === undefined
				? t`볼트의 40_Venues에 이 학회 파일이 없습니다.`
				: t`이 이름의 파일은 없고, 같은 학회가 ${same.name}(으)로 있습니다.`,
		),
		h(
			"button",
			{
				type: "button",
				className: "secondary",
				disabled: busy,
				onClick: () => start(same === undefined ? create() : rename(same.name)),
			},
			busy ? t`만드는 중` : same === undefined ? t`학회 파일 만들기` : t`${same.name}(으)로 바꾸기`,
		),
	);
}

function VenueCard(props: {
	venue: Venue;
	check: VenueCheck | undefined;
	projects: VenuesView["projects"];
	run: Run;
}): ReactNode {
	const { venue, projects, run } = props;
	const [adding, setAdding] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const button = (label: string, onClick: () => void, className = "secondary") =>
		h("button", { type: "button", className, onClick }, label);
	return h(
		Unfold,
		{ as: "section", className: "section venue", state: `${adding} ${deleting} ${venue.dates.length}` },
		h(
			"div",
			{ className: "row venue-head" },
			h("span", { className: "title venue-name" }, ...renderInline(venue.name)),
			h("span", { className: "tag" }, kindLabel(venue.kind)),
			h(OfficialLink, { venue }),
		),
		h(DateList, {
			venue,
			onDelete: (date: VenueDate) => run(changeVenue("DELETE", venue.name, "dates", date)),
		}),
		h(CheckLine, { venue, check: props.check, run }),
		projects.length === 0
			? null
			: h(
					"div",
					{ className: "venue-projects small" },
					h("span", { className: "faint" }, t`프로젝트`),
					...projects.map((project) => {
						const isTarget = project.targets.includes(venue.name);
						return h(
							"label",
							{ key: project.name, className: "check" },
							h("input", {
								type: "checkbox",
								checked: isTarget,
								onChange: () =>
									run(
										changeVenue(isTarget ? "DELETE" : "POST", venue.name, "projects", {
											project: project.name,
										}),
									),
							}),
							...renderInline(project.title),
						);
					}),
				),
		adding
			? h(DateForm, {
					onCancel: () => setAdding(false),
					onAdd: (date: VenueDate) => run(changeVenue("POST", venue.name, "dates", date), () => setAdding(false)),
				})
			: deleting
				? h(
						"div",
						{ className: "buttons" },
						h(
							"span",
							{ className: "small" },
							t`이 학회를 지울까요? 묶은 프로젝트에서도 빠집니다. 파일은 볼트의 .trash 폴더로 옮겨 되살릴 수 있습니다.`,
						),
						button(t`취소`, () => setDeleting(false)),
						button(t`지우기`, () => run(changeVenue("DELETE", venue.name)), "decide"),
					)
				: h(
						"div",
						{ className: "buttons" },
						button(t`날짜 추가`, () => setAdding(true)),
						button(t`학회 삭제`, () => setDeleting(true), "link"),
					),
	);
}

function OfficialLink(props: { venue: Venue }): ReactNode {
	const { url } = props.venue;
	if (url === undefined) return null;
	return h("a", { className: "link small", href: url, target: "_blank", rel: "noreferrer" }, t`공식 사이트`);
}

/** 남은 날짜는 모두, 지난 날짜는 접어서. onDelete가 있으면 줄마다 [삭제]. */
function DateList(props: { venue: Venue; onDelete?: (date: VenueDate) => void }): ReactNode {
	const today = todayLocal();
	const isPast = ({ date, end }: VenueDate) => (end ?? date) < today;
	const past = props.venue.dates.filter(isPast);
	const coming = props.venue.dates.filter((date) => !isPast(date));
	const line = (date: VenueDate, index: number) =>
		h(DateLine, { key: `${index}-${date.date}-${date.name}`, date, today, onDelete: props.onDelete });
	return h(
		Unfold,
		{ state: props.venue.dates.length },
		coming.length > 0
			? null
			: h(
					"p",
					{ className: "faint small" },
					past.length > 0
						? t`앞으로 남은 날짜가 없습니다. 적힌 날짜는 모두 지났습니다.`
						: props.venue.kind === "journal"
							? t`적힌 날짜가 없습니다.`
							: t`날짜 확인 전입니다. [날짜 추가]로 적을 수 있습니다.`,
				),
		...coming.map(line),
		past.length === 0
			? null
			: h("details", { className: "past" }, h("summary", null, t`지난 날짜 ${past.length}`), ...past.map(line)),
	);
}

function DateLine(props: { date: VenueDate; today: string; onDelete?: (date: VenueDate) => void }): ReactNode {
	const { date, today, onDelete } = props;
	const [asking, setAsking] = useState(false);
	const link = (label: string, onClick: () => void) =>
		h("button", { key: label, type: "button", className: "link", onClick }, label);
	return h(
		Unfold,
		{ className: "row", state: asking },
		h("span", { className: "date" }, date.end === undefined ? date.date : `${date.date} ~ ${date.end}`),
		h("span", { className: "title" }, ...renderInline(say(date.name))),
		h("span", { className: "pill" }, countdown(date, today)),
		date.note === undefined
			? null
			: h("span", { className: "faint small venue-note" }, ...renderInline(say(date.note))),
		h("span", { className: "grow" }),
		...(onDelete === undefined
			? []
			: asking
				? [
						h("span", { key: "ask", className: "small" }, t`이 날짜를 지울까요?`),
						link(t`지우기`, () => onDelete(date)),
						link(t`취소`, () => setAsking(false)),
					]
				: [link(t`삭제`, () => setAsking(true))]),
	);
}

/** "D-8", "오늘", "하는 중", "지남". */
function countdown({ date, end }: VenueDate, today: string): string {
	const days = daysUntil(today, date);
	if (days > 0) return `D-${days}`;
	if ((end ?? date) < today) return t`지남`;
	return days === 0 ? t`오늘` : t`하는 중`;
}

type NewVenue = Parameters<typeof createVenue>[0];

/** 유명한 학회를 분야별로. 한 번 누르면 공식 날짜까지 들어간다. */
function PresetPicker(props: { venues: Venue[]; run: Run }): ReactNode {
	const today = todayLocal();
	const fields = [...new Set(VENUE_PRESETS.map((preset) => preset.field))];
	return h(
		"div",
		null,
		h("p", { className: "faint small" }, t`누르면 공식 사이트에서 확인한 날짜까지 들어갑니다.`),
		...fields.map((field) =>
			h(
				"div",
				{ key: field, className: "preset-field" },
				h("h3", null, say(field)),
				h(
					"div",
					{ className: "presets" },
					...VENUE_PRESETS.filter((preset) => preset.field === field).map((preset) => {
						const added = props.venues.some((venue) => presetFor(venue.name) === preset);
						return h(
							"button",
							{
								key: preset.name,
								type: "button",
								className: "preset",
								disabled: added,
								onClick: () => props.run(createPresetVenue(preset.name)),
							},
							h("span", null, preset.name),
							h("span", { className: "faint small" }, added ? t`추가됨` : nextDate(preset, today)),
						);
					}),
				),
			),
		),
	);
}

/** 목록의 학회 옆에 보일 다음 날짜: "논문 마감 D-25". */
function nextDate(preset: Venue, today: string): string {
	if (preset.kind === "journal") return "";
	const next = preset.dates.find(({ date, end }) => (end ?? date) >= today);
	return next === undefined ? t`날짜 확인 전` : `${say(next.name)} ${countdown(next, today)}`;
}

/** 공식 사이트를 마지막으로 확인한 결과와 [공식 사이트에서 확인]. */
function CheckLine(props: {
	venue: Venue;
	check: VenueCheck | undefined;
	run: Run;
	onChecked?: () => void;
}): ReactNode {
	const { venue, check, run } = props;
	const [busy, setBusy] = useState(false);
	// 저널은 상시 접수라 읽을 날짜가 없다
	if (venue.kind === "journal" || (venue.url === undefined && presetFor(venue.name) === undefined)) return null;
	const look = () => {
		setBusy(true);
		const checking = checkVenue(venue.name).then((): SaveResult => ({ kind: "ok", hash: undefined }));
		run(
			checking.finally(() => setBusy(false)),
			props.onChecked,
		);
	};
	return h(
		"div",
		{ className: "venue-check small" },
		// 새로 넣은 날짜는 바로 위 목록에 있으니, 바뀐 것만 앞뒤로 보인다
		...(check?.changes ?? []).flatMap(({ name, from, to, at }) =>
			from === undefined
				? []
				: [
						h(
							"p",
							{ key: `${name}-${at}` },
							t`${localDay(at)} 바뀜: ${say(name)} ${spanText(from)} → ${spanText(to)}`,
						),
					],
		),
		...(check?.differs ?? []).map((differ) =>
			h(
				"p",
				{ key: `differ-${differ.name}`, className: "notice warning" },
				t`공식 사이트에는 ${say(differ.name)}이 ${spanText(differ.to)}로 적혀 있습니다. 직접 적으신 날짜라 바꾸지 않았습니다.`,
			),
		),
		h(
			"div",
			{ className: "buttons" },
			h("button", { type: "button", className: "link", disabled: busy, onClick: look }, t`공식 사이트에서 확인`),
			h("span", { className: "faint" }, busy ? t`읽는 중` : checkText(check)),
		),
	);
}

function kindLabel(kind: Venue["kind"]): string {
	return say(kind === "journal" ? "저널" : "학회", "kind");
}

function checkText(check: VenueCheck | undefined): string {
	if (check === undefined) return t`아직 확인하지 않음`;
	const when = localDay(check.at);
	if (check.status === "ok") return t`${when} 확인`;
	if (check.status === "nothing") return t`${when} 확인 · 페이지에서 날짜를 찾지 못했습니다`;
	return t`${when} 사이트를 읽지 못했습니다 (${check.detail ?? ""})`;
}

function localDay(at: string): string {
	return dayOf(new Date(at)).slice(5);
}

function spanText({ date, end }: { date: string; end?: string }): string {
	return end === undefined ? date : `${date} ~ ${end}`;
}

function VenueForm(props: { onAdd: (venue: NewVenue) => void; onCancel: () => void }): ReactNode {
	const [name, setName] = useState("");
	const [url, setUrl] = useState("");
	const [kind, setKind] = useState<NewVenue["kind"]>("conference");
	return h(
		"form",
		{
			className: "event-form",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				props.onAdd({ name, url, kind });
			},
		},
		h(TextInput, { label: t`이름 (예: ACL2027)`, value: name, onChange: setName, required: true, autoFocus: true }),
		h(TextInput, { label: t`공식 사이트 주소 (선택)`, value: url, onChange: setUrl, type: "url" }),
		h(
			"label",
			{ className: "field small faint" },
			t`종류`,
			h(
				"select",
				{
					className: "pick",
					value: kind,
					onChange: (event: { target: { value: string } }) =>
						setKind(event.target.value === "journal" ? "journal" : "conference"),
				},
				h("option", { value: "conference" }, kindLabel("conference")),
				h("option", { value: "journal" }, t`저널`),
			),
		),
		h(FormButtons, { onCancel: props.onCancel }),
	);
}

function DateForm(props: { onAdd: (date: VenueDate) => void; onCancel: () => void }): ReactNode {
	const [name, setName] = useState("");
	const [date, setDate] = useState("");
	const [end, setEnd] = useState("");
	const [note, setNote] = useState("");
	return h(
		"form",
		{
			className: "event-form",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				props.onAdd({ name, date, end: end || undefined, note: note || undefined });
			},
		},
		h(TextInput, { label: t`이름 (예: 논문 마감)`, value: name, onChange: setName, required: true, autoFocus: true }),
		h(TextInput, { label: t`날짜`, value: date, onChange: setDate, required: true, type: "date" }),
		h(TextInput, { label: t`끝나는 날 (선택)`, value: end, onChange: setEnd, type: "date", min: date }),
		h(TextInput, { label: t`메모 (선택, 예: AoE)`, value: note, onChange: setNote }),
		h(FormButtons, { onCancel: props.onCancel }),
	);
}

function TextInput(props: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	type?: string;
	required?: boolean;
	autoFocus?: boolean;
	min?: string;
}): ReactNode {
	const { label, onChange, ...input } = props;
	return h(
		"label",
		{ className: "field small faint" },
		label,
		h("input", { ...input, onChange: (event: { target: { value: string } }) => onChange(event.target.value) }),
	);
}

function FormButtons(props: { onCancel: () => void }): ReactNode {
	return h(
		"div",
		{ className: "buttons" },
		h("button", { type: "button", className: "secondary", onClick: props.onCancel }, t`취소`),
		h("button", { type: "submit", className: "primary" }, t`추가`),
	);
}
