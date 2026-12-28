// 웹에서 세션 하나에 보낸 말 하나: 화면에 보일 모습, 묻는 카드, 공유 서버 승인과 규칙, 그 세션이 있는 곳에서 명령 켜기.
// Claude Code는 claude-turn.ts, Codex는 codex-turn.ts, 여러 개를 다루는 것은 agent-turns.ts.

import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { classifyCommand } from "../irreversible.ts";
import { say, t } from "../language.ts";
import { SSH_OPTIONS } from "../servers/agent-runs.ts";
import { type BlockedRule, blockedOnSharedServer, judgeOnServer } from "../servers/rules.ts";
import type { AgentStatus } from "./agents.ts";
import { maskSecrets } from "./secrets.ts";
import { isRecord, sentMark } from "./sessions.ts";

/** 말을 받을 세션. */
export type TurnTarget = Pick<AgentStatus, "id" | "tool" | "place" | "server" | "cwd" | "state" | "project"> & {
	/** 아직 없는 세션: cwd에서 새로 켠다. Codex는 켠 뒤에 id가 정해진다 */
	isNew?: boolean;
};

/** 도는 동안 화면에 보일 줄. */
export interface TurnLine {
	kind: "say" | "tool" | "error";
	text: string;
}

/** 연구원님께 묻는 것. 첫 선택지는 늘 하지 않는 쪽이다. */
export interface TurnAsk {
	id: string;
	title: string;
	options: string[];
}

/** 보낸 말 하나의 지금 모습. */
export interface TurnView {
	/** 화면에서 고른 세션 */
	agentId: string;
	/** 목록에 아직 없는 세션이면 화면이 이것으로 어디의 것인지 보인다 */
	target: TurnTarget;
	request: string;
	state: "running" | "done" | "stopped" | "failed";
	lines: TurnLine[];
	asks: TurnAsk[];
	error: string | undefined;
	/** 끝난 답이 세션 목록에 없을 때 (서버에서 다시 가져오지 못함) */
	onlyHere: boolean;
	/** 켜져 있는 세션에 넣었다. 답과 허락은 그 세션에서 한다 */
	delivered: boolean;
}

/** 그 세션을 다시 읽는다. 서버면 새로 가져온다. 가져오지 못하면 던진다. */
export type Reread = () => Promise<TurnTarget | undefined>;

/** 그 세션이 있는 곳에서 명령을 켠다. command[0]은 claude, codex, python3. */
export type Launch = (target: TurnTarget, command: string[]) => ChildProcessWithoutNullStreams;

export interface TurnOptions {
	target: TurnTarget;
	text: string;
	reread: Reread;
	launch: Launch;
	sharedServers: () => string[];
}

const MAX_LINES = 40;
const MAX_CHARS = 4000;
const TOOL_CHARS = 200;

// 카드의 선택지는 한국어로 주고받고, 화면(ask-card.ts)이 보일 때 옮긴다
const DENY = "실행하지 않음";
const ALLOW = "실행";
const ALLOW_ALL = "이번 답 동안 모두 허락";
export const SKIP = "답하지 않음";

// 멈추라는 말을 듣지 않거나, 답을 마치고도 꺼지지 않으면 끈다
const STOP_MS = 5000;

/** 보낸 말 하나. begin()을 불러야 시작한다. */
export abstract class AgentTurn {
	readonly view: TurnView;
	protected target: TurnTarget;
	protected readonly text: string;
	protected child: ChildProcessWithoutNullStreams | undefined;
	protected stopping = false;
	private readonly reread: Reread;
	private readonly launch: Launch;
	private readonly sharedServers: () => string[];
	private readonly waiting = new Map<string, { requestId: string; resolve: (choice: string | undefined) => void }>();
	private closed: Promise<unknown> = Promise.resolve();
	private allowAll = false;
	/** 답을 다 받았다 (꺼지는 것은 오류가 아니다) */
	private ended = false;
	private stderr = "";

	constructor({ target, text, reread, launch, sharedServers }: TurnOptions) {
		this.target = target;
		this.text = text;
		this.reread = reread;
		this.launch = launch;
		this.sharedServers = sharedServers;
		this.view = {
			agentId: target.id,
			target,
			request: shown(text),
			state: "running",
			lines: [],
			asks: [],
			error: undefined,
			onlyHere: false,
			delivered: false,
		};
	}

	/** 서버를 묻고 난 뒤의 일: 세션에 말을 보낸다. */
	protected abstract start(): void;
	/** 도는 답을 멈추라고 말한다. */
	protected abstract interrupt(): void;
	/** 서버 승인 카드의 첫 문장: 무엇을 켜고, 어떤 규칙이 걸리는지. */
	protected abstract serverNotice(alias: string): string;

	begin(): void {
		if (this.target.server === undefined) this.start();
		else void this.startOnServer(this.target.server.alias);
	}

	/** 공유 서버에서 켜는 것은 매번 승인 (docs/servers.md 3장). 승인하기 전에는 접속하지 않는다. */
	private async startOnServer(alias: string): Promise<void> {
		const title = t`${this.serverNotice(alias)}\n\n폴더: ${this.target.cwd}\n보낼 말: ${this.text}\n\n보낼까요?`;
		if ((await this.ask("", title, ["보내지 않음", "보내기"])) !== "보내기") return this.finish("stopped");
		try {
			// 카드를 보는 동안 켜지거나 꺼졌을 수 있다
			const now = await this.reread();
			if (now === undefined) return this.finish("failed", t`서버에서 이 세션을 찾지 못했습니다`);
			if ((now.state === "closed") !== (this.target.state === "closed"))
				return this.finish("failed", t`그사이 세션이 켜지거나 꺼졌습니다. 다시 보내 주세요`);
			this.target = now;
		} catch (error) {
			return this.finish("failed", error instanceof Error ? error.message : String(error));
		}
		if (this.stopping) return this.finish("stopped");
		this.start();
	}

	answer(askId: string, choice: string): boolean {
		const ask = this.waiting.get(askId);
		if (ask === undefined || !this.view.asks.some(({ id, options }) => id === askId && options.includes(choice)))
			return false;
		this.settle(askId, choice);
		return true;
	}

	stop(): void {
		if (this.view.state !== "running" || this.stopping) return;
		this.stopping = true;
		this.interrupt();
		for (const id of [...this.waiting.keys()]) this.settle(id, undefined);
		this.killLater();
	}

	private killLater(): void {
		setTimeout(() => this.child?.kill(), STOP_MS).unref();
	}

	/** 그 세션이 있는 곳에서 명령을 켠다. 출력의 줄마다 onLine, 꺼지면 onClose (없으면 답하지 않고 꺼진 것). */
	protected open(command: string[], onLine: (line: string) => void, onClose?: (code: number | null) => void): void {
		const child = this.launch(this.target, command);
		this.child = child;
		this.closed = new Promise((resolve) => child.on("close", resolve));
		child.on("error", (error: NodeJS.ErrnoException) =>
			this.finish(
				"failed",
				error.code === "ENOENT" ? t`${command[0]} 명령이나 작업 폴더를 찾지 못했습니다` : error.message,
			),
		);
		child.on("close", (code) => {
			if (this.ended) return;
			if (onClose !== undefined && code === 0) onClose(code);
			else
				this.finish(
					this.stopping ? "stopped" : "failed",
					shown(this.stderr) || t`${command[0]}가 답하지 않고 꺼졌습니다`,
				);
		});
		// 꺼진 뒤에 쓰면 나는 오류. 까닭은 close에서 적는다
		child.stdin.on("error", () => {});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			this.stderr = (this.stderr + chunk).slice(-MAX_CHARS);
		});
		createInterface({ input: child.stdout }).on("line", onLine);
	}

	protected write(message: object): void {
		if (this.child?.stdin.writable) this.child.stdin.write(`${JSON.stringify(message)}\n`);
	}

	protected finish(state: "done" | "stopped" | "failed", error?: string): void {
		if (this.view.state !== "running") return;
		this.view.state = state;
		this.view.error = state === "failed" ? error : undefined;
		for (const id of [...this.waiting.keys()]) this.settle(id, undefined);
		this.child?.stdin.end();
	}

	/** 답을 다 받았다. 서버의 답은 가져와야 목록에 보이므로, 가져온 뒤에 끝난 것으로 한다. */
	protected async end(state: "done" | "failed", why = ""): Promise<void> {
		this.ended = true;
		this.child?.stdin.end();
		this.killLater();
		if (this.target.server !== undefined) {
			// 꺼진 뒤에 가져와야 마지막 줄까지 있고, 열려 있는 세션으로 보이지 않는다
			await Promise.race([this.closed, new Promise((resolve) => setTimeout(resolve, STOP_MS).unref())]);
			await this.reread().catch(() => {
				this.view.onlyHere = true;
			});
		}
		this.finish(this.stopping ? "stopped" : state, shown(why));
	}

	protected addLine(kind: TurnLine["kind"], text: string): void {
		if (text.trim() !== "") this.view.lines = [...this.view.lines, { kind, text: shown(text) }].slice(-MAX_LINES);
	}

	/** Proctor의 규칙 (permissions.ts와 같음): 공유 서버에서 늘 막는 것은 block, 에이전트의 설정이 허락해도 매번 물을 것은 ask(까닭). */
	protected judge(
		tool: string,
		input: Record<string, unknown>,
		cwd: string,
	): { block: BlockedRule } | { ask: string } | undefined {
		const { command } = input;
		const servers = this.sharedServers();
		const found = typeof command === "string" ? classifyCommand(command, servers) : undefined;
		const { server } = this.target;
		if (server === undefined) {
			const blocked = typeof command === "string" ? blockedOnSharedServer(command, servers) : undefined;
			if (blocked !== undefined) return { block: blocked };
			return found === undefined ? undefined : { ask: t`되돌릴 수 없는 일입니다. ${found.reason}` };
		}
		const judged = judgeOnServer({ tool, input, cwd, homeDir: server.homeDir });
		if (judged === undefined || "block" in judged) return judged;
		return { ask: `${server.alias}: ${judged.ask}${found === undefined ? "" : `. ${found.reason}`}` };
	}

	/** 막았다고 화면에 적고, 에이전트에게 돌려줄 글을 준다. */
	protected blocked(rule: BlockedRule, what: string): string {
		this.addLine("error", t`공유 서버 규칙으로 막았습니다: ${say(rule.reason)}. ${what}`);
		return `NOT EXECUTED. A shared-server rule blocked it; approval cannot change this. ${rule.advice}`;
	}

	/** 실행해도 되는지 카드로 묻는다. reason이 있으면 "모두 허락"해도 다시 묻는다. */
	protected async allows(
		requestId: string,
		who: string,
		detail: string,
		reason: string | undefined,
	): Promise<boolean> {
		if (this.allowAll && reason === undefined) return true;
		const title = t`${reason ?? t`${who}가 허락을 묻습니다`}.\n\n${detail}\n\n실행할까요?`;
		const choice = await this.ask(requestId, title, reason === undefined ? [DENY, ALLOW_ALL, ALLOW] : [DENY, ALLOW]);
		if (choice === ALLOW_ALL) this.allowAll = true;
		return choice === ALLOW || choice === ALLOW_ALL;
	}

	/** 카드 하나. 멈추거나 취소되면 undefined. */
	protected ask(requestId: string, title: string, options: string[]): Promise<string | undefined> {
		if (this.view.state !== "running" || this.stopping) return Promise.resolve(undefined);
		const id = randomUUID();
		return new Promise((resolve) => {
			this.waiting.set(id, { requestId, resolve });
			this.view.asks = [...this.view.asks, { id, title, options }];
		});
	}

	/** 에이전트가 물음을 거두었다. */
	protected cancelAsk(cancelled: string): void {
		for (const [id, { requestId }] of [...this.waiting]) if (requestId === cancelled) this.settle(id, undefined);
	}

	private settle(id: string, choice: string | undefined): void {
		const ask = this.waiting.get(id);
		this.waiting.delete(id);
		this.view.asks = this.view.asks.filter((other) => other.id !== id);
		ask?.resolve(choice);
	}
}

/** /compact 같은 명령인가. /home/… 같은 경로로 시작하는 말은 아니다. */
export function isSlashCommand(text: string): boolean {
	return /^\/[\w:-]+(?:\s|$)/.test(text);
}

/** 어디서 보낸 말인지 앞에 적는다. 명령은 맨 앞에 있어야 해서 그대로 둔다. */
export function marked(text: string): string {
	return isSlashCommand(text) ? text : `${sentMark()}\n${text}`;
}

/** 도구가 하려는 일을 한 줄로. */
export function oneLine(value: unknown): string {
	const command = isRecord(value) ? (value.command ?? value.file_path) : value;
	const text = typeof command === "string" ? command : (JSON.stringify(command ?? value) ?? "");
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > TOOL_CHARS ? `${line.slice(0, TOOL_CHARS)}…` : line;
}

/** 화면에 보일 글: 비밀을 가리고 길이를 줄인다. */
export function shown(text: string): string {
	const masked = maskSecrets(text).trim();
	return masked.length > MAX_CHARS ? `${masked.slice(0, MAX_CHARS)}…` : masked;
}

/** 서버에서 돌릴 명령. ssh로 명령을 돌리면 ~/.local/bin과 nvm의 폴더가 PATH에 없는 서버가 있다. */
export function serverCommand(cwd: string, command: string[]): string {
	const paths =
		'PATH="$HOME/.local/bin:$PATH"; for bin in "$HOME"/.nvm/versions/node/*/bin; do PATH="$PATH:$bin"; done';
	const script = `${paths}; cd -- "$1" && shift && exec "$@"`;
	return ["bash", "-c", script, "proctor", cwd, ...command]
		.map((word) => `'${word.replaceAll("'", "'\\''")}'`)
		.join(" ");
}

/** 그 세션의 작업 폴더에서 명령을 켠다. WSL 세션이면 그 배포판 안에서. */
export function launchThere({ place, server, cwd }: TurnTarget, command: string[]): ChildProcessWithoutNullStreams {
	// Proctor의 토큰과, Claude Code 안에서 켰을 때의 표시는 넘기지 않는다
	const env = { ...process.env };
	for (const name of Object.keys(env))
		if (/^(?:(?:PROCTOR|GLADOS)_.*TOKEN|CLAUDECODE|CLAUDE_CODE_.*)$/i.test(name)) delete env[name];
	const options = { env, windowsHide: true };
	if (server !== undefined)
		return spawn(
			"ssh",
			[...SSH_OPTIONS, "-o", "ServerAliveInterval=30", "--", server.alias, serverCommand(cwd, command)],
			options,
		);
	if (place !== undefined) {
		// `wsl --cd`는 없는 폴더면 조용히 /에서 켠다. 안에서 cd하면 켜지 않는다. 로그인 셸이어야 ~/.local/bin이 보인다
		const script = 'cd -- "$1" && shift && exec "$@"';
		return spawn("wsl.exe", ["-d", place, "--exec", "bash", "-lc", script, "proctor", cwd, ...command], options);
	}
	const [name, ...args] = command;
	return spawn(localProgram(name), args, { ...options, cwd });
}

/** 이 컴퓨터에서 켤 프로그램. PATH에 없어도 늘 깔리는 자리에 있으면 그것. */
function localProgram(name: string): string {
	const installed = join(homedir(), ".local", "bin", process.platform === "win32" ? `${name}.exe` : name);
	if (existsSync(installed)) return installed;
	return (name === "codex" && process.platform === "win32" ? codexInApp() : undefined) ?? name;
}

let foundCodex: string | undefined;

/** Windows의 Codex 앱에 든 codex.exe. 앱이 새 판이 되면 폴더가 바뀌어 다시 찾는다. */
function codexInApp(): string | undefined {
	if (foundCodex !== undefined && existsSync(foundCodex)) return foundCodex;
	const script = "(Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation";
	try {
		const folder = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
			encoding: "utf8",
			windowsHide: true,
		}).trim();
		foundCodex = folder === "" ? undefined : join(folder, "app", "resources", "codex.exe");
	} catch {
		foundCodex = undefined;
	}
	return foundCodex;
}
