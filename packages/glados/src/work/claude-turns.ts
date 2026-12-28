// 연구원님이 웹에서 적은 말을 Claude Code 세션에 보내고, 답·도구·허락 요청을 받는다 (12-28 결정, docs/plan.md 4장 21번).
// 서버에서 켠 세션이면 승인을 받은 뒤 ssh로 접속해 거기서 켠다.
// 켜져 있는 세션에는 그 세션의 입력함(inbox socket, code.claude.com/docs/en/cross-session-messaging)에 넣는다. 답은 그 세션이 한다.
// 꺼진 세션이면 `claude -p --resume`을 켜고 답이 끝나면 닫는다. 표준 입출력의 JSON 줄로 말한다 (Claude Agent SDK와 같은 방식).
// GLaDOS의 모델은 이것을 부를 수 없다: 보내는 것은 연구원님이 화면에서 누를 때뿐이다.
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { classifyCommand } from "../irreversible.ts";
import { SSH_OPTIONS } from "../servers/agent-runs.ts";
import { type BlockedRule, blockedOnSharedServer, judgeOnServer } from "../servers/rules.ts";
import type { AgentStatus } from "./agents.ts";
import { maskSecrets } from "./secrets.ts";
import { isRecord, parts, SENT_MARK } from "./sessions.ts";

/** 말을 받을 세션. */
export type TurnTarget = Pick<AgentStatus, "id" | "tool" | "place" | "server" | "cwd" | "state">;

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

/** 보내지 못한 까닭. */
export type SendProblem = "not claude" | "already running";

/** 그 세션을 다시 읽는다. 서버면 새로 가져온다. 가져오지 못하면 던진다. */
export type Reread = () => Promise<TurnTarget | undefined>;

/** 그 세션이 있는 곳에서 명령을 켠다. command[0]은 claude나 python3. */
export type Launch = (target: TurnTarget, command: string[]) => ChildProcessWithoutNullStreams;

const MAX_LINES = 40;
const MAX_CHARS = 4000;
const TOOL_CHARS = 200;
// 끝난 것은 이만큼만 기억한다
const MAX_TURNS = 20;

/** 보낸 말들. 세션 하나에는 한 번에 하나만 돈다. */
export class ClaudeTurns {
	private turns: ClaudeTurn[] = [];
	private readonly launch: Launch;
	private readonly sharedServers: () => string[];

	constructor(sharedServers: () => string[], launch: Launch = launchThere) {
		this.sharedServers = sharedServers;
		this.launch = launch;
	}

	/** 말을 보낸다. 보내지 못하면 까닭. */
	send(target: TurnTarget, text: string, reread: Reread = async () => target): SendProblem | undefined {
		if (target.tool !== "Claude Code") return "not claude";
		if (this.runningOn(target.id) !== undefined) return "already running";
		// 같은 세션의 앞 말은 기록에 있다
		this.turns = this.turns.filter(({ view }) => view.agentId !== target.id);
		this.turns = [
			...this.turns,
			new ClaudeTurn({ target, text, reread, launch: this.launch, sharedServers: this.sharedServers }),
		].filter((turn, index, all) => turn.view.state === "running" || index >= all.length - MAX_TURNS);
		return undefined;
	}

	/** 허락 카드의 답. 기다리던 것이 없으면 false. */
	answer(askId: string, choice: string): boolean {
		return this.turns.some((turn) => turn.answer(askId, choice));
	}

	/** 그 세션에서 도는 일을 멈춘다. */
	stop(agentId: string): boolean {
		const turn = this.runningOn(agentId);
		turn?.stop();
		return turn !== undefined;
	}

	list(): TurnView[] {
		return this.turns.map((turn) => turn.view);
	}

	dispose(): void {
		for (const turn of this.turns) turn.stop();
	}

	private runningOn(id: string): ClaudeTurn | undefined {
		return this.turns.find(({ view }) => view.state === "running" && view.agentId === id);
	}
}

const DENY = "실행하지 않음";
const ALLOW = "실행";
const ALLOW_ALL = "이번 답 동안 모두 허락";
const SKIP = "답하지 않음";

// 멈추라는 말을 듣지 않으면 끈다
const STOP_MS = 5000;

class ClaudeTurn {
	readonly view: TurnView;
	private child: ChildProcessWithoutNullStreams | undefined;
	private closed: Promise<unknown> = Promise.resolve();
	private target: TurnTarget;
	private readonly text: string;
	private readonly reread: Reread;
	private readonly launch: Launch;
	private readonly sharedServers: () => string[];
	private readonly waiting = new Map<string, { requestId: string; resolve: (choice: string | undefined) => void }>();
	/** 되돌릴 수 없어 GLaDOS가 묻게 한 도구 호출과 그 까닭. "모두 허락"해도 다시 묻는다 */
	private readonly irreversible = new Map<string, string>();
	private allowAll = false;
	private stopping = false;
	/** 답을 다 받았다 (꺼지는 것은 오류가 아니다) */
	private ended = false;
	private stderr = "";

	constructor(options: {
		target: TurnTarget;
		text: string;
		reread: Reread;
		launch: Launch;
		sharedServers: () => string[];
	}) {
		const { target, text } = options;
		this.target = target;
		this.text = text;
		this.reread = options.reread;
		this.launch = options.launch;
		this.sharedServers = options.sharedServers;
		this.view = {
			agentId: target.id,
			request: shown(text),
			state: "running",
			lines: [],
			asks: [],
			error: undefined,
			onlyHere: false,
			delivered: false,
		};
		if (target.server === undefined) this.start();
		else void this.startOnServer(target.server.alias);
	}

	/** 공유 서버에서 켜는 것은 매번 승인 (docs/servers.md 3장). 승인하기 전에는 접속하지 않는다. */
	private async startOnServer(alias: string): Promise<void> {
		const what =
			this.target.state === "closed"
				? `공유 서버 ${alias}에 접속해 이 세션을 다시 켭니다.`
				: `공유 서버 ${alias}에 접속해, 켜져 있는 세션에 보냅니다. 그 뒤의 허락은 그 세션의 창에서 하고, GLaDOS의 서버 규칙은 걸리지 않습니다.`;
		const title = `${what}\n\n폴더: ${this.target.cwd}\n보낼 말: ${this.text}\n\n보낼까요?`;
		if ((await this.ask("", title, ["보내지 않음", "보내기"])) !== "보내기") return this.finish("stopped");
		try {
			// 카드를 보는 동안 열리거나 닫혔을 수 있다
			const now = await this.reread();
			if (now === undefined) return this.finish("failed", "서버에서 이 세션을 찾지 못했습니다");
			if ((now.state === "closed") !== (this.target.state === "closed"))
				return this.finish("failed", "그사이 세션이 켜지거나 꺼졌습니다. 다시 보내 주세요");
			this.target = now;
		} catch (error) {
			return this.finish("failed", error instanceof Error ? error.message : String(error));
		}
		if (this.stopping) return this.finish("stopped");
		this.start();
	}

	private start(): void {
		const { target } = this;
		// 켜져 있는 세션을 또 켜면 두 프로그램이 한 기록에 함께 써서 대화가 엉킨다
		if (target.state !== "closed") {
			this.deliver();
			return;
		}
		const child = this.launch(target, [
			"claude",
			"-p",
			"--input-format",
			"stream-json",
			"--output-format",
			"stream-json",
			"--verbose",
			"--permission-prompt-tool",
			"stdio",
			"--resume",
			target.id,
			// 서버의 Claude 설정이 묻지 않게 되어 있어도 승인 규칙이 걸리게
			...(target.server === undefined ? [] : ["--permission-mode", "default"]),
		]);
		this.child = child;
		child.on("error", (error: NodeJS.ErrnoException) =>
			this.finish("failed", error.code === "ENOENT" ? "claude 명령이나 작업 폴더를 찾지 못했습니다" : error.message),
		);
		this.closed = new Promise((resolve) => child.on("close", resolve));
		child.on("close", () => {
			if (!this.ended)
				this.finish(this.stopping ? "stopped" : "failed", shown(this.stderr) || "Claude가 답하지 않고 꺼졌습니다");
		});
		// 꺼진 뒤에 쓰면 나는 오류. 까닭은 close에서 적는다
		child.stdin.on("error", () => {});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			this.stderr = (this.stderr + chunk).slice(-MAX_CHARS);
		});
		createInterface({ input: child.stdout }).on("line", (line) => this.read(line));
		this.write({
			type: "control_request",
			request_id: randomUUID(),
			request: { subtype: "initialize", hooks: { PreToolUse: [{ matcher: "*", hookCallbackIds: ["gate"] }] } },
		});
		this.write({
			type: "user",
			message: { role: "user", content: marked(this.text) },
			parent_tool_use_id: null,
			session_id: "",
		});
	}

	/** 켜져 있는 세션의 입력함에 넣는다. */
	private deliver(): void {
		const problem = undeliverable(this.target, this.text);
		if (problem !== undefined) {
			this.finish("failed", problem);
			return;
		}
		const child = this.launch(this.target, ["python3", "-I", "-", this.target.id]);
		this.child = child;
		child.on("error", (error) => this.finish("failed", error.message));
		child.on("close", (code) => {
			if (code !== 0)
				return this.finish(this.stopping ? "stopped" : "failed", shown(this.stderr) || "보내지 못했습니다");
			this.view.delivered = true;
			void this.end("done", "");
		});
		child.stdin.on("error", () => {});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			this.stderr = (this.stderr + chunk).slice(-MAX_CHARS);
		});
		child.stdin.end(deliverScript(marked(this.text)));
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
		this.write({ type: "control_request", request_id: randomUUID(), request: { subtype: "interrupt" } });
		for (const id of [...this.waiting.keys()]) this.settle(id, undefined);
		setTimeout(() => this.child?.kill(), STOP_MS).unref();
	}

	private write(message: object): void {
		if (this.child?.stdin.writable) this.child.stdin.write(`${JSON.stringify(message)}\n`);
	}

	private finish(state: "done" | "stopped" | "failed", error?: string): void {
		if (this.view.state !== "running") return;
		this.view.state = state;
		this.view.error = state === "failed" ? error : undefined;
		for (const id of [...this.waiting.keys()]) this.settle(id, undefined);
		this.child?.stdin.end();
	}

	/** 서버의 답은 가져와야 목록에 보인다. 가져온 뒤에 끝난 것으로 한다. */
	private async end(state: "done" | "stopped" | "failed", why: string): Promise<void> {
		this.child?.stdin.end();
		this.ended = true;
		if (this.target.server !== undefined) {
			// 꺼진 뒤에 가져와야 마지막 줄까지 있고, 열려 있는 세션으로 보이지 않는다
			await Promise.race([this.closed, new Promise((resolve) => setTimeout(resolve, STOP_MS).unref())]);
			await this.reread().catch(() => {
				this.view.onlyHere = true;
			});
		}
		this.finish(state, why);
	}

	private read(line: string): void {
		let message: unknown;
		try {
			message = JSON.parse(line);
		} catch {
			return;
		}
		if (!isRecord(message)) return;
		if (message.type === "control_request") void this.control(message);
		if (message.type === "control_cancel_request")
			for (const [id, { requestId }] of [...this.waiting])
				if (requestId === message.request_id) this.settle(id, undefined);
		if (message.type === "result") {
			const failed = message.is_error === true || message.subtype !== "success";
			const why = typeof message.result === "string" ? message.result : String(message.subtype);
			void this.end(this.stopping ? "stopped" : failed ? "failed" : "done", shown(why));
		}
		// 하위 에이전트의 말은 빼고, 세션이 직접 한 것만
		if (message.parent_tool_use_id != null || !isRecord(message.message)) return;
		for (const part of parts(message.message.content)) {
			if (message.type === "assistant" && part.type === "text" && typeof part.text === "string")
				this.addLine("say", part.text);
			if (message.type === "assistant" && part.type === "tool_use")
				this.addLine("tool", `${String(part.name)} · ${oneLine(part.input)}`);
			if (message.type === "user" && part.type === "tool_result" && part.is_error === true)
				this.addLine("error", oneLine(part.content));
		}
	}

	private addLine(kind: TurnLine["kind"], text: string): void {
		if (text.trim() !== "") this.view.lines = [...this.view.lines, { kind, text: shown(text) }].slice(-MAX_LINES);
	}

	/** Claude가 묻는 것: 도구를 쓰기 전의 규칙 확인(gate)과 허락. */
	private async control(message: Record<string, unknown>): Promise<void> {
		const { request_id: requestId, request } = message;
		if (typeof requestId !== "string" || !isRecord(request)) return;
		let response: object;
		if (request.subtype === "hook_callback") response = this.gate(request.input);
		else if (request.subtype === "can_use_tool") response = await this.permit(requestId, request);
		else {
			const error = `unsupported: ${String(request.subtype)}`;
			return this.write({ type: "control_response", response: { subtype: "error", request_id: requestId, error } });
		}
		this.write({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
	}

	/** GLaDOS의 규칙 (permissions.ts와 같음): 공유 서버에서 늘 막는 것은 막고, 되돌릴 수 없는 것은 Claude 설정이 허락해도 묻는다. */
	private gate(input: unknown): object {
		if (!isRecord(input) || !isRecord(input.tool_input)) return {};
		const { command } = input.tool_input;
		const decide = (permissionDecision: "deny" | "ask", permissionDecisionReason: string) => ({
			hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason },
		});
		const block = (blocked: BlockedRule) => {
			this.addLine("error", `공유 서버 규칙으로 막았습니다: ${blocked.reason}. ${oneLine(input.tool_input)}`);
			return decide(
				"deny",
				`NOT EXECUTED. A shared-server rule blocked it; approval cannot change this. ${blocked.advice}`,
			);
		};
		const servers = this.sharedServers();
		const found = typeof command === "string" ? classifyCommand(command, servers) : undefined;
		const { server, cwd } = this.target;
		if (server !== undefined) {
			const judged = judgeOnServer({
				tool: String(input.tool_name),
				input: input.tool_input,
				cwd: typeof input.cwd === "string" ? input.cwd : cwd,
				homeDir: server.homeDir,
			});
			if (judged === undefined) return {};
			if ("block" in judged) return block(judged.block);
			this.irreversible.set(
				String(input.tool_use_id),
				found === undefined ? judged.ask : `${judged.ask}. ${found.reason}`,
			);
			return decide("ask", "shared server: needs approval every time");
		}
		if (typeof command !== "string") return {};
		const blocked = blockedOnSharedServer(command, servers);
		if (blocked !== undefined) return block(blocked);
		if (found === undefined) return {};
		this.irreversible.set(String(input.tool_use_id), found.reason);
		return decide("ask", `irreversible (${found.kind})`);
	}

	private async permit(requestId: string, request: Record<string, unknown>): Promise<object> {
		const input = isRecord(request.input) ? request.input : {};
		const allow = { behavior: "allow", updatedInput: input };
		const deny = {
			behavior: "deny",
			message: "NOT EXECUTED. The Researcher did not approve it. Do not try to do it another way.",
		};
		if (request.tool_name === "AskUserQuestion") return this.question(requestId, input);
		if (request.tool_name === "ExitPlanMode") {
			const plan = typeof input.plan === "string" ? input.plan : detailOf(input);
			return (await this.ask(requestId, `이 계획대로 할까요?\n\n${plan}`, ["승인하지 않음", "승인"])) === "승인"
				? allow
				: deny;
		}
		const reason = this.irreversible.get(String(request.tool_use_id));
		// Claude가 스스로 위험하다고 본 것도 "모두 허락"에 넣지 않는다
		const isRisky = reason !== undefined || request.decision_reason_type === "safetyCheck";
		if (this.allowAll && !isRisky) return allow;
		const head =
			reason === undefined
				? "Claude가 허락을 묻습니다"
				: this.target.server === undefined
					? `되돌릴 수 없는 일입니다. ${reason}`
					: `${this.target.server.alias}: ${reason}`;
		const choice = await this.ask(
			requestId,
			`${head}.\n\n${String(request.tool_name)}\n${detailOf(input)}\n\n실행할까요?`,
			isRisky ? [DENY, ALLOW] : [DENY, ALLOW_ALL, ALLOW],
		);
		if (choice === ALLOW_ALL) this.allowAll = true;
		return choice === ALLOW || choice === ALLOW_ALL ? allow : deny;
	}

	/** 고르기 질문을 하나씩 카드로. 하나라도 답하지 않으면 답하지 않은 것으로 돌려준다. */
	private async question(requestId: string, input: Record<string, unknown>): Promise<object> {
		const answers: Record<string, string> = {};
		for (const { question, options } of parts(input.questions)) {
			if (typeof question !== "string") continue;
			const choices = parts(options).filter(({ label }) => typeof label === "string");
			const details = choices.map(({ label, description }) => `- ${label}: ${description ?? ""}`).join("\n");
			const labels = choices.map(({ label }) => String(label));
			const choice = await this.ask(requestId, `${question}\n\n${details}`, [SKIP, ...labels]);
			if (choice === undefined || choice === SKIP)
				return {
					behavior: "deny",
					message: "The Researcher did not answer. Stop and wait for their next message.",
				};
			answers[question] = choice;
		}
		return { behavior: "allow", updatedInput: { ...input, answers } };
	}

	private ask(requestId: string, title: string, options: string[]): Promise<string | undefined> {
		if (this.view.state !== "running" || this.stopping) return Promise.resolve(undefined);
		const id = randomUUID();
		return new Promise((resolve) => {
			this.waiting.set(id, { requestId, resolve });
			this.view.asks = [...this.view.asks, { id, title, options }];
		});
	}

	private settle(id: string, choice: string | undefined): void {
		const ask = this.waiting.get(id);
		this.waiting.delete(id);
		this.view.asks = this.view.asks.filter((other) => other.id !== id);
		ask?.resolve(choice);
	}
}

/** /compact 같은 명령은 맨 앞에 있어야 해서 표시를 붙이지 않는다. */
function marked(text: string): string {
	return text.startsWith("/") ? text : `${SENT_MARK}\n${text}`;
}

/** 켜져 있는 이 세션에 보낼 수 없는 까닭. */
function undeliverable({ place, server }: TurnTarget, text: string): string | undefined {
	if (text.startsWith("/"))
		return "켜져 있는 세션에는 /로 시작하는 명령을 보낼 수 없습니다. 그 세션의 창에서 적어 주세요";
	// Windows의 입력함은 세션의 비밀 키가 있어야 열린다. 그 파일은 읽지 않는다
	return place === undefined && server === undefined && process.platform === "win32"
		? "Windows에서 켜져 있는 세션에는 보낼 수 없습니다. 그 창에서 직접 적거나, 세션을 닫고 보내 주세요"
		: undefined;
}

/** 켜져 있는 세션을 찾아 입력함에 한 줄 넣는 Python. 표준 입력으로 보내므로 셸의 따옴표를 걱정하지 않는다. */
function deliverScript(text: string): string {
	const line = `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;
	return `
import base64, glob, json, os, socket, sys
# 이름이 숫자인 .json만 연다 (.key는 비밀)
for path in glob.glob(os.path.expanduser("~/.claude/sessions/[0-9]*.json")):
    try:
        with open(path) as file:
            entry = json.load(file)
        if entry.get("sessionId") != sys.argv[1]:
            continue
        inbox = socket.socket(socket.AF_UNIX)
        inbox.settimeout(5)
        inbox.connect(entry["messagingSocketPath"])
    except (OSError, ValueError, KeyError):
        continue
    inbox.sendall(base64.b64decode("${Buffer.from(line).toString("base64")}"))
    inbox.shutdown(socket.SHUT_WR)
    sys.exit(0)
sys.exit("이 세션의 입력함을 찾지 못했습니다. 세션이 꺼졌거나 Claude Code가 2.1.224보다 옛 버전입니다")
`;
}

/** 허락 카드에 보일 내용: 무엇을 하는지 그대로 (명령, 파일 글). 줄이지 않는다. */
function detailOf(input: Record<string, unknown>): string {
	return Object.entries(input)
		.map(([name, value]) => {
			const text = typeof value === "string" ? value : JSON.stringify(value);
			return name === "command" ? text : `${name}: ${text}`;
		})
		.join("\n");
}

function oneLine(value: unknown): string {
	const command = isRecord(value) ? (value.command ?? value.file_path) : value;
	const text = typeof command === "string" ? command : (JSON.stringify(command ?? value) ?? "");
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > TOOL_CHARS ? `${line.slice(0, TOOL_CHARS)}…` : line;
}

function shown(text: string): string {
	const masked = maskSecrets(text).trim();
	return masked.length > MAX_CHARS ? `${masked.slice(0, MAX_CHARS)}…` : masked;
}

/** 서버에서 돌릴 명령. ssh로 명령을 돌리면 ~/.local/bin이 PATH에 없는 서버가 있다. */
export function serverCommand(cwd: string, command: string[]): string {
	const script = 'PATH="$HOME/.local/bin:$PATH"; cd -- "$1" && shift && exec "$@"';
	return ["bash", "-c", script, "glados", cwd, ...command]
		.map((word) => `'${word.replaceAll("'", "'\\''")}'`)
		.join(" ");
}

/** 그 세션의 작업 폴더에서 명령을 켠다. WSL 세션이면 그 배포판 안에서. */
function launchThere({ place, server, cwd }: TurnTarget, command: string[]): ChildProcessWithoutNullStreams {
	// GLaDOS의 토큰과, Claude Code 안에서 켰을 때의 표시는 넘기지 않는다
	const env = { ...process.env };
	for (const name of Object.keys(env))
		if (/^(?:GLADOS_.*TOKEN|CLAUDECODE|CLAUDE_CODE_.*)$/i.test(name)) delete env[name];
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
		return spawn("wsl.exe", ["-d", place, "--exec", "bash", "-lc", script, "glados", cwd, ...command], options);
	}
	const installed = join(homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");
	const [name, ...args] = command;
	return spawn(name === "claude" && existsSync(installed) ? installed : name, args, { ...options, cwd });
}
