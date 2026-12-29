/// <reference lib="dom" />
// 프로젝트 · 연구노트 탭 (docs/design.md 8-2): 달력(노트 수만큼 점, 일정 있는 날 테두리) + 고른 날의 노트·하루 기록·일정,
// 새 노트 쓰기, 노트 열어 고치기([저장]을 눌러야 저장)와 버리기. 그사이 Obsidian에서 바뀌었으면 저장하지 않고 알린다. 이미지를 붙여 넣으면 attachments/에 저장하고 ![[파일]]로 넣는다.

import { createElement as h, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { say, t } from "../../language.ts";
import { occurrencesBetween } from "../../vault/calendar.ts";
import type { Note, NoteSummary } from "../../vault/notes.ts";
import type { ProjectView } from "../../vault/project-view.ts";
import { createNote, deleteNote, fetchNote, imageUrl, saveNote, uploadImage } from "./api.ts";
import { addMonths, dateTitle, monthCells, monthTitle, todayLocal, weekdayNames } from "./dates.ts";
import { EventList } from "./events.ts";
import { hasLatex, imagesIn, renderFirstLine, renderInline, renderMarkdown } from "./markdown.ts";
import { draftOf, hasDrafts, keepDraft, NoteSaver, type SaveState } from "./note-save.ts";
import { goBack, routeHash, useVisitDay } from "./route.ts";
import { moveScreen, type ScreenMove } from "./screen-move.ts";
import { Unfold } from "./unfold.ts";

type Editing = { kind: "new" } | { kind: "open"; file: string };

function editingMove(from: Editing | undefined, to: Editing | undefined): ScreenMove {
	if (to === undefined) return "back";
	return from === undefined ? "forward" : "switch";
}

/** 연구노트 탭. note가 있으면 그 노트를 연 채로 시작한다. onChanged는 쓴 뒤 볼트를 다시 읽는다. */
export function NotesTab(props: {
	name: string;
	note: string | undefined;
	view: ProjectView;
	onChanged: () => void;
}): ReactNode {
	const today = todayLocal();
	const [selected, setSelected] = useVisitDay(today);
	const [month, setMonth] = useState(selected.slice(0, 7));
	const [editing, showEditing] = useState<Editing | undefined>(
		props.note === undefined ? undefined : { kind: "open", file: props.note },
	);
	// 달력과 노트는 주소가 같지만 다른 화면처럼 넘어간다
	const setEditing = (next: Editing | undefined) => moveScreen(editingMove(editing, next), () => showEditing(next));
	const notesOn = (date: string) => props.view.notes.filter((note) => note.date === date);
	const events = occurrencesBetween(props.view.events, `${month}-01`, `${month}-31`);
	const close = () => {
		props.onChanged();
		// 다른 화면에서 연 노트는 닫으면 그 화면으로, 달력에서 연 노트는 달력으로
		if (props.note !== undefined) goBack({ kind: "project", name: props.name, tab: "notes" });
		else setEditing(undefined);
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
	if (editing?.kind === "open")
		return h(NoteScreen, { name: props.name, file: editing.file, view: props.view, onClose: close });

	return h(
		"div",
		null,
		h(
			"div",
			{ className: "month-head" },
			h("button", { type: "button", className: "secondary", onClick: () => setMonth(addMonths(month, -1)) }, "‹"),
			h("span", { className: "month-title" }, monthTitle(month)),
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
				t`오늘`,
			),
		),
		h(
			Unfold,
			{ className: "calendar", state: month },
			...weekdayNames().map((day) => h("div", { key: day, className: "weekday" }, day)),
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
			Unfold,
			{ as: "section", className: "section day-box", state: selected },
			h("h2", null, dateTitle(selected)),
			...notesOn(selected).map((note) =>
				h(NoteLine, { key: note.file, note, onOpen: () => setEditing({ kind: "open", file: note.file }) }),
			),
			...props.view.records
				.filter((record) => record.date === selected)
				.map((record) =>
					h(
						"a",
						{
							key: record.path,
							className: "row link-row",
							href: routeHash({ kind: "document", path: record.path }),
						},
						h("span", { className: "title" }, ...renderInline(say(record.title))),
					),
				),
			notesOn(selected).length === 0 ? h("p", { className: "faint small" }, t`이 날의 연구노트가 없습니다.`) : null,
			h(
				"button",
				{ type: "button", className: "secondary", onClick: () => setEditing({ kind: "new" }) },
				t`이 날짜에 연구노트 쓰기`,
			),
			h("h2", null, t`일정`),
			h(EventList, {
				project: props.name,
				events: occurrencesBetween(props.view.events, selected, selected),
				date: selected,
				showDate: false,
				onChanged: props.onChanged,
			}),
		),
		h(AllNotes, { name: props.name, notes: props.view.notes }),
	);
}

/** 모든 연구노트를 달마다 묶어 늦은 것부터. 날짜를 몰라 달력에 없는 노트도 맨 뒤에 보인다. */
function AllNotes(props: { name: string; notes: NoteSummary[] }): ReactNode {
	const { notes } = props;
	const months = new Set(notes.map((note) => note.date?.slice(0, 7)).filter((month) => month !== undefined));
	const groups = [...months, undefined]
		.map((month) => ({ month, notes: notes.filter((note) => note.date?.slice(0, 7) === month) }))
		.filter((group) => group.notes.length > 0);
	return h(
		"section",
		{ className: "section" },
		h("h2", null, t`전체 연구노트 (${notes.length})`),
		notes.length === 0 ? h("p", { className: "faint small" }, t`연구노트가 없습니다.`) : null,
		...groups.map((group) =>
			h(
				"div",
				{ key: group.month ?? "none", className: "note-month" },
				h("h3", null, group.month === undefined ? t`날짜 없음` : monthTitle(group.month)),
				...group.notes.map((note) =>
					// 주소로 열어야 닫았을 때 이 목록의 보던 자리로 돌아온다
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
		h("span", { className: "title" }, ...renderInline(props.note.title)),
		h("span", { className: "faint small clip" }, ...renderFirstLine(props.note.firstLine)),
	);
}

/** 새 노트 쓰기. onDone은 만든 파일 이름, 취소면 undefined. */
export function NewNoteForm(props: {
	name: string;
	date: string;
	onDone: (file: string | undefined) => void;
}): ReactNode {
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
		h("h2", null, t`${dateTitle(props.date)} · 새 연구노트`),
		h("input", {
			placeholder: t`제목`,
			autoFocus: true,
			value: title,
			onChange: (event: { target: { value: string } }) => setTitle(event.target.value),
		}),
		h("textarea", {
			rows: 12,
			placeholder: t`내용 (마크다운)`,
			value: body,
			onChange: (event: { target: { value: string } }) => setBody(event.target.value),
		}),
		error === undefined ? null : h("p", { className: "notice error" }, error),
		h(
			"div",
			{ className: "buttons" },
			h("button", { type: "button", className: "secondary", onClick: () => props.onDone(undefined) }, t`취소`),
			h("button", { type: "submit", className: "primary" }, t`만들기`),
		),
	);
}

/** 저장하지 않은 노트가 있으면, 창을 닫기 전에 브라우저가 묻게 한다. */
function warnUnsaved(event: BeforeUnloadEvent): void {
	if (hasDrafts()) event.preventDefault();
}

/** 앞머리(날짜·프로젝트)를 뺀 본문. */
function noteBody(text: string): string {
	return text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
}

const SAVE_LABEL: Record<SaveState["kind"], string> = {
	saved: "저장됨",
	dirty: "저장하지 않음",
	saving: "저장 중",
	changed: "저장하지 않음",
	failed: "저장하지 못함",
};

/** React의 붙여넣기 사건에서 쓰는 부분. */
interface PasteEvent {
	clipboardData: DataTransfer;
	currentTarget: HTMLTextAreaElement;
	preventDefault: () => void;
}

/** 노트 하나. 그린 모습으로 열리고(빈 노트는 바로 고치기) [수정]을 누르면 글을 고친다. [저장]을 눌러야 저장하고(note-save.ts), 고치지 않는 동안 볼트에서 바뀌면 새 글을 보인다. */
function NoteScreen(props: { name: string; file: string; view: ProjectView; onClose: () => void }): ReactNode {
	const { name, file } = props;
	const saver = useRef<NoteSaver | undefined>(undefined);
	const [text, setText] = useState("");
	const [state, setState] = useState<SaveState | undefined>(undefined);
	const [missing, setMissing] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const [editing, setEditing] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const [closing, setClosing] = useState(false);
	const open = useCallback(
		(note: Note) => {
			if (saver.current === undefined && noteBody(note.content).trim() === "") setEditing(true);
			// 전에 저장하지 않고 다른 화면으로 갔으면 그 글을 이어서 고친다
			const draft = draftOf(name, file);
			saver.current = new NoteSaver(
				draft?.note ?? note,
				(content, hash) => saveNote(name, file, content, hash),
				setState,
			);
			saver.current.edit(draft?.text ?? note.content);
			setText(draft?.text ?? note.content);
			if (draft !== undefined) setEditing(true);
			setError(undefined);
		},
		[name, file],
	);
	const load = () =>
		fetchNote(name, file).then(
			(note) => {
				keepDraft(name, file, undefined);
				if (note === undefined) setMissing(true);
				else open(note);
			},
			(reason: unknown) => setError(t`읽지 못했습니다: ${String(reason)}`),
		);
	// 볼트가 바뀔 때마다 view가 새로 온다. 고치던 글이 있으면 건드리지 않는다 (저장할 때 부딪힘을 안다)
	useEffect(() => {
		let current = true;
		fetchNote(name, file).then(
			(note) => {
				if (!current || saver.current?.draft !== undefined) return;
				if (note === undefined) return setMissing(true);
				setMissing(false);
				if (note.hash !== saver.current?.hash) open(note);
			},
			(reason: unknown) => {
				if (current) setError(t`읽지 못했습니다: ${String(reason)}`);
			},
		);
		return () => {
			current = false;
		};
	}, [name, file, open, props.view]);
	// 이 노트를 떠나 있어도 남은 글이 있으면 묻게, 떼지 않는다 (같은 함수라 한 번만 붙는다)
	useEffect(() => window.addEventListener("beforeunload", warnUnsaved), []);
	const change = (next: string) => {
		setText(next);
		saver.current?.edit(next);
		keepDraft(name, file, saver.current?.draft);
	};
	const paste = (event: PasteEvent) => {
		const image = [...event.clipboardData.files].find((pasted) => pasted.type.startsWith("image/"));
		if (image === undefined) return;
		event.preventDefault();
		const area = event.currentTarget;
		uploadImage(name, image).then(
			(saved) => {
				setError(undefined);
				// 올리는 동안 더 쓴 글이 있을 수 있어, 지금 칸의 글과 커서 자리에 넣는다
				change(`${area.value.slice(0, area.selectionStart)}![[${saved}]]\n${area.value.slice(area.selectionEnd)}`);
			},
			(reason: unknown) => setError(t`이미지를 붙이지 못했습니다: ${String(reason)}`),
		);
	};
	const discard = () => {
		keepDraft(name, file, undefined);
		props.onClose();
	};
	const save = async () => {
		setClosing(false);
		await saver.current?.save();
		keepDraft(name, file, saver.current?.draft);
		if (saver.current?.draft === undefined) setEditing(false);
	};
	const remove = async () => {
		setDeleting(false);
		if (saver.current === undefined) return;
		try {
			const result = await deleteNote(name, file, saver.current.hash);
			if (result.kind === "ok") discard();
			else setError(t`그사이 볼트에서 이 노트가 바뀌어 지우지 않았습니다. 바뀐 글을 확인하고 다시 눌러 주세요.`);
		} catch (reason) {
			setError(t`지우지 못했습니다: ${String(reason)}`);
		}
	};
	if (missing)
		return h(
			"p",
			{ className: "notice" },
			t`이 노트가 볼트에 없습니다.`,
			h("button", { type: "button", className: "link", onClick: props.onClose }, t` 돌아가기`),
		);
	return h(
		Unfold,
		{ className: "note-form", state: `${editing} ${deleting} ${closing}` },
		// 제목과 버튼은 긴 노트를 내려도 위에 붙어 있다
		h(
			"div",
			{ className: "note-head" },
			h("h2", null, ...renderInline(file.replace(/\.md$/, ""))),
			editing && state !== undefined
				? h("span", { className: "faint small", role: "status" }, say(SAVE_LABEL[state.kind]))
				: null,
			// 볼 때는 [수정], 고치는 중에는 같은 자리에 [저장]만 보인다
			editing
				? h(
						"button",
						{
							type: "button",
							className: "secondary",
							disabled: state?.kind === "saving",
							onClick: () => void save(),
						},
						t`저장`,
					)
				: h(
						"button",
						{
							type: "button",
							className: "secondary",
							disabled: state === undefined,
							onClick: () => setEditing(true),
						},
						t`수정`,
					),
			h(
				"button",
				{ type: "button", className: "secondary", disabled: state === undefined, onClick: () => setDeleting(true) },
				t`삭제`,
			),
		),
		deleting
			? h(
					"div",
					{ className: "buttons" },
					h(
						"span",
						{ className: "small" },
						t`이 연구노트를 지울까요? 볼트의 .trash 폴더로 옮겨 되살릴 수 있습니다.`,
					),
					h("button", { type: "button", className: "secondary", onClick: () => setDeleting(false) }, t`취소`),
					h("button", { type: "button", className: "decide", onClick: () => void remove() }, t`지우기`),
				)
			: null,
		editing
			? h("textarea", {
					rows: 16,
					value: text,
					"aria-label": t`연구노트`,
					onChange: (event: { target: { value: string } }) => change(event.target.value),
					onPaste: paste,
				})
			: h("div", { className: "md note-read" }, ...renderMarkdown(noteBody(text), (image) => imageUrl(name, image))),
		error === undefined ? null : h("p", { className: "notice error" }, error),
		// 고치는 칸에는 글자만 들어가므로, 수식이나 이미지가 있으면 그린 모습을 아래에 함께 보인다
		editing && (hasLatex(text) || imagesIn(text).length > 0)
			? h(
					"div",
					{ className: "note-preview md", "aria-label": t`미리보기` },
					h("p", { className: "faint small" }, t`미리보기`),
					...renderMarkdown(noteBody(text), (image) => imageUrl(name, image)),
				)
			: null,
		state?.kind === "failed" ? h("p", { className: "notice error" }, t`저장하지 못했습니다: ${state.message}`) : null,
		state?.kind === "changed"
			? h(
					"p",
					{ className: "notice warning" },
					t`그사이 볼트(Obsidian 등)에서 이 노트가 바뀌어 저장하지 않았습니다. 고친 글은 위 칸에 그대로 있습니다. `,
					h(
						"button",
						{ type: "button", className: "link", onClick: () => void load() },
						t`볼트 판 다시 읽기 (고친 글은 사라짐)`,
					),
				)
			: null,
		h(
			"div",
			{ className: "note-foot" },
			...(closing
				? [
						h("span", { key: "ask", className: "small" }, t`저장하지 않은 글이 있습니다. 닫으면 사라집니다.`),
						h(
							"button",
							{ key: "discard", type: "button", className: "secondary", onClick: discard },
							t`저장하지 않고 닫기`,
						),
						h(
							"button",
							{ key: "stay", type: "button", className: "link", onClick: () => setClosing(false) },
							t`계속 고치기`,
						),
					]
				: [
						h(
							"button",
							{
								key: "close",
								type: "button",
								className: "secondary",
								onClick: () => (saver.current?.draft === undefined ? discard() : setClosing(true)),
							},
							t`닫기`,
						),
					]),
		),
	);
}
