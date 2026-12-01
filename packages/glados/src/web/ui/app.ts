/// <reference lib="dom" />
// 화면 v4의 첫 판 (docs/design.md 8장): 왼쪽 메뉴 + 가운데 한 열의 "오늘" + 아래 입력창 하나 + 위로 열리는 대화 패널.
// JSX 없이 React.createElement(h)로 쓴다 (저장소의 루트 검사가 JSX를 받지 않음).
import { createElement as h, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { TodayEvent, TodayTask } from "../../vault/today.ts";
import { fetchToday, followEvents, sendAnswer, sendChat, type TodayResponse } from "./api.ts";
import { applyEvent, type ChatEntry, type ChatState, EMPTY_CHAT, type PendingAsk, removeAsk } from "./chat.ts";
import { renderMarkdown } from "./markdown.ts";

/** 화면 전체. */
export function App(): ReactNode {
	const [today, setToday] = useState<TodayResponse | undefined>(undefined);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [chat, setChat] = useState<ChatState>(EMPTY_CHAT);
	const [chatOpen, setChatOpen] = useState(false);
	const [connected, setConnected] = useState(true);

	const reload = useCallback(() => {
		fetchToday()
			.then((data) => {
				setToday(data);
				setLoadError(undefined);
			})
			.catch((error: unknown) => setLoadError(String(error)));
	}, []);

	useEffect(() => {
		reload();
	}, [reload]);
	useEffect(
		() =>
			followEvents((event) => {
				setChat((state) => applyEvent(state, event, Date.now()));
				// GLaDOS가 볼트를 바꿨을 수 있으니 답이 끝나면 오늘 화면을 다시 읽는다
				if (event.type === "idle") reload();
				if (event.type === "ask") setChatOpen(true);
			}, setConnected),
		[reload],
	);

	const send = (text: string) => {
		setChatOpen(true);
		sendChat(text).catch((error: unknown) =>
			setChat((state) => applyEvent(state, { type: "error", message: String(error) }, Date.now())),
		);
	};
	const answer = (ask: PendingAsk, choice: string) => {
		setChat((state) => removeAsk(state, ask.id));
		void sendAnswer(ask.id, choice);
	};

	return h(
		"div",
		{ className: "shell" },
		h(Sidebar, { today }),
		h(
			"main",
			{ className: "column" },
			loadError === undefined
				? null
				: h("p", { className: "notice error" }, `오늘 화면을 읽지 못했습니다: ${loadError}`),
			today === undefined ? h("p", { className: "faint" }, "읽는 중") : h(TodayView, { data: today }),
		),
		h(
			"div",
			{ className: "dock" },
			chatOpen ? h(ChatPanel, { chat, onClose: () => setChatOpen(false), onAnswer: answer }) : null,
			h(InputBar, { chat, connected, onSend: send }),
		),
	);
}

function Sidebar(props: { today: TodayResponse | undefined }): ReactNode {
	const projects = props.today?.vault === "ok" ? props.today.today.projects : [];
	return h(
		"nav",
		{ className: "sidebar" },
		h("div", { className: "brand" }, h("span", { className: "dot" }), "GLaDOS"),
		h("a", { className: "menu active" }, "오늘"),
		h("a", { className: "menu disabled", title: "다음에 만듭니다" }, "검색"),
		h("div", { className: "menu-label" }, "프로젝트"),
		...projects.map((project) =>
			h(
				"a",
				{ key: project.name, className: "menu project disabled", title: "프로젝트 화면은 다음에 만듭니다" },
				project.title,
			),
		),
		projects.length === 0 ? h("p", { className: "faint small" }, "프로젝트 없음") : null,
		h("div", { className: "spacer" }),
		h("a", { className: "menu disabled", title: "다음에 만듭니다" }, "설정"),
	);
}

function TodayView(props: { data: TodayResponse }): ReactNode {
	if (props.data.vault === "missing")
		return h(
			"section",
			{ className: "card" },
			h("h2", null, "볼트 위치를 모릅니다"),
			h("p", null, "환경 변수 GLADOS_VAULT에 Obsidian 볼트 폴더를 넣고 GLaDOS 웹을 다시 켜 주세요."),
		);
	const { today } = props.data;
	const overdue = today.tasks.filter((task) => task.overdue).length;
	return h(
		"div",
		null,
		h("h1", null, dateTitle(today.date)),
		h(
			"p",
			{ className: "summary" },
			`할 일 ${today.tasks.length}개 · 마감 지남 ${overdue}개 · 앞으로 2주 일정 ${today.events.length}개`,
		),
		h(TaskSection, { tasks: today.tasks }),
		h(EventSection, { events: today.events, today: today.date, projects: today.projects }),
		today.warnings.length === 0
			? null
			: h(
					"section",
					{ className: "section" },
					h("h2", null, "볼트에서 고칠 것"),
					...today.warnings.map((warning) => h("p", { key: warning, className: "faint small" }, warning)),
				),
	);
}

// 오늘 화면에 처음 보일 할 일 수 (나머지는 "모두 보기")
const FIRST_TASKS = 10;

function TaskSection(props: { tasks: TodayTask[] }): ReactNode {
	const [all, setAll] = useState(false);
	const shown = all ? props.tasks : props.tasks.slice(0, FIRST_TASKS);
	return h(
		"section",
		{ className: "section" },
		h("h2", null, "할 일"),
		props.tasks.length === 0 ? h("p", { className: "faint" }, "끝나지 않은 할 일이 없습니다.") : null,
		...shown.map((task, index) => h(TaskRow, { key: `${task.project}-${index}`, task })),
		props.tasks.length > FIRST_TASKS && !all
			? h(
					"button",
					{ type: "button", className: "link", onClick: () => setAll(true) },
					`모두 보기 (${props.tasks.length})`,
				)
			: null,
	);
}

const STATUS_ICON: Record<TodayTask["status"], string> = {
	todo: "○",
	doing: "◐",
	review: "◌",
	done: "✓",
	cancelled: "✕",
	other: "·",
};

function TaskRow(props: { task: TodayTask }): ReactNode {
	const { task } = props;
	const urgent = task.priority === "high" || task.priority === "highest";
	return h(
		"div",
		{ className: "row" },
		h("span", { className: `status ${task.status}` }, STATUS_ICON[task.status]),
		h("span", { className: "title" }, task.title),
		urgent ? h("span", { className: "pill" }, "급함") : null,
		...task.tags.map((tag) => h("span", { key: tag, className: "tag" }, `#${tag}`)),
		h("span", { className: "grow" }),
		h("span", { className: "faint small" }, task.projectTitle),
		task.due === undefined ? null : h("span", { className: task.overdue ? "due overdue" : "due" }, dueLabel(task)),
	);
}

function EventSection(props: {
	events: TodayEvent[];
	today: string;
	projects: { name: string; title: string }[];
}): ReactNode {
	const titleOf = (name: string | undefined) =>
		name === undefined ? "볼트" : (props.projects.find((project) => project.name === name)?.title ?? name);
	return h(
		"section",
		{ className: "section" },
		h("h2", null, "일정"),
		props.events.length === 0 ? h("p", { className: "faint" }, "앞으로 2주 동안 일정이 없습니다.") : null,
		...props.events.map((event, index) =>
			h(
				"div",
				{ key: `${event.date}-${index}`, className: "row" },
				h("span", { className: "date mono" }, event.date === props.today ? "오늘" : event.date.slice(5)),
				h("span", { className: "time mono faint" }, event.time ?? ""),
				h("span", { className: "title" }, event.title),
				event.end === undefined ? null : h("span", { className: "faint small" }, `~ ${event.end.slice(5)}`),
				h("span", { className: "grow" }),
				h("span", { className: "faint small" }, titleOf(event.project)),
			),
		),
	);
}

function ChatPanel(props: {
	chat: ChatState;
	onClose: () => void;
	onAnswer: (ask: PendingAsk, choice: string) => void;
}): ReactNode {
	const bottom = useRef<HTMLDivElement>(null);
	// 중괄호로 감싸 아무것도 돌려주지 않는다. useEffect는 돌려준 값을 정리 함수로 부르는데,
	// 최근 Chrome·Edge의 scrollIntoView는 Promise를 돌려줘서 패널이 다시 그려질 때 멈췄다 (12-01 "destroy_ is not a function")
	useEffect(() => {
		bottom.current?.scrollIntoView({ block: "end" });
	}, [props.chat]);
	return h(
		"section",
		{ className: "chat" },
		h(
			"header",
			{ className: "chat-head" },
			h("span", null, "GLaDOS와 대화 · 오늘"),
			h("button", { type: "button", className: "link", onClick: props.onClose }, "접기"),
		),
		h(
			"div",
			{ className: "chat-body" },
			...props.chat.entries.map((entry, index) => h(EntryView, { key: index, entry })),
			...props.chat.asks.map((ask) => h(AskCard, { key: ask.id, ask, onAnswer: props.onAnswer })),
			props.chat.busy ? h("p", { className: "faint small" }, "GLaDOS가 일하는 중") : null,
			h("div", { ref: bottom }),
		),
	);
}

function EntryView(props: { entry: ChatEntry }): ReactNode {
	const { entry } = props;
	switch (entry.kind) {
		case "researcher":
			return h(
				"div",
				{ className: "msg" },
				h("div", { className: "who faint" }, "연구원님"),
				h("div", { className: "text" }, entry.text),
			);
		case "glados":
			return h(
				"div",
				{ className: "msg" },
				h("div", { className: "who" }, h("span", { className: "dot" }), "GLaDOS"),
				h("div", { className: "md" }, ...renderMarkdown(entry.text)),
			);
		case "tool":
			return h(
				"div",
				{ className: `tool ${entry.result}` },
				h("span", { className: "mono" }, `${entry.name} · ${entry.summary}`),
				entry.result === "error" ? h("div", { className: "mono small" }, entry.resultSummary) : null,
			);
		case "notice":
			return h("p", { className: `notice ${entry.level}` }, entry.text);
	}
}

// 카드가 뜬 직후 잘못 누르지 않게 누름을 받지 않는 시간 (docs/design.md 7장)
const ASK_GUARD_MS = 800;

/** 허락 카드 (코발트 테두리). 확장이 준 첫 선택지가 처음 자리다 ("실행하지 않음"). */
function AskCard(props: { ask: PendingAsk; onAnswer: (ask: PendingAsk, choice: string) => void }): ReactNode {
	const { ask } = props;
	const [first, ...rest] = ask.options;
	const choose = (choice: string) => {
		if (Date.now() - ask.shownAt < ASK_GUARD_MS) return;
		props.onAnswer(ask, choice);
	};
	return h(
		"div",
		{ className: "ask" },
		h("div", { className: "text" }, ask.title),
		h(
			"div",
			{ className: "buttons" },
			first === undefined
				? null
				: h(
						"button",
						{ type: "button", className: "secondary", autoFocus: true, onClick: () => choose(first) },
						first,
					),
			...rest.map((option) =>
				h("button", { key: option, type: "button", className: "decide", onClick: () => choose(option) }, option),
			),
		),
	);
}

function InputBar(props: { chat: ChatState; connected: boolean; onSend: (text: string) => void }): ReactNode {
	const [text, setText] = useState("");
	const ready = props.chat.engine.state === "ready";
	// 답이 흘러오는 줄이 끊기면 보낸 말의 답이 화면에 오지 않는다. 말은 보낼 수 있게 두고 끊김을 알린다
	const status = !props.connected ? "응답 연결 끊김 · 다시 붙는 중" : ready ? "" : engineLabel(props.chat);
	const submit = () => {
		const trimmed = text.trim();
		if (trimmed === "" || !ready) return;
		props.onSend(trimmed);
		setText("");
	};
	return h(
		"form",
		{
			className: "input",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				submit();
			},
		},
		h(
			"label",
			{ className: "faint small", htmlFor: "say" },
			`GLaDOS에게 말하기 · 오늘${status === "" ? "" : ` (${status})`}`,
		),
		h("textarea", {
			id: "say",
			rows: 2,
			value: text,
			disabled: !ready,
			onChange: (event: { target: { value: string } }) => setText(event.target.value),
			onKeyDown: (event: {
				key: string;
				shiftKey: boolean;
				nativeEvent: { isComposing: boolean };
				preventDefault: () => void;
			}) => {
				// 한글 조합 중의 Enter는 보내지 않는다
				if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
					event.preventDefault();
					submit();
				}
			},
		}),
	);
}

function engineLabel(chat: ChatState): string {
	switch (chat.engine.state) {
		case "starting":
			return "엔진을 켜는 중";
		case "off":
			return "엔진 꺼짐";
		case "failed":
			return `엔진을 켜지 못함: ${chat.engine.message ?? ""}`;
		case "ready":
			return "";
	}
}

const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];

/** "12월 1일 화요일". */
function dateTitle(date: string): string {
	const [year, month, day] = date.split("-").map(Number);
	const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
	return `${month}월 ${day}일 ${WEEKDAY[weekday]}요일`;
}

function dueLabel(task: TodayTask): string {
	return task.overdue ? `${task.due?.slice(5)} 지남` : (task.due?.slice(5) ?? "");
}
