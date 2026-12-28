// 세션에 말 보내기 시험: 진짜 claude와 codex 대신 같은 JSON 줄로 말하는 가짜를 켠다.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";
import { serverCommand, type TurnTarget, type TurnView } from "../src/work/agent-turn.ts";
import { AgentTurns } from "../src/work/agent-turns.ts";
import { unwrapShell } from "../src/work/codex-turn.ts";
import { replyHere } from "../src/work/sessions.ts";

// 받은 말의 줄마다 Bash 호출 하나: 규칙 확인(hook) → 막히지 않으면 허락 요청. 결과를 모아 답한다
const FAKE = `
const lines = require("node:readline").createInterface({ input: process.stdin });
const out = (message) => console.log(JSON.stringify(message));
const waiting = new Map();
let next = 0;
const ask = (request) => new Promise((resolve) => {
	const request_id = "r" + next++;
	waiting.set(request_id, resolve);
	out({ type: "control_request", request_id, request });
});
lines.on("line", async (line) => {
	const message = JSON.parse(line);
	if (message.type === "control_response") return waiting.get(message.response.request_id)(message.response.response);
	if (message.type === "control_request" && message.request.subtype === "interrupt")
		return out({ type: "result", subtype: "error_during_execution", is_error: true });
	if (message.type !== "user") return;
	out({ type: "system", subtype: "init", session_id: "old" });
	const said = [];
	for (const [index, text] of message.message.content.split("\\n").filter((text) => text !== "[Proctor에서 보냄]").entries()) {
		const tool_use_id = "t" + index;
		if (text.startsWith("?")) {
			const questions = [{ question: text, options: [{ label: "A" }, { label: "B" }] }];
			const reply = await ask({ subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions }, tool_use_id });
			said.push(JSON.stringify(reply.updatedInput?.answers));
			continue;
		}
		const input = { command: text };
		const gate = await ask({ subtype: "hook_callback", callback_id: "gate", input: { tool_name: "Bash", tool_input: input, tool_use_id } });
		if (gate.hookSpecificOutput?.permissionDecision === "deny") { said.push("blocked"); continue; }
		said.push((await ask({ subtype: "can_use_tool", tool_name: "Bash", input, tool_use_id })).behavior);
	}
	out({ type: "assistant", message: { content: [{ type: "text", text: said.join(" ") }] } });
	out({ type: "result", subtype: "success", is_error: false, result: "" });
});
lines.on("close", () => process.exit(0));
`;

// 입력함에 넣는 Python 대신: 받은 글에서 보낼 줄을 꺼내, "꺼짐"이면 실패한다
const INBOX = `
let script = "";
process.stdin.on("data", (chunk) => { script += chunk; }).on("end", () => {
	const line = JSON.parse(Buffer.from(/b64decode\\("([^"]+)"/.exec(script)[1], "base64").toString());
	if (line.type !== "user" || !line.message.content.startsWith("[Proctor에서 보냄]\\n")) process.exit(2);
	if (!line.message.content.endsWith(${JSON.stringify(replyHere())})) process.exit(3);
	if (line.message.content.includes("꺼짐")) { console.error("입력함 없음"); process.exit(1); }
});
`;

// codex app-server 대신: 줄마다 명령(+파일 만들기, -파일 지우기, ?질문) 하나를 묻는다
const CODEX = `
const lines = require("node:readline").createInterface({ input: process.stdin });
const out = (message) => console.log(JSON.stringify(message));
const waiting = new Map();
let next = 0;
let threadId;
const ask = (method, params) => new Promise((resolve) => {
	const id = "s" + next++;
	waiting.set(id, resolve);
	out({ id, method, params: { threadId, itemId: "i" + next, ...params } });
});
const finish = (status) => out({ method: "turn/completed", params: { threadId, turn: { id: "turn", status, error: null } } });
lines.on("line", async (line) => {
	const { id, method, params, result } = JSON.parse(line);
	if (method === undefined) return waiting.get(id)(result);
	if (id === undefined) return;
	if (method === "thread/resume") {
		threadId = params.threadId;
		if (params.approvalPolicy !== "untrusted") process.exit(2);
		if (threadId === "open") return out({ id, error: { code: -32600, message: "thread open already has an active writer" } });
		if (threadId === "gone") return out({ id, error: { code: -32600, message: "no rollout found" } });
	}
	if (method === "thread/start") {
		threadId = "made";
		return out({ id, result: { thread: { id: threadId } } });
	}
	out({ id, result: method === "turn/start" ? { turn: { id: "turn" } } : {} });
	if (method === "turn/interrupt") return finish("interrupted");
	if (method !== "turn/start") return;
	const said = [];
	for (const text of params.input[0].text.split("\\n").slice(1)) {
		if (text.startsWith("?")) {
			const questions = [{ id: "q", question: text, options: [{ label: "A" }, { label: "B" }] }];
			said.push(JSON.stringify((await ask("item/tool/requestUserInput", { questions })).answers));
		} else if (/^[+-]/.test(text)) {
			const changes = [{ path: text.slice(1), kind: { type: text[0] === "+" ? "add" : "delete" }, diff: "x" }];
			out({ method: "item/started", params: { threadId, item: { type: "fileChange", id: "i" + (next + 1), changes } } });
			said.push((await ask("item/fileChange/requestApproval", {})).decision);
		} else {
			const command = "/bin/bash -lc '" + text.replaceAll("'", "'\\\\''") + "'";
			said.push((await ask("item/commandExecution/requestApproval", { command, cwd: "." })).decision);
		}
	}
	out({ method: "item/completed", params: { threadId, item: { type: "agentMessage", id: "m", text: said.join(" ") } } });
	finish("completed");
});
lines.on("close", () => process.exit(0));
`;

const FAKES: Record<string, string> = { claude: FAKE, python3: INBOX, codex: CODEX };

const target: TurnTarget = {
	id: "old",
	tool: "Claude Code",
	place: undefined,
	server: undefined,
	cwd: ".",
	state: "closed",
	project: undefined,
};

function start(): { turns: AgentTurns; args: string[][] } {
	const args: string[][] = [];
	const turns = new AgentTurns(
		() => ["gpu1"],
		(_target, given) => {
			args.push(given);
			return spawn(process.execPath, ["-e", FAKES[given[0]], "--", ...given]);
		},
	);
	return { turns, args };
}

/** 보낸 말이 그 모습이 될 때까지 기다린다. */
async function until(turns: AgentTurns, ready: (view: TurnView) => boolean): Promise<TurnView> {
	for (let tries = 0; tries < 500; tries++) {
		const view = turns.list().at(-1);
		if (view !== undefined && ready(view)) return view;
		await new Promise((done) => setTimeout(done, 10));
	}
	throw new Error(`timed out: ${JSON.stringify(turns.list())}`);
}
const asking = (text: string) => (view: TurnView) => view.asks[0]?.title.includes(text) === true;
const ended = (view: TurnView) => view.state !== "running";

describe("AgentTurns", () => {
	it("asks before each command and still asks for irreversible ones after 'allow all'", async () => {
		const { turns, args } = start();
		assert.equal(turns.send(target, "ls\ncat a\nrm a\nssh gpu1 'kill 3'\nssh gpu1 'bash run_all.sh'"), true);
		assert.equal(turns.send(target, "또"), false);
		const [first] = (await until(turns, asking("ls"))).asks;
		assert.equal(turns.answer(first.id, "없는 답"), false);
		assert.equal(turns.answer(first.id, "이번 답 동안 모두 허락"), true);
		const [remove] = (await until(turns, asking("rm a"))).asks;
		assert.deepEqual(remove.options, ["실행하지 않음", "실행"]);
		turns.answer(remove.id, "실행하지 않음");
		const [run] = (await until(turns, asking("run_all.sh"))).asks;
		assert.match(run.title, /공유 서버 gpu1/);
		turns.answer(run.id, "실행");
		const view = await until(turns, ended);
		assert.equal(view.state, "done");
		assert.equal(view.lines.at(-1)?.text, "allow allow deny blocked allow");
		assert.ok(args[0].includes("--resume") && !args[0].includes("--fork-session"));
	});

	it("passes on the answer to a question", async () => {
		const { turns } = start();
		turns.send(target, "?어느 것");
		const [ask] = (await until(turns, asking("어느 것"))).asks;
		turns.answer(ask.id, "B");
		assert.equal((await until(turns, ended)).lines.at(-1)?.text, '{"?어느 것":"B"}');
	});

	it("puts the message into an open session instead of starting another one", async () => {
		const { turns, args } = start();
		const open: TurnTarget = { ...target, place: "Ubuntu", state: "idle" };
		turns.send(open, "이어서 해줘");
		const sent = await until(turns, ended);
		assert.deepEqual([sent.state, sent.delivered, args], ["done", true, [["python3", "-I", "-", "old"]]]);
		turns.send(open, "꺼짐");
		const failed = await until(turns, ended);
		assert.deepEqual([failed.state, failed.delivered, failed.error], ["failed", false, "입력함 없음"]);
		turns.send(open, "/compact");
		assert.match((await until(turns, ended)).error ?? "", /\/로 시작하는/);
		assert.equal(args.length, 2);
	});

	it("stops, and reports a claude that cannot start", async () => {
		const { turns } = start();
		turns.send(target, "ls");
		await until(turns, asking("ls"));
		assert.equal(turns.stop("old"), true);
		const stopped = await until(turns, ended);
		assert.deepEqual([stopped.state, stopped.asks], ["stopped", []]);

		const broken = new AgentTurns(
			() => [],
			() => spawn("no-such-claude-command"),
		);
		broken.send(target, "ls");
		assert.match((await until(broken, ended)).error ?? "", /찾지 못했습니다/);
	});

	const codex: TurnTarget = { ...target, tool: "Codex", state: "idle" };

	it("resumes a Codex session and applies the rules to what it asks", async () => {
		const { turns, args } = start();
		turns.send(codex, "ls\nrm a\nssh gpu1 'kill 3'\n+b.txt\n-c.txt\n?어느 것");
		const [remove] = (await until(turns, asking("rm a"))).asks;
		assert.deepEqual(remove.options, ["실행하지 않음", "실행"]);
		turns.answer(remove.id, "실행하지 않음");
		const [add] = (await until(turns, asking("b.txt"))).asks;
		assert.equal(add.options.length, 3);
		turns.answer(add.id, "이번 답 동안 모두 허락");
		const [erase] = (await until(turns, asking("c.txt"))).asks;
		assert.match(erase.title, /지웁니다/);
		turns.answer(erase.id, "실행");
		turns.answer((await until(turns, asking("어느 것"))).asks[0].id, "B");
		const view = await until(turns, ended);
		assert.deepEqual([view.state, view.delivered, view.error], ["done", false, undefined]);
		assert.equal(view.lines.at(-1)?.text, 'accept decline decline accept accept {"q":{"answers":["B"]}}');
		assert.deepEqual(args, [["codex", "app-server"]]);
	});

	it("queues for a Codex session that is open elsewhere, and reports other failures", async () => {
		const { turns } = start();
		turns.send({ ...codex, id: "open" }, "이어서");
		const queued = await until(turns, ended);
		assert.deepEqual([queued.state, queued.delivered], ["done", true]);
		turns.send({ ...codex, id: "gone" }, "이어서");
		const gone = await until(turns, (view) => view.agentId === "gone" && ended(view));
		assert.deepEqual([gone.state, gone.error], ["failed", "no rollout found"]);
	});

	it("starts a new session in a folder", async () => {
		const { turns, args } = start();
		turns.send({ ...target, id: "new-id", isNew: true }, "?어느 것");
		turns.answer((await until(turns, asking("어느 것"))).asks[0].id, "A");
		assert.equal((await until(turns, ended)).state, "done");
		assert.equal(args[0][args[0].indexOf("--session-id") + 1], "new-id");
		assert.ok(!args[0].includes("--resume"));
		turns.send({ ...codex, id: "temporary", state: "closed", isNew: true }, "?어느 것");
		turns.answer((await until(turns, asking("어느 것"))).asks[0].id, "A");
		const made = await until(turns, ended);
		assert.deepEqual([made.state, made.agentId, turns.list().length], ["done", "made", 1]);
	});

	it("stops a Codex answer", async () => {
		const { turns } = start();
		turns.send(codex, "rm a");
		await until(turns, asking("rm a"));
		turns.stop("old");
		assert.equal((await until(turns, ended)).state, "stopped");
	});

	it("looks inside the shell Codex wraps commands in", () => {
		assert.equal(unwrapShell("/bin/bash -lc 'rm a'"), "rm a");
		assert.equal(unwrapShell(`/bin/zsh -lc "echo \\"a\\" && rm b"`), 'echo "a" && rm b');
		assert.equal(unwrapShell(`"C:\\Program Files\\pwsh.exe" -Command 'Remove-Item a'`), "Remove-Item a");
		assert.equal(unwrapShell("git push"), "git push");
	});

	const onServer: TurnTarget = {
		...target,
		server: { alias: "gpu1", checked: "", homeDir: "/home/me" },
		cwd: "/home/me/eeg",
	};

	it("connects to a server only after approval, and applies the shared-server rules there", async () => {
		const { turns, args } = start();
		let reads = 0;
		const reread = async () => {
			reads++;
			return onServer;
		};
		turns.send(onServer, "ls\nkill 3\nbash run_all.sh", reread);
		const [open] = (await until(turns, asking("접속해"))).asks;
		assert.deepEqual([args.length, reads, open.options], [0, 0, ["보내지 않음", "보내기"]]);
		turns.answer(open.id, "보내기");
		const [list] = (await until(turns, asking("ls"))).asks;
		turns.answer(list.id, "이번 답 동안 모두 허락");
		const [run] = (await until(turns, asking("run_all.sh"))).asks;
		assert.deepEqual(run.options, ["실행하지 않음", "실행"]);
		turns.answer(run.id, "실행");
		const view = await until(turns, ended);
		assert.deepEqual([view.state, view.onlyHere, reads], ["done", false, 2]);
		assert.equal(view.lines.at(-1)?.text, "allow blocked allow");
		assert.equal(args[0][args[0].indexOf("--permission-mode") + 1], "default");
	});

	it("does not connect when refused or unreachable, and keeps an answer it could not fetch", async () => {
		const { turns, args } = start();
		turns.send(onServer, "ls");
		turns.answer((await until(turns, asking("접속해"))).asks[0].id, "보내지 않음");
		assert.equal((await until(turns, ended)).state, "stopped");
		turns.send(onServer, "ls", () => Promise.reject(new Error("연결되지 않습니다")));
		turns.answer((await until(turns, asking("접속해"))).asks[0].id, "보내기");
		assert.equal((await until(turns, ended)).error, "연결되지 않습니다");
		// 카드를 보는 동안 세션이 켜졌다
		turns.send(onServer, "ls", async () => ({ ...onServer, state: "idle" }));
		turns.answer((await until(turns, asking("접속해"))).asks[0].id, "보내기");
		assert.match((await until(turns, ended)).error ?? "", /다시 보내/);
		assert.equal(args.length, 0);

		let reads = 0;
		turns.send(onServer, "", async () => {
			if (++reads > 1) throw new Error("끊김");
			return onServer;
		});
		turns.answer((await until(turns, asking("접속해"))).asks[0].id, "보내기");
		const [empty] = (await until(turns, (view) => view.asks[0]?.title.includes("Bash") === true)).asks;
		turns.answer(empty.id, "실행하지 않음");
		const view = await until(turns, ended);
		assert.deepEqual([view.state, view.onlyHere], ["done", true]);
	});

	it("quotes the folder and arguments for the server's shell", () => {
		const command = serverCommand("/home/me/it's", ["--name", "a $(b) 가"]);
		assert.ok(command.endsWith(`'proctor' '/home/me/it'\\''s' '--name' 'a $(b) 가'`), command);
	});
});
