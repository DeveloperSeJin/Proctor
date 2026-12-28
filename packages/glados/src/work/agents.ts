// 연구원님이 켜 둔 AI 에이전트들의 지금 모습: 무엇을 시켰는지, 도는 중인지, 연구원님 답을 기다리는지, 마지막에 뭐라고 했는지.
// 여기서는 읽기만 한다. 말을 보내는 것은 agent-turns.ts. 모델 없이 코드로만 뽑는다.
// 켜진 목록은 Claude Code가 남기는 ~/.claude/sessions/<pid>.json에서, 한 말은 세션 기록에서 읽는다.
// Codex는 켜진 목록을 남기지 않아, 세션 기록에서 답하는 중인지만 안다. 서버의 것은 마지막으로 가져온 때의 모습이다.
// 같은 폴더의 .key 파일은 세션끼리 쓰는 비밀이라 열지 않는다.

import { open, readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { t } from "../language.ts";
import type { AgentServer } from "../servers/agent-runs.ts";
import { serverHomes, serverState } from "../servers/agent-sessions.ts";
import { listProjects, type Project } from "../vault/project.ts";
import { type CodexSession, readCodexSessions } from "./codex.ts";
import { isInside, localFolder, normalizeFolder } from "./folder.ts";
import { foldersIn, isReachable, type WorkHome } from "./homes.ts";
import { maskSecrets } from "./secrets.ts";
import { humanPrompt, isRecord, jsonLines, parts, saidText, sessionFiles, withoutMark } from "./sessions.ts";

/** asking = 연구원님의 고르기·허락을 기다림, working = 도는 중, idle = 답하고 쉬는 중, closed = 꺼짐. */
export type AgentState = "asking" | "working" | "idle" | "closed";

/** 에이전트(AI 세션) 하나. 글은 모두 비밀을 가린 뒤의 것. */
export interface AgentStatus {
	id: string;
	tool: "Claude Code" | "Codex";
	/** 작업 폴더로 묶인 프로젝트의 이름 */
	project: string | undefined;
	/** 세션 제목. 없으면(휴대폰·웹에서 조종한 세션) 최근에 시킨 일 중 가장 긴 것 */
	title: string;
	/** 도는 곳: 이 컴퓨터면 undefined, WSL이면 배포판 이름 */
	place: string | undefined;
	/** 공유 서버에서 켠 것이면 그 별칭, 마지막으로 가져온 때 (ISO), 거기의 홈 폴더 */
	server: { alias: string; checked: string; homeDir: string } | undefined;
	cwd: string;
	branch: string | undefined;
	state: AgentState;
	/** 마지막 활동 (ISO) */
	at: string;
	/** 연구원님이 최근에 시킨 일, 시간 순. "넣어줘" 하나로는 무슨 일인지 모른다 */
	requests: string[];
	/** 마지막으로 시킨 뒤에 한 마지막 말. asking이면 물어본 것 */
	answer: string | undefined;
	/** 도는 중이면 아직 끝나지 않은 명령(도구). 이것이 끝나야 새로 보낸 말을 읽는다. Codex의 기록에는 끝난 뒤에야 남아 없다 */
	doing?: Doing;
}

/** 끝나지 않은 도구 호출 하나. */
export interface Doing {
	tool: string;
	/** 명령이나 파일, 비밀을 가린 뒤의 것 */
	text: string;
	/** 시작한 때 (ISO) */
	since: string;
}

/** 에이전트들과, 읽지 못한 홈 폴더. */
export interface AgentList {
	agents: AgentStatus[];
	unreachable: string[];
	/** 세션을 가져오는 서버들과 마지막으로 본 때 (ISO). 아직 보지 못했으면 checked가 없다 */
	servers: { alias: string; checked?: string }[];
}

// 꺼진 세션은 이만큼만 보인다 (그 전 것은 작업 기록에 있다)
const CLOSED_HOURS = 24;
const MAX_CHARS = 4000;
// 모델에게는 짧게 (맥락 32k)
const MODEL_CHARS = 700;
const TITLE_CHARS = 60;
const RECENT_REQUESTS = 5;
const ORDER: AgentState[] = ["asking", "working", "idle", "closed"];

/** 켜진 에이전트 모두와 하루 안에 꺼진 것. 연구원님 차례인 것이 먼저, 그 안에서는 최근 활동 순. */
export async function listAgents(options: {
	vaultRoot: string;
	homes: WorkHome[];
	servers: AgentServer[];
	now: Date;
	/** 꺼진 세션을 며칠 전 것까지 볼지. 없으면 하루 */
	closedHours?: number;
	/** 이곳의 이 프로그램 것만 (placeOf의 값) */
	only?: { place: string; tool: AgentStatus["tool"] };
}): Promise<AgentList> {
	const { only, now } = options;
	const since = now.getTime() - (options.closedHours ?? CLOSED_HOURS) * 60 * 60 * 1000;
	const projects = await listProjects(options.vaultRoot);
	const unreachable: string[] = [];
	const fetched = await serverHomes(options.servers);
	const found = await Promise.all(
		[...options.homes, ...fetched]
			.filter((home) => only === undefined || homePlace(home) === only.place)
			.map(async (home) => {
				if (!(await isReachable(home))) {
					unreachable.push(home.root);
					return [];
				}
				const agents = [
					...(only?.tool === "Codex" ? [] : await claudeAgents(home, since)),
					...(only?.tool === "Claude Code" ? [] : await codexAgents(home, since, now)),
				];
				const checked = (await serverState(home))?.checked;
				return agents.map((agent) => ({
					...agent,
					place: home.wslDistro,
					server:
						home.server === undefined || checked === undefined
							? undefined
							: { alias: home.server, checked, homeDir: home.homeDir },
					project: projects.find((project) =>
						foldersIn(project, home).some((folder) => isInside(agent.cwd, folder)),
					)?.name,
				}));
			}),
	);
	const agents = found
		.flat()
		.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || Date.parse(b.at) - Date.parse(a.at));
	const servers = await Promise.all(
		options.servers.map(async ({ alias }) => {
			const home = fetched.find((candidate) => candidate.server === alias);
			return { alias, checked: home === undefined ? undefined : (await serverState(home))?.checked };
		}),
	);
	return { agents, unreachable, servers };
}

/** 말을 보낼 수 있는 곳 하나: 이 컴퓨터, WSL, 서버. */
export interface AgentPlace {
	/** 이 컴퓨터는 "", WSL은 "wsl:<배포판>", 서버는 "server:<별칭>" */
	key: string;
	label: string;
}

/** 고를 수 있는 곳들. */
export function agentPlaces(homes: WorkHome[], servers: AgentServer[]): AgentPlace[] {
	const places = [
		...homes.map((home) => ({
			key: homePlace(home),
			label: home.wslDistro === undefined ? t`이 컴퓨터` : `WSL (${home.wslDistro})`,
		})),
		...servers.map(({ alias }) => ({ key: `server:${alias}`, label: alias })),
	];
	return places.filter(({ key }, index) => places.findIndex((place) => place.key === key) === index);
}

function homePlace({ server, wslDistro }: WorkHome): string {
	return server !== undefined ? `server:${server}` : wslDistro !== undefined ? `wsl:${wslDistro}` : "";
}

/** 새 세션을 켤 폴더 하나. */
export type NewSession = Pick<AgentStatus, "tool" | "place" | "server" | "cwd" | "project">;

/** 한 곳의 한 프로그램에서 고를 것. */
export interface AgentChoices {
	/** 최근 활동 순 */
	sessions: AgentStatus[];
	/** 새 세션을 켤 수 있는 폴더: 프로젝트의 작업 폴더와, 최근에 일한 폴더 */
	folders: NewSession[];
}

// Claude Code가 세션을 지우기까지의 기본 기간, 서버에서 가져오는 기간과 같다
const CHOICE_HOURS = 31 * 24;

interface AgentSources {
	vaultRoot: string;
	homes: WorkHome[];
	servers: AgentServer[];
	now: Date;
}

async function homesAt({ homes, servers }: AgentSources, place: string): Promise<WorkHome[]> {
	return [...homes, ...(await serverHomes(servers))].filter((home) => homePlace(home) === place);
}

/** 그 홈이 있는 컴퓨터의 폴더 path에서 켤 새 세션. 그 컴퓨터의 온전한 경로가 아니거나 서버에서 홈 밖이면 undefined. */
async function newSessionIn(
	home: WorkHome,
	tool: AgentStatus["tool"],
	path: string,
	projects: Project[],
): Promise<NewSession | undefined> {
	const { server: alias, homeDir } = home;
	const cwd = localFolder(path.trim().replace(/^~\\/, "~/"), homeDir);
	// D:/x는 Windows의 폴더, /home/x는 WSL·서버의 폴더다
	const isDrive = (folder: string) => /^[A-Za-z]:/.test(folder);
	if (cwd === undefined || isDrive(cwd) !== isDrive(homeDir)) return undefined;
	// 공유 서버에서는 연구원님의 홈 안에서만 (docs/servers.md 3장). ..로 나가는 것도 막는다
	if (alias !== undefined && (!isInside(cwd, normalizeFolder(homeDir)) || cwd.split("/").includes("..")))
		return undefined;
	const checked = (await serverState(home))?.checked ?? "";
	return {
		tool,
		place: home.wslDistro,
		server: alias === undefined ? undefined : { alias, checked, homeDir },
		cwd,
		project: projects.find((project) => foldersIn(project, home).some((folder) => isInside(cwd, folder)))?.name,
	};
}

/** 고르거나 직접 적은 폴더에서 켤 새 세션. 쓸 수 없는 폴더면 undefined. */
export async function newSessionAt(
	options: AgentSources,
	only: { place: string; tool: AgentStatus["tool"] },
	path: string,
): Promise<NewSession | undefined> {
	const [home] = await homesAt(options, only.place);
	return home === undefined ? undefined : newSessionIn(home, only.tool, path, await listProjects(options.vaultRoot));
}

/** 한 달 안의 세션들과 새 세션을 켤 폴더들. */
export async function agentChoices(
	options: AgentSources,
	only: { place: string; tool: AgentStatus["tool"] },
): Promise<AgentChoices> {
	const { agents } = await listAgents({ ...options, closedHours: CHOICE_HOURS, only });
	const sessions = agents.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
	const homes = await homesAt(options, only.place);
	const projects = await listProjects(options.vaultRoot);
	const ofProjects = await Promise.all(
		homes.map(async (home) => {
			const paths = projects.flatMap((project) => foldersIn(project, home));
			const found = await Promise.all(paths.map((path) => newSessionIn(home, only.tool, path, projects)));
			return found.filter((folder) => folder !== undefined);
		}),
	);
	const folders = [
		...ofProjects.flat(),
		...sessions.map(({ tool, place, server, cwd, project }) => ({ tool, place, server, cwd, project })),
	];
	const isFirst = ({ cwd }: NewSession, index: number) =>
		folders.findIndex((folder) => normalizeFolder(folder.cwd) === normalizeFolder(cwd)) === index;
	return { sessions, folders: folders.filter(isFirst) };
}

/** 이름으로 세션 하나를 한 달 안에서 찾는다. */
export async function findAgent(id: string, options: AgentSources): Promise<AgentStatus | undefined> {
	const has = (agent: AgentStatus) => agent.id === id;
	// 거의 늘 목록에 보이는 것이다. 한 달 치는 읽기가 느리다
	return (
		(await listAgents(options)).agents.find(has) ??
		(await listAgents({ ...options, closedHours: CHOICE_HOURS })).agents.find(has)
	);
}

const STATE_FOR_MODEL: Record<AgentState, string> = {
	asking: "WAITING FOR THE RESEARCHER",
	working: "working",
	idle: "finished its turn",
	closed: "closed",
};

/** 에이전트들을 모델이 읽을 글로. 요청과 답은 그 에이전트의 글 그대로라 사실로 확인된 것이 아니다. */
export function describeAgents({ agents, unreachable }: AgentList): string {
	// 작은 모델은 목록에서 세다가 틀리거나 얼버무린다. 기다리는 것이 있는지는 코드가 문장으로 적는다
	const asking = agents.filter((agent) => agent.state === "asking").length;
	return [
		asking === 0
			? "No agent is waiting for the Researcher's answer."
			: `${asking} of these agents are waiting for the Researcher's answer.`,
		agents.length === 0
			? "No AI agents are open."
			: `AI agents (${agents.length}). Their answers are their own claims:`,
		...agents.flatMap((agent, index) => [
			`${index + 1}. ${forModel(agent.title, TITLE_CHARS)} | ${agent.tool} | ${STATE_FOR_MODEL[agent.state]}${agent.server === undefined ? "" : ` when last checked at ${agent.server.checked}`} | project: ${agent.project ?? "none"} | ${agent.server?.alias ?? agent.place ?? "this computer"}: ${agent.cwd}${agent.branch === undefined ? "" : ` (${agent.branch})`} | last active ${agent.at}`,
			`   asked: ${forModel(agent.requests.join(" / ") || undefined, MODEL_CHARS)}`,
			`   ${agent.state === "asking" ? "its question" : "last answer"}: ${forModel(agent.answer, MODEL_CHARS)}`,
		]),
		...unreachable.map((root) => `Not read, agents there may be missing: ${root}`),
	].join("\n");
}

function forModel(text: string | undefined, limit: number): string {
	if (text === undefined) return "none yet";
	const line = text.replace(/\s+/g, " ");
	return line.length > limit ? `${line.slice(0, limit)}…` : line;
}

type FoundAgent = Omit<AgentStatus, "project" | "place" | "server">;

/** since(ms) 뒤에 쓴 Codex 세션들. */
async function codexAgents(home: WorkHome, since: number, now: Date): Promise<FoundAgent[]> {
	const sessions = await readCodexSessions(home, since);
	return sessions.map((session) => codexAgent(session, now)).filter((agent) => agent !== undefined);
}

// 답하는 중에 꺼진 Codex가 끝없이 "도는 중"으로 보이지 않게, 기록이 이만큼 조용하면 꺼진 것으로 본다
const QUIET_MINUTES = 30;

/** Codex 세션의 지금 모습. 아무것도 시키지 않았으면 undefined. */
export function codexAgent(session: CodexSession, now: Date): FoundAgent | undefined {
	const requests: string[] = [];
	let answer: string | undefined;
	let question: string | undefined;
	let answering = false;
	for (const { kind, text } of session.events) {
		if (kind === "start" || kind === "stop") answering = kind === "start";
		else if (kind === "say") answer = text;
		else if (kind === "question") question = text;
		else if (kind === "request") {
			requests.push(text);
			answer = undefined;
			question = undefined;
		}
	}
	const recent = requests.slice(-RECENT_REQUESTS).map(shorten);
	if (recent.length === 0) return undefined;
	const quiet = now.getTime() - session.changed > QUIET_MINUTES * 60 * 1000;
	const state = question !== undefined ? "asking" : !answering ? "idle" : quiet ? "closed" : "working";
	const said = question ?? answer;
	return {
		id: session.id,
		tool: "Codex",
		title: session.title === undefined ? (longest(recent) ?? "") : withoutMark(maskSecrets(session.title)),
		cwd: session.cwd,
		branch: session.branch,
		state,
		at: session.events.at(-1)?.at ?? new Date(session.changed).toISOString(),
		requests: recent,
		answer: said === undefined ? undefined : shorten(said),
	};
}

async function claudeAgents(home: WorkHome, since: number): Promise<FoundAgent[]> {
	const [live, files] = await Promise.all([liveSessions(home), sessionFiles(home.claudeProjectsDir)]);
	const agents = await Promise.all(
		files.map(async (file) => {
			const id = basename(file, ".jsonl");
			const session = live.get(id);
			const { mtimeMs, size } = await stat(file);
			if (session === undefined && mtimeMs < since) return undefined;
			const talk = await readTalk(file, `${mtimeMs}:${size}`, size);
			const cwd = talk.cwd ?? session?.cwd;
			// 아무것도 시키지 않은 세션은 보일 것이 없다
			if (cwd === undefined || (talk.requests.length === 0 && talk.answer === undefined)) return undefined;
			const state = agentState(session?.status, talk);
			return {
				id,
				tool: "Claude Code" as const,
				title: talk.title ?? longest(talk.requests) ?? "(untitled)",
				cwd,
				branch: talk.branch,
				state,
				at: talk.at ?? new Date(mtimeMs).toISOString(),
				requests: talk.requests,
				answer: state === "asking" ? (talk.question ?? talk.answer) : talk.answer,
				doing: state === "working" ? talk.doing : undefined,
			};
		}),
	);
	return agents.filter((agent) => agent !== undefined);
}

/** status는 켜진 세션이 적어 둔 상태 (꺼졌으면 undefined). 질문은 도는 중에 뜨므로 busy보다 먼저 본다. */
export function agentState(status: string | undefined, talk: Pick<Talk, "question">): AgentState {
	if (status === undefined) return "closed";
	if (talk.question !== undefined || status === "waiting") return "asking";
	return status === "busy" ? "working" : "idle";
}

/** 켜져 있는 세션의 상태. */
export interface LiveSession {
	cwd: string | undefined;
	status: string;
}

/** 켜져 있는 세션들 (세션 id → 상태). 꺼진 세션의 파일도 남아 있어 프로세스가 살아 있는지 확인한다. */
export async function liveSessions(home: WorkHome): Promise<Map<string, LiveSession>> {
	// 서버의 것은 가져올 때 거기서 확인했다
	if (home.server !== undefined) return new Map(Object.entries((await serverState(home))?.live ?? {}));
	const folder = join(home.root, ".claude", "sessions");
	const live = new Map<string, LiveSession>();
	let names: string[];
	try {
		names = await readdir(folder);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return live;
		throw error;
	}
	await Promise.all(
		names
			.filter((name) => /^\d+\.json$/.test(name))
			.map(async (name) => {
				const [entry] = jsonLines(await readFile(join(folder, name), "utf8").catch(() => ""));
				if (entry === undefined || typeof entry.sessionId !== "string" || typeof entry.pid !== "number") return;
				if (!(await isAlive(entry.pid, entry.procStart, home))) return;
				live.set(entry.sessionId, {
					cwd: typeof entry.cwd === "string" ? entry.cwd : undefined,
					status: typeof entry.status === "string" ? entry.status : "idle",
				});
			}),
	);
	return live;
}

/** 그 프로세스가 아직 도는가. 리눅스는 시작 시각까지 맞춰 본다 (재부팅 뒤 같은 pid를 다른 프로그램이 쓴다). */
async function isAlive(pid: number, procStart: unknown, home: WorkHome): Promise<boolean> {
	const proc =
		home.wslDistro !== undefined
			? `\\\\wsl.localhost\\${home.wslDistro}\\proc`
			: process.platform === "linux"
				? "/proc"
				: undefined;
	if (proc !== undefined) {
		try {
			const line = await readFile(join(proc, String(pid), "stat"), "utf8");
			// 이름에 빈칸·괄호가 들 수 있어 마지막 ")" 뒤부터 센다. 시작 시각은 22번째 칸
			return line.slice(line.lastIndexOf(")") + 2).split(" ")[19] === String(procStart);
		} catch {
			return false;
		}
	}
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** 세션 기록 끝부분에서 뽑은 것. */
export interface Talk {
	title: string | undefined;
	cwd: string | undefined;
	branch: string | undefined;
	at: string | undefined;
	requests: string[];
	/** 마지막 요청 뒤에 한 마지막 말 */
	answer: string | undefined;
	/** 아직 답을 받지 못한 질문 (고르기, 계획 승인) */
	question: string | undefined;
	/** 아직 결과가 없는 도구 호출 중 먼저 시작한 것 */
	doing: Doing | undefined;
}

// 세션 기록은 수십 MB까지 자라고 WSL 폴더는 읽기가 느리다. 끝에서부터, 최근 요청들이 나올 때까지만 넓혀 읽는다
const FIRST_BYTES = 256 * 1024;
const MAX_BYTES = 4 * 1024 * 1024;

// 바뀌지 않은 파일은 다시 읽지 않는다 (화면이 10초마다 묻는다)
const talks = new Map<string, { version: string; talk: Talk }>();

async function readTalk(file: string, version: string, size: number): Promise<Talk> {
	const known = talks.get(file);
	if (known?.version === version) return known.talk;
	let talk: Talk;
	let bytes = FIRST_BYTES;
	const handle = await open(file, "r");
	try {
		while (true) {
			const length = Math.min(size, bytes);
			const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length);
			talk = readTail(buffer.toString("utf8", 0, bytesRead));
			if (talk.requests.length === RECENT_REQUESTS || length === size || bytes >= MAX_BYTES) break;
			bytes *= 4;
		}
	} finally {
		await handle.close();
	}
	talks.set(file, { version, talk });
	return talk;
}

// 연구원님의 답을 기다리는 도구
const ASKING_TOOLS = new Set(["AskUserQuestion", "ExitPlanMode"]);

/** Claude Code 세션 기록의 끝부분에서 최근 요청들과 그 뒤의 마지막 말을 뽑는다. 잘린 첫 줄은 넘어간다. */
export function readTail(text: string): Talk {
	const talk: Talk = {
		title: undefined,
		cwd: undefined,
		branch: undefined,
		at: undefined,
		requests: [],
		answer: undefined,
		question: undefined,
		doing: undefined,
	};
	let customTitle: string | undefined;
	let asked: { id: unknown; text: string } | undefined;
	// 한 답(message.id)이 도구 여럿을 함께 부를 수 있다
	let calls: { answer: unknown; waiting: Map<unknown, Doing> } = { answer: undefined, waiting: new Map() };
	for (const entry of jsonLines(text)) {
		if (entry.type === "ai-title" && typeof entry.aiTitle === "string") talk.title = entry.aiTitle;
		if (entry.type === "custom-title" && typeof entry.customTitle === "string") customTitle = entry.customTitle;
		const prompt = humanPrompt(entry);
		if (prompt === undefined && entry.type !== "user" && entry.type !== "assistant") continue;
		if (entry.isSidechain === true) continue;
		if (typeof entry.timestamp === "string") talk.at = entry.timestamp;
		if (typeof entry.cwd === "string") talk.cwd = entry.cwd;
		if (typeof entry.gitBranch === "string" && entry.gitBranch !== "") talk.branch = entry.gitBranch;
		const content = parts(isRecord(entry.message) ? entry.message.content : undefined);
		if (entry.type !== "assistant") {
			if (prompt !== undefined) {
				talk.requests = [...talk.requests, shorten(prompt)].slice(-RECENT_REQUESTS);
				talk.answer = undefined;
				asked = undefined;
			}
			for (const part of content) if (part.type === "tool_result") calls.waiting.delete(part.tool_use_id);
			if (content.some((part) => part.type === "tool_result" && part.tool_use_id === asked?.id)) asked = undefined;
			continue;
		}
		// 다음 답이 시작됐으면 앞의 도구는 결과가 남지 않았어도(중단 등) 끝난 것이다
		const answer = isRecord(entry.message) ? entry.message.id : undefined;
		if (answer !== calls.answer) calls = { answer, waiting: new Map() };
		for (const part of content) {
			if (part.type === "tool_use")
				calls.waiting.set(part.id, {
					tool: String(part.name),
					text: shorten(toolText(part.input)),
					since: String(entry.timestamp),
				});
			const said = saidText(entry, part);
			if (said !== undefined) talk.answer = shorten(said);
			if (part.type === "tool_use" && typeof part.name === "string" && ASKING_TOOLS.has(part.name))
				asked = { id: part.id, text: shorten(questionText(part.input)) };
		}
	}
	talk.title = customTitle ?? talk.title;
	if (talk.title !== undefined) talk.title = withoutMark(maskSecrets(talk.title));
	talk.question = asked?.text;
	talk.doing = [...calls.waiting.values()][0];
	return talk;
}

/** 도구가 하는 일: 명령, 파일, 그 밖은 넘긴 값 그대로. */
function toolText(input: unknown): string {
	const main = isRecord(input) ? (input.command ?? input.file_path) : undefined;
	return typeof main === "string" ? main : (JSON.stringify(input) ?? "");
}

function longest(texts: string[]): string | undefined {
	return texts.reduce<string | undefined>(
		(best, text) => (text.length > (best?.length ?? 0) ? text : best),
		undefined,
	);
}

/** 물어본 글: 고르기면 질문들, 계획 승인이면 계획. */
function questionText(input: unknown): string {
	if (!isRecord(input)) return "";
	if (typeof input.plan === "string") return input.plan;
	return parts(input.questions)
		.map((question) => question.question)
		.filter((question) => typeof question === "string")
		.join("\n");
}

function shorten(text: string): string {
	const masked = maskSecrets(text).trim();
	return masked.length > MAX_CHARS ? `${masked.slice(0, MAX_CHARS)}…` : masked;
}
