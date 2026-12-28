/// <reference lib="dom" />
// 학회 화면(모든 학회·저널)과 프로젝트 개요의 "타겟 학회" 칸. 날짜는 볼트 40_Venues/의 앞머리에 적힌다.
import { createElement as h, type ReactNode, useCallback, useEffect, useState } from "react";
import type { Venue, VenueDate } from "../../vault/venues.ts";
import type { VenuesView } from "../venue-routes.ts";
import { changeVenue, createVenue, fetchVenues, type SaveResult } from "./api.ts";
import { daysUntil, todayLocal } from "./dates.ts";
import { renderInline } from "./markdown.ts";
import { routeHash } from "./route.ts";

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
					? "쓰지 않았습니다. 같은 것이 이미 있거나 그사이 볼트에서 바뀌었습니다. 다시 읽었습니다."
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
	if (view === undefined) return h("p", { className: "faint" }, message ?? "읽는 중");
	return h(
		"div",
		null,
		h("h1", null, "학회"),
		h(
			"p",
			{ className: "summary" },
			"노리는 학회와 저널의 날짜입니다. 프로젝트에 묶으면 그 프로젝트의 일정에도 보입니다.",
		),
		message === undefined ? null : h("p", { className: "notice warning" }, message),
		view.venues.length === 0 ? h("p", { className: "faint" }, "아직 적은 학회가 없습니다.") : null,
		...view.venues.map((venue) => h(VenueCard, { key: venue.name, venue, projects: view.projects, run })),
		adding
			? h(VenueForm, {
					onCancel: () => setAdding(false),
					onAdd: (venue: NewVenue) => run(createVenue(venue), () => setAdding(false)),
				})
			: h(
					"div",
					{ className: "buttons" },
					h("button", { type: "button", className: "secondary", onClick: () => setAdding(true) }, "학회 추가"),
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
	return h(
		"section",
		{ className: "section" },
		h("h2", null, "타겟 학회"),
		targets.length === 0 ? h("p", { className: "faint" }, "묶은 학회가 없습니다.") : null,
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
					h("button", { type: "button", className: "link", onClick: () => change("DELETE", name) }, "빼기"),
				),
				view !== undefined && venue === undefined
					? h("p", { className: "faint small" }, "볼트의 40_Venues에 이 학회 파일이 없습니다.")
					: null,
				...(venue === undefined ? [] : [h(DateList, { key: "dates", venue })]),
			);
		}),
		message === undefined ? null : h("p", { className: "notice warning" }, message),
		h(
			"div",
			{ className: "buttons" },
			others.length === 0
				? null
				: h(
						"select",
						{
							className: "pick",
							value: "",
							"aria-label": "이 프로젝트에 묶을 학회",
							onChange: (event: { target: { value: string } }) => change("POST", event.target.value),
						},
						h("option", { value: "", disabled: true }, "학회 묶기"),
						...others.map((venue) => h("option", { key: venue.name, value: venue.name }, venue.name)),
					),
			h("a", { className: "link", href: routeHash({ kind: "venues" }) }, "학회 날짜 고치기"),
		),
	);
}

type Run = ReturnType<typeof useVenues>["run"];

function VenueCard(props: { venue: Venue; projects: VenuesView["projects"]; run: Run }): ReactNode {
	const { venue, projects, run } = props;
	const [adding, setAdding] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const button = (label: string, onClick: () => void, className = "secondary") =>
		h("button", { type: "button", className, onClick }, label);
	return h(
		"section",
		{ className: "section venue" },
		h(
			"div",
			{ className: "row venue-head" },
			h("span", { className: "title venue-name" }, ...renderInline(venue.name)),
			h("span", { className: "tag" }, venue.kind === "journal" ? "저널" : "학회"),
			h(OfficialLink, { venue }),
			venue.checked === undefined ? null : h("span", { className: "faint small" }, `${venue.checked} 확인`),
		),
		h(DateList, {
			venue,
			onDelete: (date: VenueDate) => run(changeVenue("DELETE", venue.name, "dates", date)),
		}),
		projects.length === 0
			? null
			: h(
					"div",
					{ className: "venue-projects small" },
					h("span", { className: "faint" }, "프로젝트"),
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
							"이 학회를 지울까요? 볼트의 .trash 폴더로 옮겨 되살릴 수 있습니다.",
						),
						button("취소", () => setDeleting(false)),
						button("지우기", () => run(changeVenue("DELETE", venue.name)), "decide"),
					)
				: h(
						"div",
						{ className: "buttons" },
						button("날짜 추가", () => setAdding(true)),
						button("학회 삭제", () => setDeleting(true), "link"),
					),
	);
}

function OfficialLink(props: { venue: Venue }): ReactNode {
	const { url } = props.venue;
	if (url === undefined) return null;
	return h("a", { className: "link small", href: url, target: "_blank", rel: "noreferrer" }, "공식 사이트");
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
		"div",
		null,
		coming.length === 0 ? h("p", { className: "faint small" }, "남은 날짜가 없습니다.") : null,
		...coming.map(line),
		past.length === 0
			? null
			: h("details", { className: "past" }, h("summary", null, `지난 날짜 ${past.length}`), ...past.map(line)),
	);
}

function DateLine(props: { date: VenueDate; today: string; onDelete?: (date: VenueDate) => void }): ReactNode {
	const { date, today, onDelete } = props;
	const [asking, setAsking] = useState(false);
	const link = (label: string, onClick: () => void) =>
		h("button", { key: label, type: "button", className: "link", onClick }, label);
	return h(
		"div",
		{ className: "row" },
		h("span", { className: "date" }, date.end === undefined ? date.date : `${date.date} ~ ${date.end}`),
		h("span", { className: "title" }, ...renderInline(date.name)),
		h("span", { className: "pill" }, countdown(date, today)),
		date.note === undefined ? null : h("span", { className: "faint small venue-note" }, ...renderInline(date.note)),
		h("span", { className: "grow" }),
		...(onDelete === undefined
			? []
			: asking
				? [
						h("span", { key: "ask", className: "small" }, "이 날짜를 지울까요?"),
						link("지우기", () => onDelete(date)),
						link("취소", () => setAsking(false)),
					]
				: [link("삭제", () => setAsking(true))]),
	);
}

/** "D-8", "오늘", "하는 중", "지남". */
function countdown({ date, end }: VenueDate, today: string): string {
	const days = daysUntil(today, date);
	if (days > 0) return `D-${days}`;
	if ((end ?? date) < today) return "지남";
	return days === 0 ? "오늘" : "하는 중";
}

type NewVenue = Parameters<typeof createVenue>[0];

// 자주 노리는 곳 (docs/record.md 2장의 기본 목록 + ACL). 누르면 칸을 채운다. 연도는 연구원님이 붙인다
const PRESETS: NewVenue[] = [
	{ name: "ACL", kind: "conference", url: "https://www.aclweb.org/" },
	{ name: "ICLR", kind: "conference", url: "https://iclr.cc/" },
	{ name: "NeurIPS", kind: "conference", url: "https://neurips.cc/" },
	{ name: "AAAI", kind: "conference", url: "https://aaai.org/" },
	{ name: "ACII", kind: "conference", url: "https://acii-conf.net/" },
	{ name: "TNSRE", kind: "journal", url: "https://www.embs.org/tnsre/" },
	{ name: "JBHI", kind: "journal", url: "https://www.embs.org/jbhi/" },
	{ name: "TAFFC", kind: "journal", url: "https://www.computer.org/csdl/journal/ta" },
	{ name: "JNE", kind: "journal", url: "https://iopscience.iop.org/journal/1741-2552" },
];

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
		h(
			"div",
			{ className: "presets" },
			...PRESETS.map((preset) =>
				h(
					"button",
					{
						key: preset.name,
						type: "button",
						className: preset.url === url ? "preset active" : "preset",
						onClick: () => {
							setName(preset.name);
							setUrl(preset.url);
							setKind(preset.kind);
						},
					},
					preset.name,
				),
			),
		),
		h(TextInput, { label: "이름 (예: ACL2027)", value: name, onChange: setName, required: true, autoFocus: true }),
		h(TextInput, { label: "공식 사이트 주소 (선택)", value: url, onChange: setUrl, type: "url" }),
		h(
			"label",
			{ className: "field small faint" },
			"종류",
			h(
				"select",
				{
					className: "pick",
					value: kind,
					onChange: (event: { target: { value: string } }) =>
						setKind(event.target.value === "journal" ? "journal" : "conference"),
				},
				h("option", { value: "conference" }, "학회"),
				h("option", { value: "journal" }, "저널"),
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
		h(TextInput, { label: "이름 (예: 논문 마감)", value: name, onChange: setName, required: true, autoFocus: true }),
		h(TextInput, { label: "날짜", value: date, onChange: setDate, required: true, type: "date" }),
		h(TextInput, { label: "끝나는 날 (선택)", value: end, onChange: setEnd, type: "date", min: date }),
		h(TextInput, { label: "메모 (선택, 예: AoE)", value: note, onChange: setNote }),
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
		h("button", { type: "button", className: "secondary", onClick: props.onCancel }, "취소"),
		h("button", { type: "submit", className: "primary" }, "추가"),
	);
}
