/// <reference lib="dom" />
// 화면이 서버와 주고받는 것: 오늘·프로젝트 데이터, 할 일·연구노트 쓰기, 대화 보내기, 허락 답, 엔진 사건 줄(SSE).
// 서버는 ../server.ts, ../project-routes.ts.

import type { Note } from "../../vault/notes.ts";
import type { ProjectView } from "../../vault/project-view.ts";
import type { TaskPriority, TaskStatus } from "../../vault/tasks.ts";
import type { TodayData } from "../../vault/today.ts";
import type { CollectResult } from "../../work/collect.ts";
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

/** 입력창의 말을 보낸다. screen은 연구원님이 보고 있는 화면 (모델에게 맥락으로 간다). */
export async function sendChat(text: string, screen: string): Promise<void> {
	const response = await fetch("/api/chat", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ text, screen }),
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

/** 볼트 쓰기 결과. changed = 화면이 읽은 뒤 Obsidian 등에서 바뀌어 쓰지 않음 (서버 409). */
export type SaveResult = { kind: "ok"; hash: string | undefined } | { kind: "changed" };

/** 프로젝트 화면 데이터. 없는 프로젝트면 undefined. */
export async function fetchProject(name: string): Promise<ProjectView | undefined> {
	const response = await fetch(projectUrl(name));
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`project: ${response.status}`);
	return (await response.json()) as ProjectView;
}

/** 할 일을 붙인다. */
export function addTask(
	name: string,
	task: { title: string; due: string | undefined; priority: TaskPriority | undefined },
): Promise<SaveResult> {
	return write("POST", `${projectUrl(name)}/tasks`, task);
}

/** 할 일 한 줄의 상태를 바꾼다. line·raw는 화면이 읽은 그 줄 (그사이 바뀌었으면 changed). */
export function setTaskStatus(
	name: string,
	change: { line: number; raw: string; status: Exclude<TaskStatus, "other"> },
): Promise<SaveResult> {
	return write("POST", `${projectUrl(name)}/tasks/status`, change);
}

/** 연구노트 하나. */
export async function fetchNote(name: string, file: string): Promise<Note | undefined> {
	const response = await fetch(`${projectUrl(name)}/notes/${encodeURIComponent(file)}`);
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`note: ${response.status}`);
	return (await response.json()) as Note;
}

/** 새 연구노트. 만든 파일 이름을 돌려준다. */
export async function createNote(name: string, note: { date: string; title: string; body: string }): Promise<string> {
	const response = await fetch(`${projectUrl(name)}/notes`, jsonRequest("POST", note));
	if (!response.ok) throw new Error(`note: ${response.status}`);
	return ((await response.json()) as { file: string }).file;
}

/** 연구노트를 고친다. baseHash는 화면이 읽은 판. */
export function saveNote(name: string, file: string, content: string, baseHash: string): Promise<SaveResult> {
	return write("PUT", `${projectUrl(name)}/notes/${encodeURIComponent(file)}`, { content, baseHash });
}

function projectUrl(name: string): string {
	return `/api/projects/${encodeURIComponent(name)}`;
}

function jsonRequest(method: string, body: unknown): RequestInit {
	return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

async function write(method: string, url: string, body: unknown): Promise<SaveResult> {
	const response = await fetch(url, jsonRequest(method, body));
	if (response.status === 409) return { kind: "changed" };
	if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? `${response.status}`);
	return { kind: "ok", hash: ((await response.json()) as { hash?: string }).hash };
}

/** 그날(기본 오늘) 작업을 모아 볼트에 기록하고 결과를 받는다. */
export async function collectWork(date?: string): Promise<CollectResult> {
	const response = await fetch("/api/work/collect", jsonRequest("POST", { date }));
	if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? `${response.status}`);
	return (await response.json()) as CollectResult;
}

/** 작업 폴더를 프로젝트에 묶는다 (_project.md 앞머리 code:에 한 줄). */
export function addCodeFolder(name: string, folder: string): Promise<SaveResult> {
	return write("POST", `${projectUrl(name)}/code`, { folder });
}
