/// <reference lib="dom" />
// 화면 v4의 뼈대 (docs/design.md 8장): 왼쪽 메뉴 + 가운데 한 열(오늘·프로젝트) + 아래 입력창 하나 + 위로 열리는 대화 패널.
// JSX 없이 React.createElement(h)로 쓴다 (저장소의 루트 검사가 JSX를 받지 않음).

import { createElement as h, type MouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Language, language, setLanguage, t } from "../../language.ts";
import type { CodeEvent } from "../code-watch.ts";
import { type EngineStatus, fetchToday, followEvents, sendAnswer, sendChat, type TodayResponse } from "./api.ts";
import { AskCard } from "./ask-card.ts";
import { applyEvent, type ChatEntry, type ChatState, EMPTY_CHAT, type PendingAsk, removeAsk } from "./chat.ts";
import { CodeUpdate } from "./code-update.ts";
import { DocumentScreen } from "./document-screen.ts";
import { renderInline, renderMarkdown } from "./markdown.ts";
import { NewProjectScreen } from "./new-project.ts";
import { ProjectScreen } from "./project.ts";
import {
	noteRoute,
	parseRoute,
	type Route,
	routeHash,
	screenForModel,
	screenLabel,
	useRoute,
	useScrollMemory,
} from "./route.ts";
import { Screensaver } from "./screensaver.ts";
import { SearchScreen } from "./search-screen.ts";
import { SettingsScreen } from "./settings-screen.ts";
import { SidebarToggle, useSidebar } from "./sidebar-toggle.ts";
import { TodayView } from "./today-screen.ts";
import { Unfold } from "./unfold.ts";
import { VenuesScreen } from "./venues.ts";

/** 화면 전체. */
export function App(props: { screensaverMinutes: number }): ReactNode {
	const [saverMinutes, setSaverMinutes] = useState(props.screensaverMinutes);
	const [, setShownLanguage] = useState(language());
	const [saverPreview, setSaverPreview] = useState(0);
	const [today, setToday] = useState<TodayResponse | undefined>(undefined);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [chat, setChat] = useState<ChatState>(EMPTY_CHAT);
	const [chatOpen, setChatOpen] = useState(false);
	const [connected, setConnected] = useState(true);
	// Proctor 답이 끝나거나 볼트가 바뀔 때마다 늘려 프로젝트 화면도 볼트를 다시 읽게 한다
	const [refreshKey, setRefreshKey] = useState(0);
	const [code, setCode] = useState<CodeEvent | undefined>(undefined);
	// 이 화면에서 물은 답이 오는 중인가 (다른 기기에서 물은 답으로 이 화면이 넘어가지 않게)
	const askedHere = useRef(false);
	const route = useRoute();
	const sidebar = useSidebar();
	useScrollMemory(route);
	const projects = today?.vault === "ok" ? today.today.projects : [];
	const screen = screenLabel(
		route,
		projects.find((project) => route.kind === "project" && project.name === route.name)?.title,
	);

	const reload = useCallback(() => {
		fetchToday()
			.then((data) => {
				setToday(data);
				setLoadError(undefined);
			})
			.catch((error: unknown) => setLoadError(String(error)));
	}, []);

	// 돌고 있는 실험은 볼트 밖의 기록이라 바뀐 것을 알려 주지 않는다. 1분마다 다시 읽는다
	useEffect(() => {
		reload();
		const timer = setInterval(reload, 60_000);
		return () => clearInterval(timer);
	}, [reload]);
	useEffect(
		() =>
			followEvents((event) => {
				setChat((state) => applyEvent(state, event, Date.now()));
				// 볼트가 바뀌었거나, Proctor가 바꿨을 수 있으면(답이 끝남) 다시 읽는다
				if (event.type === "idle" || event.type === "vault") {
					reload();
					setRefreshKey((key) => key + 1);
				}
				if (event.type === "idle") askedHere.current = false;
				if (event.type === "show" && askedHere.current) {
					window.location.hash = routeHash(noteRoute(event.path, event.heading));
					// 띄운 글을 가리지 않게. 답은 [대화 펴기]로 본다
					setChatOpen(false);
				}
				if (event.type === "ask") setChatOpen(true);
				if (event.type === "code") setCode(event);
				if (event.type === "screen-settings") {
					setSaverMinutes(event.screensaverMinutes);
					// 언어는 그릴 때마다 읽으므로, 상태를 바꿔 다시 그리기만 하면 된다
					applyLanguage(event.language);
					setShownLanguage(event.language);
				}
			}, setConnected),
		[reload],
	);

	const send = (text: string) => {
		setChatOpen(true);
		askedHere.current = true;
		sendChat(text, screenForModel(route)).catch((error: unknown) =>
			setChat((state) => applyEvent(state, { type: "error", message: String(error) }, Date.now())),
		);
	};
	const answer = (ask: PendingAsk, choice: string) => {
		setChat((state) => removeAsk(state, ask.id));
		void sendAnswer(ask.id, choice);
	};

	return h(
		"div",
		{ className: sidebar.open ? "shell" : "shell menu-closed" },
		h(CodeUpdate, { code, hasChat: chat.entries.length > 0 }),
		h(SidebarToggle, { open: sidebar.open, onToggle: sidebar.toggle }),
		h(Sidebar, { projects, route }),
		h(
			"main",
			{ className: "column" },
			loadError === undefined
				? null
				: h("p", { className: "notice error" }, t`오늘 화면을 읽지 못했습니다: ${loadError}`),
			h(Screen, {
				route,
				today,
				refreshKey,
				engine: chat.engine,
				onVaultChanged: reload,
				onAsk: chat.engine.state === "ready" ? send : undefined,
				onShowSaver: () => setSaverPreview((count) => count + 1),
			}),
		),
		h(
			Unfold,
			{ className: "dock", state: chatOpen },
			chatOpen ? h(ChatPanel, { chat, screen, onClose: () => setChatOpen(false), onAnswer: answer }) : null,
			// 검색 화면에서는 검색 상자가 입력창이다 (docs/design.md 8-1)
			route.kind === "search"
				? null
				: h(InputBar, {
						chat,
						connected,
						screen,
						newNoteHref:
							route.kind === "project" && route.tab === "overview"
								? routeHash({ kind: "project", name: route.name, tab: "notes", newNote: true })
								: undefined,
						onSend: send,
						onOpen: chatOpen ? undefined : () => setChatOpen(true),
					}),
		),
		h(Screensaver, {
			minutes: saverMinutes,
			working: chat.busy,
			asking: chat.asks.length > 0,
			preview: saverPreview,
		}),
	);
}

/** 주소에 맞는 화면. onAsk는 엔진이 켜져 있을 때만 있다. */
function Screen(props: {
	route: Route;
	today: TodayResponse | undefined;
	refreshKey: number;
	engine: EngineStatus;
	onVaultChanged: () => void;
	onAsk: ((text: string) => void) | undefined;
	onShowSaver: () => void;
}): ReactNode {
	const { route, today, refreshKey } = props;
	switch (route.kind) {
		case "project":
			return h(ProjectScreen, {
				key: route.name,
				name: route.name,
				tab: route.tab,
				note: route.note,
				newNote: route.newNote === true,
				refreshKey,
				running: today?.vault === "ok" ? today.running.runs.filter((run) => run.project === route.name) : [],
			});
		case "search":
			return h(SearchScreen, {
				query: route.query,
				project: route.project,
				projects: today?.vault === "ok" ? today.today.projects : [],
				onAsk: props.onAsk,
			});
		case "document":
			return h(DocumentScreen, { path: route.path, heading: route.heading, refreshKey });
		case "settings":
			return h(SettingsScreen, { engine: props.engine, onShowSaver: props.onShowSaver });
		case "venues":
			return h(VenuesScreen, { refreshKey });
		case "new-project":
			return h(NewProjectScreen, { onCreated: props.onVaultChanged });
		case "today":
			return today === undefined
				? h("p", { className: "faint" }, t`읽는 중`)
				: h(TodayView, { data: today, onLinked: props.onVaultChanged });
	}
}

/** 지금 보고 있는 화면의 메뉴를 다시 누르면 맨 위로. 주소가 그대로라 브라우저는 아무것도 하지 않는다. */
function scrollUpIfHere(event: MouseEvent): void {
	// 새 탭으로 여는 누름은 이 화면을 옮기지 않는다
	if (event.ctrlKey || event.metaKey || event.shiftKey) return;
	const link = (event.target as Element).closest("a");
	// 처음 열면 주소에 #/가 없어, 풀었다가 다시 만들어 견준다
	if (link === null || link.getAttribute("href") !== routeHash(parseRoute(window.location.hash))) return;
	const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
}

function Sidebar(props: { projects: { name: string; title: string }[]; route: Route }): ReactNode {
	const { projects, route } = props;
	return h(
		"nav",
		{ id: "sidebar", className: "sidebar", onClick: scrollUpIfHere },
		h("div", { className: "brand" }, h("span", { className: "dot" }), "Proctor"),
		h(
			"a",
			{ className: route.kind === "today" ? "menu active" : "menu", href: routeHash({ kind: "today" }) },
			t`오늘`,
		),
		h(
			"a",
			{
				className: route.kind === "search" ? "menu active" : "menu",
				href: routeHash({ kind: "search", query: "", project: undefined }),
			},
			t`검색`,
		),
		h(
			"a",
			{ className: route.kind === "venues" ? "menu active" : "menu", href: routeHash({ kind: "venues" }) },
			t`학회`,
		),
		h("div", { className: "menu-label" }, t`프로젝트`),
		h(
			"div",
			{ className: "projects" },
			...projects.map((project) =>
				h(
					"a",
					{
						key: project.name,
						className:
							route.kind === "project" && route.name === project.name ? "menu project active" : "menu project",
						href: routeHash({ kind: "project", name: project.name, tab: "overview" }),
					},
					...renderInline(project.title),
				),
			),
		),
		h(
			"a",
			{
				className: route.kind === "new-project" ? "menu project add active" : "menu project add",
				href: routeHash({ kind: "new-project" }),
			},
			t`+ 새 프로젝트`,
		),
		h("div", { className: "spacer" }),
		h(
			"a",
			{ className: route.kind === "settings" ? "menu active" : "menu", href: routeHash({ kind: "settings" }) },
			t`설정`,
		),
	);
}

function ChatPanel(props: {
	chat: ChatState;
	screen: string;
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
			h("span", null, ...renderInline(t`Proctor와 대화 · ${props.screen}`)),
			h("button", { type: "button", className: "link", onClick: props.onClose }, t`접기`),
		),
		h(
			"div",
			{ className: "chat-body" },
			props.chat.entries.length + props.chat.asks.length === 0
				? h("p", { className: "faint small" }, t`이 화면을 연 뒤로 나눈 대화가 없습니다.`)
				: null,
			...props.chat.entries.map((entry, index) => h(EntryView, { key: index, entry })),
			...props.chat.asks.map((ask) => h(AskCard, { key: ask.id, ask, onAnswer: props.onAnswer })),
			props.chat.busy ? h("p", { className: "faint small" }, t`Proctor가 일하는 중`) : null,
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
				h("div", { className: "who faint" }, t`연구원님`),
				h("div", { className: "md" }, ...renderMarkdown(entry.text)),
			);
		case "proctor":
			return h(
				"div",
				{ className: "msg" },
				h("div", { className: "who" }, h("span", { className: "dot" }), "Proctor"),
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

function InputBar(props: {
	chat: ChatState;
	connected: boolean;
	screen: string;
	/** 오늘 연구노트 쓰기 (프로젝트 개요에서만) */
	newNoteHref: string | undefined;
	onSend: (text: string) => void;
	/** 대화 패널 펴기. 이미 펴져 있으면 없다 */
	onOpen: (() => void) | undefined;
}): ReactNode {
	const [text, setText] = useState("");
	const ready = props.chat.engine.state === "ready";
	// 답이 흘러오는 줄이 끊기면 보낸 말의 답이 화면에 오지 않는다. 말은 보낼 수 있게 두고 끊김을 알린다
	const status = !props.connected ? t`응답 연결 끊김 · 다시 붙는 중` : ready ? "" : engineLabel(props.chat);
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
			"div",
			{ className: "input-head small" },
			h(
				"label",
				{ className: "faint", htmlFor: "say" },
				...renderInline(t`Proctor에게 말하기 · ${props.screen}${status === "" ? "" : ` (${status})`}`),
			),
			h("span", { className: "grow" }),
			props.onOpen === undefined
				? null
				: h("button", { type: "button", className: "link", onClick: props.onOpen }, openLabel(props.chat)),
			props.newNoteHref === undefined ? null : h(NewNoteButton, { href: props.newNoteHref }),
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

function NewNoteButton(props: { href: string }): ReactNode {
	return h(
		"a",
		{ className: "new-note", href: props.href, "aria-label": t`오늘 연구노트 쓰기`, title: t`오늘 연구노트 쓰기` },
		h("svg", { viewBox: "0 0 24 24", "aria-hidden": true }, h("path", { d: "M12 5.5v13M5.5 12h13" })),
	);
}

/** 접은 동안 놓치지 않게 기다리는 허락과 일하는 중을 함께 적는다. */
function openLabel(chat: ChatState): string {
	if (chat.asks.length > 0) return t`펴기 · 허락 기다리는 중`;
	return chat.busy ? t`펴기 · 일하는 중` : t`펴기`;
}

function engineLabel(chat: ChatState): string {
	switch (chat.engine.state) {
		case "starting":
			return t`엔진을 켜는 중`;
		case "off":
			return t`엔진 꺼짐`;
		case "failed":
			return t`엔진을 켜지 못함: ${chat.engine.message ?? ""}`;
		case "ready":
			return "";
	}
}

/** 화면의 언어를 바꾼다. 화면 읽기 프로그램도 알게 <html lang>도 함께. */
function applyLanguage(next: Language): void {
	setLanguage(next);
	document.documentElement.lang = next;
}
