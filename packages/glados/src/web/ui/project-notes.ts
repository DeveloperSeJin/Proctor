/// <reference lib="dom" />
// 프로젝트 · 연구노트 탭 (docs/design.md 8-2): 달력(노트 수만큼 점, 일정 있는 날 테두리) + 고른 날의 노트·일정,
// 새 노트 쓰기, 노트 열어 고치기. 저장할 때 그사이 Obsidian에서 바뀌었으면 저장하지 않고 알린다 (자동 저장·이미지는 다음에).
import { createElement as h, type ReactNode, useEffect, useState } from "react";
import { occurrencesBetween } from "../../vault/calendar.ts";
import type { Note, NoteSummary } from "../../vault/notes.ts";
import type { ProjectView } from "../../vault/project-view.ts";
import { createNote, fetchNote, saveNote } from "./api.ts";
import { addMonths, dateTitle, monthCells, todayLocal } from "./dates.ts";

/** 연구노트 탭. onChanged는 쓴 뒤 볼트를 다시 읽는다. */
export function NotesTab(props: { name: string; view: ProjectView; onChanged: () => void }): ReactNode {
	const today = todayLocal();
	const [month, setMonth] = useState(today.slice(0, 7));
	const [selected, setSelected] = useState(today);
	const [editing, setEditing] = useState<{ kind: "new" } | { kind: "open"; file: string } | undefined>(undefined);
	const notesOn = (date: string) => props.view.notes.filter((note) => note.date === date);
	const events = occurrencesBetween(props.view.events, `${month}-01`, `${month}-31`);
	const close = () => {
		setEditing(undefined);
		props.onChanged();
	};

	if (editing?.kind === "new")
		return h(NewNoteForm, {
			name: props.name,
			date: selected,
			onDone: (file: string | undefined) => {
				props.onChanged();
				setEditing(file === undefined ? undefined : { kind: "open", file });
			},
		});
	if (editing?.kind === "open") return h(NoteEditor, { name: props.name, file: editing.file, onClose: close });

	return h(
		"div",
		null,
		h(
			"div",
			{ className: "month-head" },
			h("button", { type: "button", className: "secondary", onClick: () => setMonth(addMonths(month, -1)) }, "‹"),
			h("span", { className: "month-title" }, `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`),
			h("button", { type: "button", className: "secondary", onClick: () => setMonth(addMonths(month, 1)) }, "›"),
			h(
				"button",
				{
					type: "button",
					className: "link",
					onClick: () => {
						setMonth(today.slice(0, 7));
						setSelected(today);
					},
				},
				"오늘",
			),
		),
		h(
			"div",
			{ className: "calendar" },
			...["일", "월", "화", "수", "목", "금", "토"].map((day) => h("div", { key: day, className: "weekday" }, day)),
			...monthCells(month).map((date, index) =>
				date === undefined
					? h("div", { key: `empty-${index}`, className: "day empty" })
					: h(DayCell, {
							key: date,
							date,
							today,
							selected: date === selected,
							notes: notesOn(date).length,
							hasEvent: events.some((event) => event.date === date),
							onSelect: () => setSelected(date),
						}),
			),
		),
		h(
			"section",
			{ className: "section day-box" },
			h("h2", null, dateTitle(selected)),
			...notesOn(selected).map((note) =>
				h(NoteLine, { key: note.file, note, onOpen: () => setEditing({ kind: "open", file: note.file }) }),
			),
			...events
				.filter((event) => event.date === selected)
				.map((event, index) =>
					h(
						"div",
						{ key: `event-${index}`, className: "row" },
						h("span", { className: "time mono faint" }, event.time ?? ""),
						h("span", { className: "title" }, event.title),
					),
				),
			notesOn(selected).length === 0 ? h("p", { className: "faint small" }, "이 날의 연구노트가 없습니다.") : null,
			h(
				"button",
				{ type: "button", className: "secondary", onClick: () => setEditing({ kind: "new" }) },
				"이 날짜에 연구노트 쓰기",
			),
		),
	);
}

// 달력 점은 3개까지 (docs/design.md 7장: 노트 수만큼 진해짐 3단계)
const MAX_DOTS = 3;

function DayCell(props: {
	date: string;
	today: string;
	selected: boolean;
	notes: number;
	hasEvent: boolean;
	onSelect: () => void;
}): ReactNode {
	const classes = [
		"day",
		props.selected ? "selected" : "",
		props.date === props.today ? "today" : "",
		props.hasEvent ? "event" : "",
	];
	return h(
		"button",
		{ type: "button", className: classes.filter((name) => name !== "").join(" "), onClick: props.onSelect },
		h("span", { className: "day-number" }, String(Number(props.date.slice(8)))),
		h("span", { className: "dots" }, "•".repeat(Math.min(props.notes, MAX_DOTS))),
	);
}

function NoteLine(props: { note: NoteSummary; onOpen: () => void }): ReactNode {
	return h(
		"button",
		{ type: "button", className: "row row-button", onClick: props.onOpen },
		h("span", { className: "title" }, props.note.title),
		h("span", { className: "faint small clip" }, props.note.firstLine),
	);
}

function NewNoteForm(props: { name: string; date: string; onDone: (file: string | undefined) => void }): ReactNode {
	const [title, setTitle] = useState("");
	const [body, setBody] = useState("");
	const [error, setError] = useState<string | undefined>(undefined);
	return h(
		"form",
		{
			className: "note-form",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				createNote(props.name, { date: props.date, title, body })
					.then((file) => props.onDone(file))
					.catch((reason: unknown) => setError(String(reason)));
			},
		},
		h("h2", null, `${dateTitle(props.date)} · 새 연구노트`),
		h("input", {
			placeholder: "제목",
			value: title,
			onChange: (event: { target: { value: string } }) => setTitle(event.target.value),
		}),
		h("textarea", {
			rows: 12,
			placeholder: "내용 (마크다운)",
			value: body,
			onChange: (event: { target: { value: string } }) => setBody(event.target.value),
		}),
		error === undefined ? null : h("p", { className: "notice error" }, error),
		h(
			"div",
			{ className: "buttons" },
			h("button", { type: "button", className: "secondary", onClick: () => props.onDone(undefined) }, "취소"),
			h("button", { type: "submit", className: "primary" }, "만들기"),
		),
	);
}

/** 노트 고치기. 읽은 판의 해시를 들고 있다가 저장할 때 보낸다. */
function NoteEditor(props: { name: string; file: string; onClose: () => void }): ReactNode {
	const [note, setNote] = useState<Note | undefined>(undefined);
	const [text, setText] = useState("");
	const [status, setStatus] = useState<"clean" | "dirty" | "saved" | "changed" | "missing">("clean");
	const [error, setError] = useState<string | undefined>(undefined);
	const fail = (reason: unknown) => setError(String(reason));
	// 저장하지 않은 글이 있는가: 읽은(또는 마지막으로 저장한) 판과 다른가
	const unsaved = note !== undefined && text !== note.content;
	const load = () => {
		fetchNote(props.name, props.file).then((loaded) => {
			if (loaded === undefined) return setStatus("missing");
			setNote(loaded);
			setText(loaded.content);
			setStatus("clean");
			setError(undefined);
		}, fail);
	};
	useEffect(() => {
		load();
	}, [props.name, props.file]);
	const save = () => {
		if (note === undefined) return;
		saveNote(props.name, props.file, text, note.hash).then((result) => {
			if (result.kind === "changed") return setStatus("changed");
			setNote({ ...note, content: text, hash: result.hash ?? note.hash });
			setStatus("saved");
			setError(undefined);
		}, fail);
	};
	if (status === "missing")
		return h(
			"p",
			{ className: "notice" },
			"이 노트가 볼트에 없습니다.",
			h("button", { type: "button", className: "link", onClick: props.onClose }, " 돌아가기"),
		);
	return h(
		"div",
		{ className: "note-form" },
		h("h2", null, props.file.replace(/\.md$/, "")),
		h("textarea", {
			rows: 12,
			value: text,
			disabled: note === undefined,
			onChange: (event: { target: { value: string } }) => {
				setText(event.target.value);
				setStatus("dirty");
			},
		}),
		error === undefined ? null : h("p", { className: "notice error" }, `읽거나 저장하지 못했습니다: ${error}`),
		status === "changed"
			? h(
					"p",
					{ className: "notice warning" },
					"그사이 볼트(Obsidian 등)에서 이 노트가 바뀌어 저장하지 않았습니다. 고친 글은 위 칸에 그대로 있습니다. ",
					h(
						"button",
						{ type: "button", className: "link", onClick: load },
						"볼트 판 다시 읽기 (고친 글은 사라짐)",
					),
				)
			: null,
		h(
			"div",
			{ className: "buttons" },
			h(
				"button",
				{ type: "button", className: "secondary", onClick: props.onClose },
				unsaved ? "저장하지 않고 닫기" : "닫기",
			),
			h(
				"button",
				{ type: "button", className: "primary", disabled: !unsaved || status === "changed", onClick: save },
				status === "saved" ? "저장됨" : "저장",
			),
		),
	);
}
