// Codex 세션 시험: 흘려 읽기(늘어난 부분만, 쓰는 중인 줄, 압축), 하위 세션 빼기, 요청·답·명령 뽑기, 턴과 지금 모습.
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { codexAgent } from "../src/work/agents.ts";
import { type CodexSession, readCodexSessions } from "../src/work/codex.ts";
import { workHome } from "../src/work/homes.ts";
import { digestCodex } from "../src/work/sessions.ts";
import { codexTurns } from "../src/work/turns.ts";

const at = (minute: number, day = "2026-12-01") => `${day}T11:${String(minute).padStart(2, "0")}:00.000Z`;
const line = (type: string, time: string, payload: object) =>
	`${JSON.stringify({ timestamp: time, ordinal: 1, type, payload })}\n`;
const event = (type: string, time: string, more: object = {}) => line("event_msg", time, { type, ...more });
const item = (time: string, value: object) => event("item_completed", time, { thread_id: "t", item: value });
const ask = (time: string, text: string) => item(time, { type: "UserMessage", content: [{ type: "text", text }] });
const say = (time: string, text: string) => item(time, { type: "AgentMessage", content: [{ type: "Text", text }] });
const meta = (id: string, source: unknown = "vscode") =>
	line("session_meta", at(0), { id, cwd: "/home/r/eeg", source, git: { branch: "main" } });

const SESSION = [
	meta("s1"),
	event("task_started", at(1)),
	ask(
		at(1),
		"# Files mentioned by the user:\n\n## a.jpg: /home/r/a.jpg\n\n## My request:\n필터를 바꿔줘 OPENAI_API_KEY=abcdef123456",
	),
	say(at(2), "보겠습니다"),
	item(at(3), { type: "CommandExecution", command: ["bash", "-lc", "python train.py"], status: "completed" }),
	item(at(3), { type: "FileChange", status: "completed", changes: { "/home/r/eeg/filter.py": { type: "update" } } }),
	item(at(3), { type: "FileChange", status: "declined", changes: { "/home/r/eeg/no.py": { type: "add" } } }),
	say(at(4), "BLEU 17.7입니다"),
	event("task_complete", at(4)),
	// 목표를 준 세션은 요청 없이 이어서 답한다
	event("task_started", at(5)),
	say(at(6), "BLEU 18.1입니다"),
	event("task_complete", at(6)),
].join("");

describe("Codex sessions", () => {
	let root = "";
	let file = "";
	const read = async (): Promise<CodexSession[]> => readCodexSessions(workHome(root), 0);

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "proctor-codex-"));
		const day = join(root, ".codex", "sessions", "2026", "12", "01");
		await mkdir(day, { recursive: true });
		await mkdir(join(root, ".codex", "archived_sessions"));
		file = join(day, "rollout-a.jsonl");
		await writeFile(file, SESSION);
		await writeFile(
			join(day, "rollout-b.jsonl"),
			meta("sub", { subagent: { other: "guardian" } }) + ask(at(1), "검토"),
		);
		await writeFile(
			join(root, ".codex", "session_index.jsonl"),
			'{"id":"s1","thread_name":"옛 이름"}\n{"id":"s1","thread_name":"필터"}\n',
		);
	});
	after(() => rm(root, { recursive: true, force: true }));

	it("digests one day of the Researcher's session and leaves out Codex's own reviewers", async () => {
		const sessions = await read();
		assert.equal(sessions.length, 1);
		const digest = digestCodex(sessions[0], "2026-12-01");
		assert.deepEqual(
			[digest?.tool, digest?.title, digest?.cwd, digest?.branch, digest?.prompts, digest?.commands, digest?.files],
			[
				"Codex",
				"필터",
				"/home/r/eeg",
				"main",
				["필터를 바꿔줘 OPENAI_API_KEY=[가림]"],
				["python train.py"],
				["/home/r/eeg/filter.py"],
			],
		);
		assert.equal(digest?.lastAnswer, "BLEU 18.1입니다");
		assert.equal(digestCodex(sessions[0], "2026-12-02"), undefined);
	});

	it("keeps each finished answer as a turn, also when a goal goes on without a request", async () => {
		const turns = codexTurns((await read())[0].events);
		assert.deepEqual(
			turns.map((turn) => turn.answer),
			["BLEU 17.7입니다", "BLEU 18.1입니다"],
		);
		assert.equal(turns[1].request, turns[0].request);
	});

	it("reads on from where it stopped, and waits for a line still being written", async () => {
		const [half, rest] = [ask(at(8), "하나 더").slice(0, 60), ask(at(8), "하나 더").slice(60)];
		await appendFile(file, event("task_started", at(8)) + half);
		const requests = async () => (await read())[0].events.filter((found) => found.kind === "request").length;
		assert.equal(await requests(), 1);
		await appendFile(file, rest);
		assert.equal(await requests(), 2);
		const [session] = await read();
		// 답하는 중인 턴은 아직 결과가 아니다
		assert.equal(codexTurns(session.events).length, 2);
		assert.equal(codexAgent(session, new Date(session.changed))?.state, "working");
		assert.equal(codexAgent(session, new Date(session.changed + 60 * 60 * 1000))?.state, "closed");
	});

	it("shows a question as the Researcher's turn until it is answered", async () => {
		const question = JSON.stringify({ questions: [{ title: "어느 seed로 할까요?", options: ["1", "2"] }] });
		await appendFile(
			file,
			line("response_item", at(9), {
				type: "function_call",
				name: "request_user_input_async",
				arguments: question,
			}) + event("task_complete", at(9)),
		);
		const waiting = codexAgent((await read())[0], new Date());
		assert.deepEqual([waiting?.state, waiting?.answer], ["asking", "어느 seed로 할까요?"]);
		const reply = JSON.stringify([{ question: "어느 seed로 할까요?", answer: "2" }]);
		await appendFile(
			file,
			ask(at(10), `<send_user_message_question_reply>\n${reply}\n</send_user_message_question_reply>`),
		);
		const answered = codexAgent((await read())[0], new Date());
		assert.deepEqual([answered?.state, answered?.requests.at(-1)], ["idle", "어느 seed로 할까요? → 2"]);
	});

	it("reads compressed archived sessions", async () => {
		const packed = zstdCompressSync(Buffer.from(SESSION.replace('"s1"', '"s2"')));
		await writeFile(join(root, ".codex", "archived_sessions", "rollout-c.jsonl.zst"), packed);
		const archived = (await read()).find((session) => session.id === "s2");
		assert.equal(archived?.events.filter((found) => found.kind === "request").length, 1);
	});
});
