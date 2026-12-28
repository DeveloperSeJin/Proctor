// 에이전트 칸 시험: 임시 홈의 세션 기록에서 상태·마지막 요청·답을 맞게 뽑는지, 꺼진 세션과 .key 파일을 다루는 법.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	agentChoices,
	agentState,
	describeAgents,
	findAgent,
	listAgents,
	newSessionAt,
	readTail,
} from "../src/work/agents.ts";
import { workHome } from "../src/work/homes.ts";
import { digestClaude, humanPrompt, replyHere } from "../src/work/sessions.ts";

const AT = "2026-12-27T06:00:00.000Z";
const lines = (...entries: object[]) => entries.map((entry) => JSON.stringify(entry)).join("\n");
const user = (content: unknown, more: object = {}) => ({
	type: "user",
	timestamp: AT,
	cwd: "/home/r/eeg",
	gitBranch: "main",
	origin: { kind: "human" },
	message: { content },
	...more,
});
const assistant = (...content: object[]) => ({
	type: "assistant",
	timestamp: AT,
	cwd: "/home/r/eeg",
	message: { content },
});
const say = (text: string) => assistant({ type: "text", text });
const queued = (prompt: string, kind: string) => ({
	type: "attachment",
	timestamp: AT,
	cwd: "/home/r/eeg",
	attachment: { type: "queued_command", prompt, origin: { kind } },
});

describe("readTail", () => {
	it("keeps the last request and what was said after it", () => {
		const talk = readTail(
			`잘린 줄"}\n${lines(user("첫 일"), say("첫 답"), user("둘째 일"), say("중간"), user("알림", { origin: { kind: "task-notification" } }), say("BLEU 17.7, OPENAI_API_KEY=abcdef123456"), { ...say("하위 에이전트"), isSidechain: true })}`,
		);
		assert.deepEqual(
			[talk.requests, talk.answer, talk.branch],
			[["첫 일", "둘째 일"], "BLEU 17.7, OPENAI_API_KEY=[가림]", "main"],
		);
		assert.equal(readTail(lines(user("일"), say("답"), user("새 일"))).answer, undefined);
	});

	it("counts messages sent while the agent was working, but not notifications", () => {
		const text = lines(
			user("첫 일"),
			say("답"),
			queued("그리고 이것도", "human"),
			queued("끝남", "task-notification"),
		);
		assert.equal(readTail(text).requests.at(-1), "그리고 이것도");
		assert.deepEqual(digestClaude(text, "f", "2026-12-27")?.prompts, ["첫 일", "그리고 이것도"]);
	});

	it("drops context the app added around the request", () => {
		const context = '<artifact-view-context artifact="a1">\n{"tab":"x"}\n</artifact-view-context>\n';
		const command =
			"<command-name>/goal</command-name>\n <command-message>goal</command-message>\n <command-args>끝까지</command-args>";
		const summary = user("요약", { origin: undefined, isCompactSummary: true });
		const text = lines(user(`${context}그림 <b>8</b> 고쳐`), user(context), user(command), summary);
		assert.deepEqual(readTail(text).requests, ["그림 <b>8</b> 고쳐", "/goal 끝까지"]);
	});

	it("finds the command that is still running", () => {
		const call = (answer: string, id: string, command: string, timestamp = AT) => ({
			...assistant(),
			timestamp,
			message: { id: answer, content: [{ type: "tool_use", id, name: "Bash", input: { command } }] },
		});
		const done = (id: string) =>
			user([{ type: "tool_result", tool_use_id: id, content: "ok" }], { origin: undefined });
		const LATER = "2026-12-27T06:01:00.000Z";
		const both = [user("일"), call("m1", "a", "ls"), call("m1", "b", "API_KEY=abcdef123456 sleep 600", LATER)];
		assert.deepEqual(readTail(lines(...both, done("a"), queued("어디까지?", "human"))).doing, {
			tool: "Bash",
			text: "API_KEY=[가림] sleep 600",
			since: LATER,
		});
		assert.equal(readTail(lines(...both, done("a"), done("b"))).doing, undefined);
		// 중단되어 결과가 없는 것은 다음 답이 시작되면 끝난 것이다
		assert.equal(readTail(lines(...both, call("m2", "c", "pwd"), done("c"))).doing, undefined);
	});

	it("shows a question until it is answered", () => {
		const ask = assistant({
			type: "tool_use",
			id: "t1",
			name: "AskUserQuestion",
			input: { questions: [{ question: "어느 seed로 할까요?" }] },
		});
		const waiting = readTail(lines(user("일"), ask));
		assert.equal(waiting.question, "어느 seed로 할까요?");
		assert.equal(agentState("busy", waiting), "asking");
		assert.equal(agentState(undefined, waiting), "closed");
		const answered = readTail(
			lines(user("일"), ask, user([{ type: "tool_result", tool_use_id: "t1", content: "1" }])),
		);
		assert.equal(answered.question, undefined);
		assert.equal(agentState("busy", answered), "working");
		assert.equal(agentState("idle", answered), "idle");
	});
});

describe("listAgents", () => {
	it("puts open and recently closed sessions under their project", async () => {
		const root = await mkdtemp(join(tmpdir(), "proctor-agents-"));
		const vault = join(root, "vault");
		await mkdir(join(vault, "10_Projects", "EEG"), { recursive: true });
		await writeFile(
			join(vault, "10_Projects", "EEG", "_project.md"),
			"---\ncode: [/home/r/eeg, /home/r/paper, D:/eeg]\n---\n",
		);
		const projects = join(root, ".claude", "projects", "x");
		await mkdir(projects, { recursive: true });
		await writeFile(join(projects, "open.jsonl"), lines(user("큰 일"), say("x".repeat(600_000)), say("끝")));
		await writeFile(
			join(projects, "gone.jsonl"),
			lines(user("논문", { cwd: "/home/r/paper/tex" }), { ...say("초안"), cwd: "/home/r/paper/tex" }),
		);
		await writeFile(
			join(projects, "else.jsonl"),
			lines(user("딴 일", { cwd: "/home/r/other" }), { ...say("답"), cwd: "/home/r/other" }),
		);
		await writeFile(join(projects, "empty.jsonl"), lines({ type: "ai-title", aiTitle: "빈 것" }));
		const sessions = join(root, ".claude", "sessions");
		await mkdir(sessions);
		// 진짜 살아 있는 프로세스가 필요해 이 시험의 pid를 쓴다. 리눅스는 시작 시각도 맞아야 한다
		const procStart = process.platform === "linux" ? await ownStart() : "1";
		await writeFile(
			join(sessions, `${process.pid}.json`),
			JSON.stringify({ pid: process.pid, procStart, sessionId: "open", cwd: "/home/r/eeg", status: "busy" }),
		);
		await writeFile(
			join(sessions, "4194999.json"),
			JSON.stringify({ pid: 4194999, procStart: "1", sessionId: "gone", status: "busy" }),
		);
		await mkdir(join(sessions, "1.secret.key"));
		const list = await listAgents({
			vaultRoot: vault,
			homes: [workHome(root), workHome(join(root, "none"))],
			servers: [],
			now: new Date(),
		});
		assert.deepEqual(
			list.agents
				.map((agent) => [agent.id, agent.state, agent.project, agent.requests, agent.title, agent.answer])
				.sort(),
			[
				["else", "closed", undefined, ["딴 일"], "딴 일", "답"],
				["gone", "closed", "EEG", ["논문"], "논문", "초안"],
				["open", "working", "EEG", ["큰 일"], "큰 일", "끝"],
			],
		);
		assert.equal(list.agents[0].id, "open");
		const week = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
		await utimes(join(projects, "gone.jsonl"), week, week);
		const options = {
			vaultRoot: vault,
			homes: [{ ...workHome(root), homeDir: "/home/r" }],
			servers: [],
			now: new Date(),
		};
		assert.ok(!(await listAgents(options)).agents.some((agent) => agent.id === "gone"));
		assert.equal((await findAgent("gone", options))?.cwd, "/home/r/paper/tex");
		assert.equal(await findAgent("none", options), undefined);
		const choices = await agentChoices(options, { place: "", tool: "Claude Code" });
		assert.deepEqual(choices.sessions.map((agent) => agent.id).sort(), ["else", "gone", "open"]);
		assert.deepEqual(choices.folders.map(({ cwd, project }) => [cwd, project]).sort(), [
			["/home/r/eeg", "EEG"],
			["/home/r/other", undefined],
			["/home/r/paper", "EEG"],
			["/home/r/paper/tex", "EEG"],
		]);
		const typed = (path: string) => newSessionAt(options, { place: "", tool: "Codex" }, path);
		assert.deepEqual(
			[(await typed(" ~/eeg/new/ "))?.cwd, (await typed("~/eeg/new"))?.project, (await typed("/data"))?.cwd],
			["/home/r/eeg/new", "EEG", "/data"],
		);
		assert.deepEqual([await typed("eeg"), await typed("D:/eeg"), await typed("")], [undefined, undefined, undefined]);
		assert.deepEqual((await agentChoices(options, { place: "", tool: "Codex" })).sessions, []);
		assert.deepEqual((await agentChoices(options, { place: "server:gpu1", tool: "Codex" })).folders, []);
		assert.deepEqual(list.unreachable, [join(root, "none")]);
		assert.match(describeAgents(list), /^No agent is waiting for the Researcher's answer\./);
		assert.match(describeAgents(list), /1\. 큰 일 \| Claude Code \| working \| project: EEG/);
		const later = new Date(Date.now() + 25 * 60 * 60 * 1000);
		const next = await listAgents({ vaultRoot: vault, homes: [workHome(root)], servers: [], now: later });
		assert.deepEqual(
			next.agents.map((agent) => agent.id),
			["open"],
		);
		await rm(root, { recursive: true, force: true });
	});
});

async function ownStart(): Promise<string> {
	const line = await readFile("/proc/self/stat", "utf8");
	return line.slice(line.lastIndexOf(")") + 2).split(" ")[19];
}

describe("humanPrompt", () => {
	it("takes a reply Claude tried to send back to Proctor as the answer, and hides the note on how to reply", () => {
		const sent = {
			type: "queued_command",
			origin: { kind: "peer" },
			prompt: `[Proctor에서 보냄]\n얼마나 남았어?\n\n${replyHere()}`,
		};
		const reply = (to: string, message: string) =>
			assistant({ type: "tool_use", id: "s", name: "SendMessage", input: { to, message } });
		const text = lines(
			{ type: "attachment", timestamp: AT, cwd: "/home/r/eeg", attachment: sent },
			reply("Proctor", "35분 남았습니다"),
			reply("other-session", "딴 말"),
		);
		const talk = readTail(text);
		assert.deepEqual([talk.requests, talk.answer], [["얼마나 남았어?"], "35분 남았습니다"]);
		assert.equal(digestClaude(text, "a.jsonl", "2026-12-27")?.lastAnswer, "35분 남았습니다");
	});

	it("reads what Claude said while working, but not its hidden thinking", () => {
		const think = (thinking: string, more: object = {}) => ({
			...assistant({ type: "thinking", thinking }),
			...more,
		});
		const updates = { thinkingDisplay: "updates" };
		const text = lines(
			user("어디까지 했어?"),
			think("10분쯤 남았습니다.\n\n", updates),
			think("", updates),
			think("속생각"),
		);
		assert.equal(readTail(text).answer, "10분쯤 남았습니다.");
		assert.equal(digestClaude(text, "a.jsonl", "2026-12-27")?.lastAnswer, "10분쯤 남았습니다.");
	});

	it("leaves out the mark on messages sent from the web", () => {
		assert.equal(readTail(lines(user("[Proctor에서 보냄]\nls"))).requests[0], "ls");
	});

	it("reads what was sent from the web into an open session, but not what other sessions sent", () => {
		const wrap = (text: string) =>
			`Another Claude session sent a message:\n${text}\n\nThis came from another Claude session — not typed by your user.`;
		const entry = (text: string) => ({
			type: "user",
			isMeta: true,
			origin: { kind: "peer" },
			message: { content: wrap(text) },
		});
		assert.equal(humanPrompt(entry("[Proctor에서 보냄]\n첫 줄\n\n둘째 줄")), "첫 줄\n\n둘째 줄");
		assert.equal(humanPrompt(entry("migration finished")), undefined);
		const queued = { type: "queued_command", origin: { kind: "peer" }, prompt: "[Proctor에서 보냄]\n도는 중에" };
		assert.equal(humanPrompt({ type: "attachment", attachment: queued }), "도는 중에");
	});
});
