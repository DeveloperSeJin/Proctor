// GLaDOS 웹 서버: 127.0.0.1에서 화면(React)과 API(오늘·프로젝트·대화·허락)를 낸다 (docs/design.md 8·10장).
// 켜기: GLADOS_VAULT=<볼트> node packages/glados/src/web/server.ts [--port 8787] [--model ollama/qwen3.5:4b]
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { build } from "esbuild";
import { vaultRootFromEnv } from "../vault/paths.ts";
import { buildToday, localDate } from "../vault/today.ts";
import { defaultLedgerPath } from "../vault/tracked-write.ts";
import { type Engine, type EngineOptions, startEngine } from "./engine.ts";
import { readJson, securityHeaders, sendJson, sendText, stringField } from "./http.ts";
import { handleProjectApi } from "./project-routes.ts";
import { type AccessConfig, checkAccess, localHosts, newToken, tokenCookie } from "./security.ts";
import { postCollect, scheduleDailyCollect, type WorkContext } from "./work-routes.ts";

/** 서버 설정. */
export interface ServerOptions {
	port: number;
	vaultRoot: string | undefined;
	/** GLaDOS가 볼트에 쓴 기록 (vault/tracked-write.ts) */
	ledgerPath: string;
	access: AccessConfig;
	engine: Omit<EngineOptions, "cwd"> | undefined;
	/** 작업 모으기: 세션 기록 위치와 하루 한 번 모을지. 볼트가 있을 때만 쓴다 */
	work: (Omit<WorkContext, "vaultRoot" | "ledgerPath"> & { daily: boolean }) | undefined;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(HERE, "ui");

/** 서버를 켜고, 닫는 함수를 돌려준다. 엔진은 서버가 열린 뒤 띄운다 (화면은 엔진 없이도 열림). */
export async function startServer(options: ServerOptions): Promise<{ close: () => Promise<void> }> {
	const assets = await buildAssets();
	const state: ServerState = { options, assets, engine: undefined, engineError: undefined };
	const server = createServer((request, response) => {
		handle(request, response, state).catch((error: unknown) => sendJson(response, 500, { error: String(error) }));
	});
	await new Promise<void>((done) => server.listen(options.port, "127.0.0.1", done));
	if (options.engine !== undefined && options.vaultRoot !== undefined) {
		startEngine({ ...options.engine, cwd: options.vaultRoot })
			.then((engine) => {
				state.engine = engine;
			})
			.catch((error: unknown) => {
				state.engineError = error instanceof Error ? error.message : String(error);
			});
	}
	const context = workContext(state);
	const stopDaily =
		context !== undefined && options.work?.daily === true
			? scheduleDailyCollect(context, (error) => console.error(`GLaDOS: collecting work failed: ${String(error)}`))
			: undefined;
	return {
		close: async () => {
			stopDaily?.();
			state.engine?.dispose();
			server.closeAllConnections();
			await new Promise<void>((done) => server.close(() => done()));
		},
	};
}

interface Assets {
	html: string;
	js: string;
	css: string;
}

interface ServerState {
	options: ServerOptions;
	assets: Assets;
	engine: Engine | undefined;
	engineError: string | undefined;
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
	const css = await readFile(join(UI_DIR, "styles.css"), "utf8");
	const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GLaDOS</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`;
	return { html, js: result.outputFiles[0].text, css };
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
			`${decision.reason}. Open the address GLaDOS printed in the terminal.`,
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
			return sendText(response, 200, "text/html; charset=utf-8", state.assets.html);
		case "GET /app.js":
			return sendText(response, 200, "text/javascript; charset=utf-8", state.assets.js);
		case "GET /app.css":
			return sendText(response, 200, "text/css; charset=utf-8", state.assets.css);
		case "GET /api/today":
			return sendToday(response, state);
		case "GET /api/events":
			return streamEvents(request, response, state);
		case "POST /api/chat":
			return postChat(request, response, state);
		case "POST /api/answer":
			return postAnswer(request, response, state);
		case "POST /api/work/collect": {
			const context = workContext(state);
			if (context === undefined) return sendJson(response, 400, { error: "no vault" });
			return postCollect(request, response, context);
		}
		default:
			if (path.startsWith("/api/projects/") && state.options.vaultRoot !== undefined) {
				await handleProjectApi(request, response, path, {
					vaultRoot: state.options.vaultRoot,
					ledgerPath: state.options.ledgerPath,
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
	return { vaultRoot, ledgerPath, sources: work.sources, homeDir: work.homeDir };
}

async function sendToday(response: ServerResponse, state: ServerState): Promise<void> {
	if (state.options.vaultRoot === undefined) return sendJson(response, 200, { vault: "missing" });
	const today = await buildToday(state.options.vaultRoot, localDate(new Date()));
	sendJson(response, 200, { vault: "ok", today, engine: engineStatus(state) });
}

function engineStatus(state: ServerState): { state: "ready" | "starting" | "off" | "failed"; message?: string } {
	if (state.engine !== undefined) return { state: "ready" };
	if (state.engineError !== undefined) return { state: "failed", message: state.engineError };
	return state.options.engine === undefined ? { state: "off" } : { state: "starting" };
}

// 연결이 끊긴 것을 알아채고 중간 장치가 끊지 않게 보내는 빈 줄 간격
const HEARTBEAT_MS = 25_000;

/** 엔진 사건을 SSE로 흘려보낸다. 붙자마자 기다리던 허락 요청을 다시 보낸다. */
function streamEvents(request: IncomingMessage, response: ServerResponse, state: ServerState): void {
	response.writeHead(200, {
		"content-type": "text/event-stream; charset=utf-8",
		"cache-control": "no-store",
		connection: "keep-alive",
		...securityHeaders(),
	});
	const write = (event: unknown) => response.write(`data: ${JSON.stringify(event)}\n\n`);
	write({ type: "engine", ...engineStatus(state) });
	for (const ask of state.engine?.pendingAsks() ?? []) write(ask);
	const unsubscribe = state.engine?.subscribe(write);
	const heartbeat = setInterval(() => response.write(": keep-alive\n\n"), HEARTBEAT_MS);
	request.on("close", () => {
		clearInterval(heartbeat);
		unsubscribe?.();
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

const EXTENSION_PATH = resolve(HERE, "../..");

/** 명령줄과 환경 변수로 서버 설정을 만든다. GLADOS_WEB_HOSTS에 Tailscale 이름 등을 쉼표로 더한다. */
export function parseServerOptions(argv: string[], env: NodeJS.ProcessEnv): ServerOptions {
	const { values } = parseArgs({
		args: argv,
		options: {
			port: { type: "string", default: env.GLADOS_WEB_PORT ?? "8787" },
			model: { type: "string" },
			thinking: { type: "string", default: "off" },
			"no-engine": { type: "boolean", default: false },
			"no-daily": { type: "boolean", default: false },
		},
	});
	const port = Number(values.port);
	const extraHosts = (env.GLADOS_WEB_HOSTS ?? "")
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
					model: values.model,
					thinking: values.thinking as EngineOptions["thinking"],
				},
		work: {
			sources: {
				claudeProjectsDir: join(homedir(), ".claude", "projects"),
				gladosSessionsDir: join(getAgentDir(), "sessions"),
			},
			homeDir: homedir(),
			daily: !values["no-daily"],
		},
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const options = parseServerOptions(process.argv.slice(2), process.env);
	await startServer(options);
	console.log(`GLaDOS web: http://127.0.0.1:${options.port}/?token=${options.access.token}`);
	if (options.vaultRoot === undefined) console.log("GLADOS_VAULT is not set: the Today screen will be empty.");
}
