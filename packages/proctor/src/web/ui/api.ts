/// <reference lib="dom" />
// 화면이 서버와 주고받는 것: 오늘·프로젝트 데이터, 할 일·연구노트 쓰기, 대화 보내기, 허락 답, 엔진 사건 줄(SSE).
// 서버는 ../server.ts, ../project-routes.ts.

import { say, t } from "../../language.ts";
import type { SearchResult } from "../../search/search.ts";
import type { VaultDocument } from "../../search/vault-files.ts";
import type { Settings } from "../../settings-file.ts";
import type { Activity } from "../../vault/activity.ts";
import type { Note } from "../../vault/notes.ts";
import type { ProjectView } from "../../vault/project-view.ts";
import type { SeenTask, TaskChange } from "../../vault/task-edit.ts";
import type { TaskPriority, TaskStatus } from "../../vault/tasks.ts";
import type { TodayData } from "../../vault/today.ts";
import type { TurnView } from "../../work/agent-turn.ts";
import type { AgentChoices, AgentList, AgentPlace, AgentStatus } from "../../work/agents.ts";
import type { CollectResult } from "../../work/collect.ts";
import type { RunningRun } from "../../work/running.ts";
import type { CodeEvent } from "../code-watch.ts";
import type { EngineEvent } from "../engine.ts";
import type { FindingsView } from "../findings-routes.ts";
import type { GitHubView } from "../github-routes.ts";
import type { ScreenSettingsEvent } from "../server.ts";
import type { SettingsView } from "../settings.ts";
import type { VenueCheck } from "../venue-checks.ts";
import type { VenuesView } from "../venue-routes.ts";

/** 엔진 상태. */
export interface EngineStatus {
	state: "ready" | "starting" | "off" | "failed";
	message?: string;
}

/** GET /api/today 응답. */
export type TodayResponse =
	| { vault: "missing" }
	| { vault: "ok"; today: TodayData; running: { runs: RunningRun[]; limits: string[] }; engine: EngineStatus };

/** SSE로 오는 사건: 엔진 사건 + 엔진 상태(붙을 때, 켜졌을 때) + 볼트가 바뀜 + Proctor 코드가 바뀜. */
export type StreamEvent =
	| EngineEvent
	| ({ type: "engine" } & EngineStatus)
	| { type: "vault" }
	| CodeEvent
	| ScreenSettingsEvent;

/** 오늘 데이터를 받는다. */
export async function fetchToday(): Promise<TodayResponse> {
	const response = await fetch("/api/today");
	if (!response.ok) throw new Error(`today: ${response.status}`);
	return (await response.json()) as TodayResponse;
}

/** 잔디: 지난 1년의 날짜별 활동. */
export async function fetchActivity(): Promise<Activity> {
	const response = await fetch("/api/activity");
	if (!response.ok) throw new Error(`activity: ${response.status}`);
	return (await response.json()) as Activity;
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

const CREATE_ERRORS: Record<string, string> = {
	"already exists": "같은 이름의 프로젝트가 이미 있습니다.",
	"bad project name":
		'쓸 수 없는 이름입니다. \\ / : * ? " < > | # ^ [ ] 를 빼고, 점이나 밑줄로 시작하지 않게 적어 주세요.',
	"bad folder": "폴더 경로가 아닙니다. ~/폴더, D:/폴더, 서버별칭:~/폴더 모양으로 적어 주세요",
	"bad repository": "GitHub 저장소는 계정/저장소 모양으로 적어 주세요.",
};

/** 새 프로젝트를 만들고 이름을 돌려준다. 만들지 못하면 화면에 보일 글로 던진다. */
export async function createProject(project: { name: string; code: string[]; github: string }): Promise<string> {
	const response = await fetch("/api/projects", jsonRequest("POST", project));
	const body = (await response.json()) as { name?: string; error?: string; detail?: string };
	if (response.ok && body.name !== undefined) return body.name;
	const message = say(CREATE_ERRORS[body.error ?? ""] ?? body.error ?? "") || `${response.status}`;
	throw new Error(body.detail === undefined ? message : `${message}: ${body.detail}`);
}

/** 할 일을 붙인다. */
export function addTask(
	name: string,
	task: { title: string; due: string | undefined; priority: TaskPriority | undefined },
): Promise<SaveResult> {
	return write("POST", `${projectUrl(name)}/tasks`, task);
}

/** 할 일을 고친다. seen은 고치기 시작할 때 본 할 일 (그사이 바뀌었으면 changed). */
export async function editTask(name: string, seen: SeenTask, change: TaskChange): Promise<SaveResult> {
	try {
		return await write("PUT", `${projectUrl(name)}/tasks`, { seen: seenPart(seen), ...change });
	} catch (error) {
		if (error instanceof Error && error.message === "bad task")
			throw new Error(t`제목을 적고, 제목에는 📅 같은 표시를 넣지 말아 주세요. 마감은 마감 칸에 적습니다.`);
		throw error;
	}
}

/** 할 일을 설명까지 지운다. */
export function deleteTask(name: string, seen: SeenTask): Promise<SaveResult> {
	return write("DELETE", `${projectUrl(name)}/tasks`, { seen: seenPart(seen) });
}

function seenPart({ line, raw, description }: SeenTask): SeenTask {
	return { line, raw, description };
}

/** 일정을 calendar.md에 붙인다. weekly면 date의 요일마다. */
export async function addEvent(
	name: string,
	event: { title: string; date: string; end: string | undefined; time: string | undefined; weekly: boolean },
): Promise<SaveResult> {
	try {
		return await write("POST", `${projectUrl(name)}/events`, event);
	} catch (error) {
		if (error instanceof Error && error.message === "bad event")
			throw new Error(t`일정 이름을 적고, 끝나는 날이 날짜보다 앞서지 않게 해 주세요.`);
		throw error;
	}
}

/** 일정 한 줄을 지운다. raw는 화면이 읽은 그 줄 (그사이 바뀌었으면 changed). */
export function deleteEvent(name: string, raw: string): Promise<SaveResult> {
	return write("DELETE", `${projectUrl(name)}/events`, { raw });
}

/** 학회 화면 데이터. */
export async function fetchVenues(): Promise<VenuesView> {
	const response = await fetch("/api/venues");
	if (!response.ok) throw new Error(`venues: ${response.status}`);
	return (await response.json()) as VenuesView;
}

const VENUE_ERRORS: Record<string, string> = {
	"bad venue": '이름에는 \\ / : * ? " < > | # ^ [ ] 를 쓸 수 없고, 주소는 http로 시작해야 합니다.',
	"bad date": "이름을 적고, 끝나는 날이 날짜보다 앞서지 않게 해 주세요.",
};

async function writeVenue(method: string, url: string, body: object): Promise<SaveResult> {
	try {
		return await write(method, url, body);
	} catch (error) {
		throw new Error(error instanceof Error ? say(VENUE_ERRORS[error.message] ?? error.message) : String(error));
	}
}

/** 새 학회 파일. */
export function createVenue(venue: { name: string; kind: "conference" | "journal"; url: string }): Promise<SaveResult> {
	return writeVenue("POST", "/api/venues", venue);
}

/** 목록에 있는 유명한 학회를 날짜까지 넣는다. */
export function createPresetVenue(preset: string): Promise<SaveResult> {
	return writeVenue("POST", "/api/venues", { preset });
}

/** 학회의 날짜나 프로젝트를 더하고 뺀다. part가 없으면 학회 자체 (DELETE = .trash로). */
export function changeVenue(
	method: "POST" | "DELETE",
	venue: string,
	part?: "dates" | "projects",
	body: object = {},
): Promise<SaveResult> {
	return writeVenue(method, `/api/venues/${encodeURIComponent(venue)}${part === undefined ? "" : `/${part}`}`, body);
}

/** 공식 사이트를 지금 읽어 날짜를 맞춘다. */
export async function checkVenue(venue: string): Promise<VenueCheck> {
	const response = await fetch(`/api/venues/${encodeURIComponent(venue)}/check`, { method: "POST" });
	if (!response.ok) throw new Error(`venue check: ${response.status}`);
	return (await response.json()) as VenueCheck;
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
export async function createNote(
	name: string,
	note: { date: string; title: string; body: string; task?: string },
): Promise<string> {
	const response = await fetch(`${projectUrl(name)}/notes`, jsonRequest("POST", note));
	if (!response.ok) throw new Error(`note: ${response.status}`);
	return ((await response.json()) as { file: string }).file;
}

/** 연구노트를 고친다. baseHash는 화면이 읽은 판. */
export function saveNote(name: string, file: string, content: string, baseHash: string): Promise<SaveResult> {
	return write("PUT", `${projectUrl(name)}/notes/${encodeURIComponent(file)}`, { content, baseHash });
}

/** 연구노트를 볼트의 .trash로 옮긴다. baseHash는 화면이 읽은 판. */
export function deleteNote(name: string, file: string, baseHash: string): Promise<SaveResult> {
	return write("DELETE", `${projectUrl(name)}/notes/${encodeURIComponent(file)}`, { baseHash });
}

/** 볼트에서 찾는다. project가 없으면 볼트 전체. */
export async function fetchSearch(query: string, project: string | undefined): Promise<SearchResult> {
	const params = new URLSearchParams({ q: query });
	if (project !== undefined) params.set("project", project);
	const response = await fetch(`/api/search?${params}`);
	if (!response.ok) throw new Error(`search: ${response.status}`);
	return (await response.json()) as SearchResult;
}

/** 볼트의 마크다운 하나 (읽기만). 없으면 undefined. */
export async function fetchDocument(path: string): Promise<VaultDocument | undefined> {
	const response = await fetch(`/api/document?${new URLSearchParams({ path })}`);
	if (response.status === 404) return undefined;
	if (!response.ok) throw new Error(`document: ${response.status}`);
	return (await response.json()) as VaultDocument;
}

/** 설정 화면 데이터. */
export async function fetchSettings(): Promise<SettingsView> {
	const response = await fetch("/api/settings");
	if (!response.ok) throw new Error(`settings: ${response.status}`);
	return (await response.json()) as SettingsView;
}

const SETTING_NAME: Record<string, string> = {
	screensaverMinutes: "화면 보호기 시간은 0부터 1440까지의 분으로 적어 주세요",
	model: "모델",
	vault: "볼트 폴더를 찾지 못했습니다",
	otherHomes: "홈 폴더",
	sharedServers: "서버 이름",
	agentServers: "서버 이름",
	webHosts: "주소",
};

/** 설정을 저장한다. 서버가 바로 적용한다. */
export async function saveSettings(settings: Settings): Promise<void> {
	const response = await fetch("/api/settings", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(settings),
	});
	if (response.ok) return;
	const { error, field, value } = (await response.json()) as { error?: string; field?: string; value?: string };
	throw new Error(field === undefined ? t`저장하지 못했습니다: ${error}` : `${say(SETTING_NAME[field])}: ${value}`);
}

/** 이미지를 프로젝트의 attachments/에 저장하고 파일 이름을 돌려준다. */
export async function uploadImage(name: string, image: Blob): Promise<string> {
	const response = await fetch(`${projectUrl(name)}/attachments`, {
		method: "POST",
		headers: { "content-type": image.type },
		body: image,
	});
	const body = (await response.json()) as { file?: string; error?: string };
	if (!response.ok || body.file === undefined) throw new Error(body.error ?? `image: ${response.status}`);
	return body.file;
}

/** 붙인 이미지의 주소. */
export function imageUrl(name: string, file: string): string {
	return `${projectUrl(name)}/attachments/${encodeURIComponent(file)}`;
}

function projectUrl(name: string): string {
	return `/api/projects/${encodeURIComponent(name)}`;
}

/** 기다리게 둔 새 코드를 적용한다 (서버가 다시 켜진다). */
export async function applyCode(): Promise<void> {
	await fetch("/api/code/apply", jsonRequest("POST", {}));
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

/** 켜 둔 AI 에이전트들 (모든 프로젝트). */
export async function fetchAgents(): Promise<AgentList> {
	const response = await fetch("/api/agents");
	if (!response.ok) throw new Error(`agents: ${response.status}`);
	return (await response.json()) as AgentList;
}

/** 웹에서 에이전트에게 보낸 말들. */
export async function fetchTurns(): Promise<TurnView[]> {
	const response = await fetch("/api/agents/turns");
	if (!response.ok) throw new Error(`turns: ${response.status}`);
	return (await response.json()) as TurnView[];
}

const SEND_ERRORS: Record<string, string> = {
	"already running": "이 세션은 앞에 보낸 일을 하는 중입니다. 끝난 뒤에 보내거나 [멈추기]를 눌러 주세요.",
	"no such agent": "이 세션을 찾지 못했습니다.",
	"bad folder":
		"쓸 수 없는 폴더입니다. 그 컴퓨터의 온전한 경로나 ~/폴더로 적어 주세요. 공유 서버에서는 홈 폴더 안만 됩니다.",
};

async function postAgent(path: string, body: object): Promise<void> {
	const response = await fetch(`/api/agents/${path}`, jsonRequest("POST", body));
	if (response.ok) return;
	const { error } = (await response.json()) as { error?: string };
	throw new Error(say(SEND_ERRORS[error ?? ""] ?? error ?? "") || t`이미 끝난 일입니다.`);
}

/** 말을 보낼 세션: 있는 것이면 id, 새로 켤 것이면 곳·프로그램·폴더. */
export type SendTo = { id: string } | { place: string; tool: AgentStatus["tool"]; cwd: string };

/** 에이전트 세션에 말을 보낸다. 답은 fetchTurns로 본다. */
export function sendToAgent(to: SendTo, text: string): Promise<void> {
	return postAgent("send", { ...to, text });
}

/** 말을 보낼 수 있는 곳들. */
export async function fetchAgentPlaces(): Promise<AgentPlace[]> {
	const response = await fetch("/api/agents/places");
	if (!response.ok) throw new Error(`places: ${response.status}`);
	return (await response.json()) as AgentPlace[];
}

/** 그곳의 그 프로그램에서 고를 세션들과 폴더들. */
export async function fetchAgentChoices(place: string, tool: AgentStatus["tool"]): Promise<AgentChoices> {
	const response = await fetch(`/api/agents/choices?${new URLSearchParams({ place, tool })}`);
	if (!response.ok) throw new Error(`choices: ${response.status}`);
	return (await response.json()) as AgentChoices;
}

/** 에이전트의 허락 카드에 답한다. */
export function answerAgent(id: string, choice: string): Promise<void> {
	return postAgent("answer", { id, choice });
}

/** 보낸 일을 멈춘다. */
export function stopAgent(id: string): Promise<void> {
	return postAgent("stop", { id });
}

/** GitHub 칸. refresh면 GitHub에서 새로 읽는다. */
export async function fetchGitHub(name: string, refresh: boolean): Promise<GitHubView> {
	const response = await fetch(`/api/github/${encodeURIComponent(name)}`, { method: refresh ? "POST" : "GET" });
	if (!response.ok) throw new Error(`github: ${response.status}`);
	return (await response.json()) as GitHubView;
}

/** 진행 사항과 에이전트 결과 정리의 상태. start면 정리를 시작하고 받는다. */
export async function fetchFindings(name: string, start = false): Promise<FindingsView> {
	const response = await fetch(`/api/findings/${encodeURIComponent(name)}`, { method: start ? "POST" : "GET" });
	if (response.status === 503) throw new Error(t`모델이 켜져 있지 않습니다`);
	if (!response.ok) throw new Error(`findings: ${response.status}`);
	return (await response.json()) as FindingsView;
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
