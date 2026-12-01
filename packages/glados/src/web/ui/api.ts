/// <reference lib="dom" />
// 화면이 서버와 주고받는 것: 오늘 데이터, 대화 보내기, 허락 답, 엔진 사건 줄(SSE). 서버는 ../server.ts.

import type { TodayData } from "../../vault/today.ts";
import type { EngineEvent } from "../engine.ts";

/** 엔진 상태. */
export interface EngineStatus {
	state: "ready" | "starting" | "off" | "failed";
	message?: string;
}

/** GET /api/today 응답. */
export type TodayResponse = { vault: "missing" } | { vault: "ok"; today: TodayData; engine: EngineStatus };

/** SSE로 오는 사건: 엔진 사건 + 붙을 때 한 번 오는 엔진 상태. */
export type StreamEvent = EngineEvent | ({ type: "engine" } & EngineStatus);

/** 오늘 데이터를 받는다. */
export async function fetchToday(): Promise<TodayResponse> {
	const response = await fetch("/api/today");
	if (!response.ok) throw new Error(`today: ${response.status}`);
	return (await response.json()) as TodayResponse;
}

/** 입력창의 말을 보낸다. */
export async function sendChat(text: string): Promise<void> {
	const response = await fetch("/api/chat", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ text }),
	});
	if (!response.ok)
		throw new Error(((await response.json()) as { error?: string }).error ?? `chat: ${response.status}`);
}

/** 허락 카드의 답을 보낸다. */
export async function sendAnswer(id: string, choice: string): Promise<void> {
	await fetch("/api/answer", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ id, choice }),
	});
}

/** 사건 줄에 붙는다. 끊기면 브라우저가 다시 붙고, 붙음·끊김을 onConnection으로 알린다. 떼는 함수를 돌려준다. */
export function followEvents(
	onEvent: (event: StreamEvent) => void,
	onConnection: (connected: boolean) => void,
): () => void {
	const source = new EventSource("/api/events");
	source.onopen = () => onConnection(true);
	source.onerror = () => onConnection(false);
	source.onmessage = (message) => onEvent(JSON.parse(message.data as string) as StreamEvent);
	return () => source.close();
}
