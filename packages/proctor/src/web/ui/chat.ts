// 대화 패널의 상태: SSE 사건을 순서대로 접어 대화 줄·허락 요청·엔진 상태를 만든다. React와 상관없는 순수 함수.
import type { EngineStatus, StreamEvent } from "./api.ts";

/** 대화 패널의 줄 하나. */
export type ChatEntry =
	| { kind: "researcher"; text: string }
	| { kind: "proctor"; text: string }
	| { kind: "tool"; name: string; summary: string; result: "running" | "ok" | "error"; resultSummary: string }
	| { kind: "notice"; level: "info" | "warning" | "error"; text: string };

/** 기다리는 허락 요청. shownAt은 카드가 뜬 시각 (뜬 직후 누름을 받지 않으려고). */
export interface PendingAsk {
	id: string;
	title: string;
	options: string[];
	shownAt: number;
}

/** 대화 패널 전체 상태. */
export interface ChatState {
	entries: ChatEntry[];
	asks: PendingAsk[];
	busy: boolean;
	engine: EngineStatus;
}

/** 처음 상태. */
export const EMPTY_CHAT: ChatState = { entries: [], asks: [], busy: false, engine: { state: "starting" } };

/** 사건 하나를 상태에 접는다. now는 허락 카드가 뜬 시각으로 쓴다. */
export function applyEvent(state: ChatState, event: StreamEvent, now: number): ChatState {
	switch (event.type) {
		case "engine":
			return { ...state, engine: { state: event.state, message: event.message } };
		case "busy":
			return { ...state, busy: true };
		case "idle":
			return { ...state, busy: false };
		case "user":
			return { ...state, entries: [...state.entries, { kind: "researcher", text: event.text }] };
		case "text":
			return { ...state, entries: appendText(state.entries, event.delta) };
		case "tool":
			return {
				...state,
				entries: [
					...state.entries,
					{ kind: "tool", name: event.name, summary: event.summary, result: "running", resultSummary: "" },
				],
			};
		case "tool_end":
			return { ...state, entries: finishTool(state.entries, event.name, event.isError, event.summary) };
		case "ask":
			if (state.asks.some((ask) => ask.id === event.id)) return state;
			return {
				...state,
				asks: [...state.asks, { id: event.id, title: event.title, options: event.options, shownAt: now }],
			};
		case "notify":
			return { ...state, entries: [...state.entries, { kind: "notice", level: event.level, text: event.message }] };
		case "error":
			return { ...state, entries: [...state.entries, { kind: "notice", level: "error", text: event.message }] };
		default:
			// 대화와 상관없는 것(볼트, 코드, 화면 보호기)과, 이 화면보다 새 서버가 보낸 모르는 사건.
			// 서버가 새 코드로 다시 켜지면 열려 있던 옛 화면이 새로 열리기 전에 받는다 (12-28 "reading 'length'")
			return state;
	}
}

/** 허락 요청 하나를 답한 것으로 지운다. */
export function removeAsk(state: ChatState, id: string): ChatState {
	return { ...state, asks: state.asks.filter((ask) => ask.id !== id) };
}

// 마지막 줄이 Proctor 글이면 이어 붙이고, 아니면(연구원님 말·도구 뒤) 새 줄
function appendText(entries: ChatEntry[], delta: string): ChatEntry[] {
	const last = entries.at(-1);
	if (last?.kind === "proctor") return [...entries.slice(0, -1), { kind: "proctor", text: last.text + delta }];
	return [...entries, { kind: "proctor", text: delta }];
}

// 같은 이름으로 아직 도는 도구 중 가장 최근 것을 끝낸다
function finishTool(entries: ChatEntry[], name: string, isError: boolean, summary: string): ChatEntry[] {
	const index = entries.findLastIndex(
		(entry) => entry.kind === "tool" && entry.name === name && entry.result === "running",
	);
	if (index < 0) return entries;
	const entry = entries[index] as Extract<ChatEntry, { kind: "tool" }>;
	const finished: ChatEntry = { ...entry, result: isError ? "error" : "ok", resultSummary: summary };
	return [...entries.slice(0, index), finished, ...entries.slice(index + 1)];
}
