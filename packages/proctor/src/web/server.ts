// Proctor 웹 서버: 127.0.0.1에서 화면(React)과 API(오늘·프로젝트·대화·허락)를 낸다 (docs/design.md 8·10장).
// 켜기: PROCTOR_VAULT=<볼트> node packages/proctor/src/web/server.ts [--port 8787] [--model ollama/qwen3.5:4b]
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { defaultGitHubDir } from "../github/activity.ts";
import { githubFromEnv } from "../github/client.ts";
import { sharedServersFromEnv } from "../irreversible.ts";
import { type Language, languageFrom, setLanguage } from "../language.ts";
import { continueOldSetup } from "../old-names.ts";
import { isScreensaverMinutes, SCREENSAVER_MINUTES } from "../screensaver-minutes.ts";
import { searchVault } from "../search/search.ts";
import { readVaultDocument } from "../search/vault-files.ts";
import { agentServersFromEnv } from "../servers/agent-runs.ts";
import { defaultSettingsPath, savedEnv } from "../settings-file.ts";
import { buildActivity } from "../vault/activity.ts";
import { vaultRootFromEnv } from "../vault/paths.ts";
import { isSafeProjectName } from "../vault/project-view.ts";
import { buildToday, localDate } from "../vault/today.ts";
import { defaultLedgerPath } from "../vault/tracked-write.ts";
import { watchVault } from "../vault/watch.ts";
import { AgentTurns } from "../work/agent-turns.ts";
import { workHomesFromEnv } from "../work/homes.ts";
import { runningRuns } from "../work/running.ts";
import { handleAgents } from "./agent-routes.ts";
import { type CodeEvent, checkCode, watchCode } from "./code-watch.ts";
import { type Engine, type EngineEvent, type EngineOptions, startEngine } from "./engine.ts";
import { FindingsJobs, handleFindings, scheduleFindings } from "./findings-routes.ts";
import { handleGitHub } from "./github-routes.ts";
import { readJson, securityHeaders, sendJson, sendText, stringField } from "./http.ts";
import { openBrowser } from "./open-browser.ts";
import { handleProjectApi } from "./project-routes.ts";
import { type AccessConfig, checkAccess, localHosts, newToken, tokenCookie } from "./security.ts";
import { buildSettings, postSettings } from "./settings.ts";
import { defaultVenueChecksPath, VenueChecks } from "./venue-checks.ts";
import { handleVenues } from "./venue-routes.ts";
import {
	postCollect,
	ServerWatch,
	scheduleAgentFetch,
	scheduleDailyCollect,
	scheduleGitHubFetch,
	type WorkContext,
} from "./work-routes.ts";

/** 서버 설정. */
export interface ServerOptions {
	port: number;
	vaultRoot: string | undefined;
	/** Proctor가 볼트에 쓴 기록 (vault/tracked-write.ts) */
	ledgerPath: string;
	access: AccessConfig;
	engine: Omit<EngineOptions, "cwd"> | undefined;
	/** 작업 모으기: 세션 기록이 있는 홈들과 하루 한 번 모을지. 볼트가 있을 때만 쓴다 */
	work: (Omit<WorkContext, "vaultRoot" | "ledgerPath"> & { daily: boolean }) | undefined;
	/** 학회 공식 사이트를 하루 한 번 저절로 확인할지와, 결과를 둘 파일 */
	venueCheck: { auto: boolean; statePath: string };
	/** 화면 보호기가 뜨기까지의 분. 없으면 기본값, 0 = 끔 */
	screensaverMinutes?: number;
	/** 화면 글의 언어. 없으면 한국어 */
	language?: Language;
	/** 화면에서 바꾼 설정을 둘 파일과, 저장한 뒤 설정을 다시 만드는 함수. 없으면 화면에서 바꾸지 못한다 */
	settings?: { path: string; reread: () => ServerOptions };
	/** 이 프로그램을 새 코드로 다시 켠다. 토큰을 넘겨 열린 화면이 그대로 이어진다. 없으면(start.mjs로 켜지 않음) 서버 코드는 다시 켜야 적용된다 */
	restart?: (token: string) => void;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(HERE, "ui");
const SOURCE_DIR = join(HERE, "..");
const RESTART_CHECK_MS = 1000;

/** 서버를 켜고, 닫는 함수를 돌려준다. 엔진은 서버가 열린 뒤 띄운다 (화면은 엔진 없이도 열림). */
export async function startServer(options: ServerOptions): Promise<{ close: () => Promise<void> }> {
	setLanguage(options.language ?? "ko");
	const state: ServerState = {
		options,
		assets: await buildAssets(),
		run: randomUUID(),
		chat: "none",
		code: "current",
		engine: undefined,
		engineError: undefined,
		findings: undefined,
		stops: [],
		venueChecks: undefined,
		stopVenues: () => {},
		turns: new AgentTurns(() => sharedServersFromEnv(process.env)),
		watch: new ServerWatch(),
		screens: new Set(),
	};
	const server = createServer((request, response) => {
		handle(request, response, state).catch((error: unknown) => sendJson(response, 500, { error: String(error) }));
	});
	await new Promise<void>((done, fail) => {
		// 포트를 이미 쓰고 있으면 여기로 온다
		server.once("error", fail);
		server.listen(options.port, "127.0.0.1", done);
	});
	startChat(state);
	startWork(state);
	startVenueChecks(state);
	const stopCode = watchCode(SOURCE_DIR, (where) => takeCode(state, where));
	const restartTimer = setInterval(() => restartWhenFree(state), RESTART_CHECK_MS);
	return {
		close: async () => {
			stopCode();
			clearInterval(restartTimer);
			for (const stop of state.stops) stop();
			state.stopVenues();
			state.engine?.dispose();
			state.turns.dispose();
			server.closeAllConnections();
			await new Promise<void>((done) => server.close(() => done()));
		},
	};
}

/** 바뀐 코드를 받는다: 화면은 다시 묶고, 서버는 새 코드가 켜지는지 본 뒤 다시 켠다. */
async function takeCode(state: ServerState, where: "ui" | "server"): Promise<void> {
	if (where === "server" && state.options.restart !== undefined) {
		const problem = await checkCode(fileURLToPath(import.meta.url));
		if (problem !== undefined)
			return console.error(`Proctor: new code does not start, keeping the old one:\n${problem}`);
		if (state.code === "current") state.code = "new";
		restartWhenFree(state);
	} else {
		try {
			state.assets = await buildAssets();
		} catch (error) {
			return console.error(`Proctor: new screen code does not build, keeping the old one: ${String(error)}`);
		}
	}
	for (const screen of state.screens) screen.write(codeEvent(state));
}

/** 새 코드로 다시 켠다. 도는 일은 끊지 않고, 대화를 시작했으면 연구원님이 [적용]을 누른 뒤에. */
function restartWhenFree(state: ServerState): void {
	const wanted = state.code === "apply" || (state.code === "new" && state.chat === "none");
	if (wanted && state.chat !== "busy" && !state.turns.busy) state.options.restart?.(state.options.access.token);
}

function codeEvent(state: ServerState): CodeEvent {
	const { js, css } = state.assets;
	const version = `${state.run}:${createHash("sha256").update(js).update(css).digest("hex")}`;
	return { type: "code", version, waiting: state.code !== "current" && state.chat !== "none" };
}

/** 대화 엔진을 (다시) 띄운다. */
function startChat(state: ServerState): void {
	state.engine?.dispose();
	state.engine = undefined;
	state.engineError = undefined;
	state.chat = "none";
	const { options } = state;
	if (options.engine === undefined || options.vaultRoot === undefined) return;
	// 켜지는 사이 설정이 또 바뀌었으면 늦게 켜진 것은 버린다
	const isCurrent = () => state.options === options;
	startEngine({ ...options.engine, cwd: options.vaultRoot })
		.then((engine) => {
			if (!isCurrent()) return engine.dispose();
			state.engine = engine;
			engine.subscribe(({ type }) => {
				if (type === "user" || type === "busy") state.chat = "busy";
				else if (type === "idle" || type === "error") state.chat = "started";
			});
			for (const screen of state.screens) followEngine(screen, state);
		})
		.catch((error: unknown) => {
			if (!isCurrent()) return;
			state.engineError = error instanceof Error ? error.message : String(error);
			for (const screen of state.screens) followEngine(screen, state);
		});
}

/** 매일 모으기와 10분마다 가져오기를 (다시) 건다. */
function startWork(state: ServerState): void {
	for (const stop of state.stops) stop();
	state.stops = [];
	const context = workContext(state);
	if (context === undefined) {
		state.findings = undefined;
		return;
	}
	if (state.findings === undefined) state.findings = new FindingsJobs(context);
	else state.findings.context = context;
	if (state.options.work?.daily !== true) return;
	const onError = (error: unknown) => console.error(`Proctor: collecting work failed: ${String(error)}`);
	state.stops = [
		scheduleDailyCollect(context, onError),
		scheduleAgentFetch(context, onError),
		scheduleGitHubFetch(context, onError),
		scheduleFindings(context, state.findings, () => state.engine, onError),
	];
}

/** 학회 확인을 (다시) 건다. */
function startVenueChecks(state: ServerState): void {
	state.stopVenues();
	state.stopVenues = () => {};
	const { vaultRoot, ledgerPath, venueCheck } = state.options;
	state.venueChecks =
		vaultRoot === undefined ? undefined : new VenueChecks({ vaultRoot, ledgerPath, statePath: venueCheck.statePath });
	if (!venueCheck.auto || state.venueChecks === undefined) return;
	state.stopVenues = state.venueChecks.schedule((error) =>
		console.error(`Proctor: checking venue dates failed: ${String(error)}`),
	);
}

/** 새 설정을 끄지 않고 적용한다. 바뀐 부분만 다시 켠다. 포트와 토큰은 그대로다. */
function applyOptions(state: ServerState, next: ServerOptions): void {
	const before = state.options;
	const access = { ...next.access, token: before.access.token };
	state.options = { ...next, port: before.port, access, restart: before.restart };
	setLanguage(next.language ?? "ko");
	const differs = (part: (options: ServerOptions) => unknown) =>
		JSON.stringify(part(before)) !== JSON.stringify(part(next));
	const work = ({ vaultRoot, work }: ServerOptions) => [vaultRoot, work?.homes, work?.servers, work?.daily];
	if (differs(({ vaultRoot, engine }) => [vaultRoot, engine])) {
		startChat(state);
		// 화면은 끊기면 스스로 다시 붙어 새 볼트와 엔진을 본다
		for (const screen of state.screens) screen.end();
	} else if (state.engine === undefined && state.engineError === undefined) {
		// 켜지던 엔진은 앞 설정의 것이라 버려진다
		startChat(state);
	}
	if (differs(work)) startWork(state);
	if (differs(({ vaultRoot, venueCheck }) => [vaultRoot, venueCheck])) startVenueChecks(state);
	for (const screen of state.screens) screen.write(screenSettings(state));
}

/** 화면이 화면 보호기 시간과 언어를 아는 길: 처음 열 때는 HTML에, 바뀌면 이 사건으로. */
export interface ScreenSettingsEvent {
	type: "screen-settings";
	screensaverMinutes: number;
	language: Language;
}

function screenSettings(state: ServerState): ScreenSettingsEvent {
	const { screensaverMinutes = SCREENSAVER_MINUTES, language = "ko" } = state.options;
	return { type: "screen-settings", screensaverMinutes, language };
}

interface Assets {
	js: string;
	css: string;
	mathFont: Uint8Array;
}

interface ServerState {
	options: ServerOptions;
	assets: Assets;
	/** 이번에 켠 것의 표시. 다시 켜지면 화면이 알아챈다 */
	run: string;
	/** 입력창의 대화: 아직 없음, 답하는 중, 있었음 */
	chat: "none" | "busy" | "started";
	/** 서버 코드: 그대로, 새것이 있음, 적용하라고 하심 */
	code: "current" | "new" | "apply";
	engine: Engine | undefined;
	engineError: string | undefined;
	/** 에이전트 결과 정리. 볼트와 작업 모으기 설정이 있을 때만 */
	findings: FindingsJobs | undefined;
	/** 매일 모으기 등을 멈추는 함수들 */
	stops: (() => void)[];
	/** 학회 공식 사이트 확인. 볼트가 있을 때만 */
	venueChecks: VenueChecks | undefined;
	stopVenues: () => void;
	/** 웹에서 에이전트 세션에 보낸 말들 */
	turns: AgentTurns;
	watch: ServerWatch;
	/** 지금 붙어 있는 화면들 */
	screens: Set<Screen>;
}

/** 사건 줄(SSE)에 붙은 화면 하나. */
interface Screen {
	write: (
		event: EngineEvent | CodeEvent | ScreenSettingsEvent | { type: "vault" } | ({ type: "engine" } & EngineStatus),
	) => void;
	unsubscribe: (() => void) | undefined;
	end: () => void;
}

interface EngineStatus {
	state: "ready" | "starting" | "off" | "failed";
	message?: string;
}

/** 화면 코드를 메모리에서 한 번 묶는다 (dist 폴더 없음). */
async function buildAssets(): Promise<Assets> {
	const result = await build({
		entryPoints: [join(UI_DIR, "main.ts")],
		bundle: true,
		write: false,
		format: "esm",
		platform: "browser",
		target: "es2022",
		minify: false,
		define: { "process.env.NODE_ENV": '"production"' },
	});
	// 수식(ui/math.ts)의 모양은 Temml의 CSS로. 우리 것이 뒤에 와서 이긴다
	const math = (file: string) => fileURLToPath(import.meta.resolve(`temml/dist/${file}`));
	const [mathCss, ourCss, mathFont] = await Promise.all([
		readFile(math("Temml-Local.css"), "utf8"),
		readFile(join(UI_DIR, "styles.css"), "utf8"),
		readFile(math("Temml.woff2")),
	]);
	const css = `${mathCss}\n${ourCss}`;
	return { js: result.outputFiles[0].text, css, mathFont };
}

function page({ screensaverMinutes, language }: ScreenSettingsEvent): string {
	return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Proctor</title><link rel="stylesheet" href="/app.css"></head><body><div id="root" data-screensaver="${screensaverMinutes}"></div><script type="module" src="/app.js"></script></body></html>`;
}

async function handle(request: IncomingMessage, response: ServerResponse, state: ServerState): Promise<void> {
	const decision = checkAccess(
		{
			method: request.method ?? "GET",
			url: request.url ?? "/",
			host: request.headers.host,
			origin: request.headers.origin,
			cookie: request.headers.cookie,
			authorization: request.headers.authorization,
		},
		state.options.access,
	);
	if (decision.kind === "deny") {
		sendText(
			response,
			decision.status,
			"text/plain",
			`${decision.reason}. Open the address Proctor printed in the terminal.`,
		);
		return;
	}
	if (decision.kind === "sign-in") {
		response.writeHead(303, { location: decision.location, "set-cookie": tokenCookie(state.options.access.token) });
		response.end();
		return;
	}
	await route(request, response, state);
}

async function route(request: IncomingMessage, response: ServerResponse, state: ServerState): Promise<void> {
	const path = new URL(request.url ?? "/", "http://local").pathname;
	const key = `${request.method} ${path}`;
	switch (key) {
		case "GET /":
			return sendText(response, 200, "text/html; charset=utf-8", page(screenSettings(state)));
		case "GET /app.js":
			return sendText(response, 200, "text/javascript; charset=utf-8", state.assets.js);
		case "GET /app.css":
			return sendText(response, 200, "text/css; charset=utf-8", state.assets.css);
		case "GET /Temml.woff2":
			return sendText(response, 200, "font/woff2", state.assets.mathFont);
		case "GET /api/today":
			return sendToday(response, state);
		case "GET /api/activity":
			if (state.options.vaultRoot === undefined) return sendJson(response, 400, { error: "no vault" });
			return sendJson(response, 200, await buildActivity(state.options.vaultRoot, localDate(new Date())));
		case "GET /api/settings":
			return sendSettings(response, state);
		case "POST /api/settings": {
			const { settings } = state.options;
			if (settings === undefined) return sendJson(response, 400, { error: "settings are read-only" });
			return postSettings(request, response, settings.path, () => applyOptions(state, settings.reread()));
		}
		case "GET /api/search":
			return sendSearch(request, response, state);
		case "GET /api/document":
			return sendDocument(request, response, state);
		case "GET /api/events":
			return streamEvents(request, response, state);
		case "POST /api/chat":
			return postChat(request, response, state);
		case "POST /api/code/apply":
			if (state.code === "new") state.code = "apply";
			return sendJson(response, 202, { ok: true });
		case "POST /api/answer":
			return postAnswer(request, response, state);
		case "POST /api/work/collect": {
			const context = workContext(state);
			if (context === undefined) return sendJson(response, 400, { error: "no vault" });
			return postCollect(request, response, context);
		}
		default:
			if (/^\/api\/agents(?:\/|$)/.test(path)) {
				const context = workContext(state);
				if (context !== undefined && path === "/api/agents" && state.options.work?.daily === true)
					void state.watch.refresh(context.servers, Date.now());
				return handleAgents(request, response, path, context, state.turns);
			}
			if (path.startsWith("/api/github/")) {
				const project = decodeURIComponent(path.slice("/api/github/".length));
				const context = workContext(state);
				if (context === undefined || !isSafeProjectName(project))
					return sendJson(response, 400, { error: "bad project name" });
				return handleGitHub(request.method, response, project, context);
			}
			if (path.startsWith("/api/findings/") && state.findings !== undefined) {
				const project = decodeURIComponent(path.slice("/api/findings/".length));
				if (!isSafeProjectName(project)) return sendJson(response, 400, { error: "bad project name" });
				return handleFindings(request.method, response, project, state.findings, state.engine);
			}
			if (/^\/api\/venues(?:\/|$)/.test(path) && state.venueChecks !== undefined) {
				const { venueChecks: checks } = state;
				const { vaultRoot, ledgerPath } = checks.options;
				return handleVenues(request, response, path, { vaultRoot, ledgerPath, checks });
			}
			if (/^\/api\/projects(?:\/|$)/.test(path) && state.options.vaultRoot !== undefined) {
				await handleProjectApi(request, response, path, {
					vaultRoot: state.options.vaultRoot,
					ledgerPath: state.options.ledgerPath,
					homeDirs: state.options.work?.homes.map((home) => home.homeDir) ?? [],
				});
				return;
			}
			return sendJson(response, 404, { error: "not found" });
	}
}

/** 볼트와 작업 모으기 설정이 다 있을 때의 모으기 맥락. */
function workContext(state: ServerState): WorkContext | undefined {
	const { vaultRoot, work, ledgerPath } = state.options;
	if (vaultRoot === undefined || work === undefined) return undefined;
	const { daily: _daily, ...sources } = work;
	return { vaultRoot, ledgerPath, ...sources };
}

async function sendToday(response: ServerResponse, state: ServerState): Promise<void> {
	if (state.options.vaultRoot === undefined) return sendJson(response, 200, { vault: "missing" });
	const today = await buildToday(state.options.vaultRoot, localDate(new Date()));
	const context = workContext(state);
	const running =
		context === undefined ? { runs: [], limits: [] } : await runningRuns({ ...context, now: new Date() });
	sendJson(response, 200, { vault: "ok", today, running, engine: engineStatus(state) });
}

/** GET /api/settings: 지금 켜져 있는 모습. */
async function sendSettings(response: ServerResponse, state: ServerState): Promise<void> {
	const { options } = state;
	const local = localHosts(options.port);
	const homes = options.work?.homes ?? [];
	const settings = await buildSettings({
		settings: {
			model: options.engine?.model ?? "",
			vault: options.vaultRoot ?? "",
			otherHomes: homes.slice(1).map((home) => home.root),
			daily: options.work?.daily ?? false,
			venueCheck: options.venueCheck.auto,
			sharedServers: sharedServersFromEnv(process.env),
			agentServers: options.work?.servers.map((server) => server.alias) ?? [],
			webHosts: options.access.allowedHosts.filter((host) => !local.includes(host)),
			screensaverMinutes: screenSettings(state).screensaverMinutes,
			language: screenSettings(state).language,
		},
		homes,
		githubSent: options.work?.github?.sent,
		venuePagesOpened: state.venueChecks?.sent ?? 0,
		localHosts: local,
	});
	sendJson(response, 200, settings);
}

/** GET /api/search?q=&project=: 볼트에서 찾은 파일과 줄. */
async function sendSearch(request: IncomingMessage, response: ServerResponse, state: ServerState): Promise<void> {
	if (state.options.vaultRoot === undefined) return sendJson(response, 400, { error: "no vault" });
	const query = queryOf(request);
	const project = query.get("project") ?? undefined;
	sendJson(response, 200, await searchVault(state.options.vaultRoot, query.get("q") ?? "", project));
}

/** GET /api/document?path=: 볼트의 마크다운 하나 (읽기만). */
async function sendDocument(request: IncomingMessage, response: ServerResponse, state: ServerState): Promise<void> {
	if (state.options.vaultRoot === undefined) return sendJson(response, 400, { error: "no vault" });
	const document = await readVaultDocument(state.options.vaultRoot, queryOf(request).get("path") ?? "");
	sendJson(response, document === undefined ? 404 : 200, document ?? { error: "no such document" });
}

function queryOf(request: IncomingMessage): URLSearchParams {
	return new URL(request.url ?? "/", "http://local").searchParams;
}

function engineStatus(state: ServerState): EngineStatus {
	if (state.engine !== undefined) return { state: "ready" };
	if (state.engineError !== undefined) return { state: "failed", message: state.engineError };
	const { engine, vaultRoot } = state.options;
	return engine === undefined || vaultRoot === undefined ? { state: "off" } : { state: "starting" };
}

// 연결이 끊긴 것을 알아채고 중간 장치가 끊지 않게 보내는 빈 줄 간격
const HEARTBEAT_MS = 25_000;

/** 화면에 엔진 상태를 알리고, 켜져 있으면 엔진 사건을 잇는다. 기다리던 허락 요청도 다시 보낸다. */
function followEngine(screen: Screen, state: ServerState): void {
	screen.write({ type: "engine", ...engineStatus(state) });
	for (const ask of state.engine?.pendingAsks() ?? []) screen.write(ask);
	screen.unsubscribe?.();
	screen.unsubscribe = state.engine?.subscribe(screen.write);
}

/** 엔진 사건과 볼트가 바뀐 것을 SSE로 흘려보낸다. 엔진이 아직 켜지는 중이면 켜진 뒤 이어진다. */
function streamEvents(request: IncomingMessage, response: ServerResponse, state: ServerState): void {
	response.writeHead(200, {
		"content-type": "text/event-stream; charset=utf-8",
		"cache-control": "no-store",
		connection: "keep-alive",
		...securityHeaders(),
	});
	const screen: Screen = {
		write: (event) => response.write(`data: ${JSON.stringify(event)}\n\n`),
		unsubscribe: undefined,
		end: () => response.end(),
	};
	state.screens.add(screen);
	screen.write(codeEvent(state));
	screen.write(screenSettings(state));
	followEngine(screen, state);
	const stopWatching =
		state.options.vaultRoot === undefined
			? undefined
			: watchVault(state.options.vaultRoot, () => screen.write({ type: "vault" }));
	const heartbeat = setInterval(() => response.write(": keep-alive\n\n"), HEARTBEAT_MS);
	request.on("close", () => {
		clearInterval(heartbeat);
		screen.unsubscribe?.();
		stopWatching?.();
		state.screens.delete(screen);
	});
}

async function postChat(request: IncomingMessage, response: ServerResponse, state: ServerState): Promise<void> {
	const body = await readJson(request);
	const text = stringField(body, "text")?.trim() ?? "";
	if (text === "") return sendJson(response, 400, { error: "empty message" });
	if (state.engine === undefined)
		return sendJson(response, 503, { error: "engine not ready", engine: engineStatus(state) });
	state.engine.send(text, stringField(body, "screen"));
	sendJson(response, 202, { ok: true });
}

async function postAnswer(request: IncomingMessage, response: ServerResponse, state: ServerState): Promise<void> {
	const body = await readJson(request);
	const id = typeof body.id === "string" ? body.id : "";
	const choice = typeof body.choice === "string" ? body.choice : undefined;
	const answered = state.engine?.answer(id, choice) ?? false;
	sendJson(response, answered ? 200 : 404, { ok: answered });
}

// start.mjs가 이 코드로 끝난 것을 보면 다시 켠다
const RESTART_CODE = 75;

const EXTENSION_PATH = resolve(HERE, "../..");

/**
 * 명령줄과 환경 변수로 서버 설정을 만든다. PROCTOR_WEB_HOSTS에 Tailscale 이름 등을 쉼표로, PROCTOR_OTHER_HOMES에 WSL 홈 등을 더한다.
 * saved = 화면에서 방금 저장했다: --model과 --no-daily보다 저장한 것이 먼저다 (화면이 그 값까지 함께 저장한다).
 */
export function parseServerOptions(argv: string[], env: NodeJS.ProcessEnv, saved = false): ServerOptions {
	const { values } = parseArgs({
		args: argv,
		options: {
			open: { type: "boolean", default: false },
			check: { type: "boolean", default: false },
			port: { type: "string", default: env.PROCTOR_WEB_PORT ?? "8787" },
			model: { type: "string" },
			thinking: { type: "string", default: "off" },
			"no-engine": { type: "boolean", default: false },
			"no-daily": { type: "boolean", default: false },
		},
	});
	const model = (saved ? undefined : values.model) ?? env.PROCTOR_MODEL;
	const daily = (saved || !values["no-daily"]) && env.PROCTOR_DAILY !== "off";
	const port = Number(values.port);
	const minutes = Number(env.PROCTOR_SCREENSAVER ?? SCREENSAVER_MINUTES);
	const extraHosts = (env.PROCTOR_WEB_HOSTS ?? "")
		.split(",")
		.map((host) => host.trim().toLowerCase())
		.filter((host) => host !== "");
	return {
		port,
		vaultRoot: vaultRootFromEnv(env),
		ledgerPath: defaultLedgerPath(),
		access: { token: newToken(), allowedHosts: [...localHosts(port), ...extraHosts] },
		engine: values["no-engine"]
			? undefined
			: {
					extensionPath: EXTENSION_PATH,
					model: model === "" ? undefined : model,
					thinking: values.thinking as EngineOptions["thinking"],
				},
		work: {
			homes: workHomesFromEnv(env),
			servers: agentServersFromEnv(env),
			github: githubFromEnv(env),
			githubDir: defaultGitHubDir(),
			daily,
		},
		venueCheck: { auto: env.PROCTOR_VENUE_CHECK !== "off", statePath: defaultVenueChecksPath() },
		screensaverMinutes: isScreensaverMinutes(minutes) ? minutes : SCREENSAVER_MINUTES,
		language: languageFrom(env.PROCTOR_LANGUAGE),
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const argv = process.argv.slice(2);
	continueOldSetup(process.env);
	const path = defaultSettingsPath();
	const read = (saved: boolean): ServerOptions => {
		Object.assign(process.env, savedEnv(path));
		return { ...parseServerOptions(argv, process.env, saved), settings: { path, reread: () => read(true) } };
	};
	const options = read(false);
	if (argv.includes("--check")) {
		await buildAssets();
		process.exit(0);
	}
	// start.mjs가 켰으면 새 코드로 다시 켜 줄 수 있다. 토큰은 환경 변수로 받으면 에이전트에게 새므로 IPC로 주고받는다
	let restarted = false;
	if (process.send !== undefined) {
		const [{ token }] = (await once(process, "message")) as [{ token?: string }];
		restarted = token !== undefined;
		if (token !== undefined) options.access.token = token;
		options.restart = (current) => process.send?.({ token: current }, () => process.exit(RESTART_CODE));
	}
	try {
		await startServer(options);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
		console.error(
			`Proctor is already running on port ${options.port}. Use the browser tab or terminal you opened it in, or stop it there with Ctrl+C.`,
		);
		process.exit(1);
	}
	if (restarted) console.log("Proctor: applied the new code.");
	const address = `http://127.0.0.1:${options.port}/?token=${options.access.token}`;
	if (!restarted) console.log(`Proctor web: ${address}\nPress Ctrl+C to stop.`);
	if (argv.includes("--open") && !restarted) openBrowser(address);
	if (options.vaultRoot === undefined) console.log("No vault yet: choose the folder on the Settings screen.");
}
