// Codex 세션 기록(~/.codex/sessions/<년>/<월>/<일>/rollout-*.jsonl, 보관한 것은 archived_sessions/*.jsonl.zst)을 읽는다.
// 파일 하나가 수백 MB까지 자란다 (12-28에 518MB: 줄마다 그림·도구 출력). 그래서 줄 단위로 흘려 읽고, 필요한 것만 기억하고, 늘어난 부분만 이어 읽는다.
// 12-28에 Codex 0.174와 0.177의 기록으로 확인한 모양. 줄마다 바깥에서 온 JSON이라 하나씩 확인한다.
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Readable } from "node:stream";
import { createZstdDecompress } from "node:zlib";
import type { WorkHome } from "./homes.ts";
import { isRecord, jsonLines, parts, SENT_MARK, withoutMark } from "./sessions.ts";

/** 세션에서 있었던 일 하나. 글은 원문 그대로라, 쓰는 쪽이 비밀을 가린다. start = 답하기 시작, stop = 답을 마침(중단 포함). */
export interface CodexEvent {
	kind: "start" | "stop" | "request" | "question" | "say" | "command" | "file";
	/** ISO 시각 */
	at: string;
	text: string;
}

/** 연구원님이 연 Codex 세션 하나. */
export interface CodexSession {
	id: string;
	file: string;
	title: string | undefined;
	cwd: string;
	branch: string | undefined;
	/** 파일이 마지막으로 바뀐 때 (ms) */
	changed: number;
	events: CodexEvent[];
}

/** since(ms) 뒤에 바뀐 세션들. Codex가 스스로 띄운 하위 세션(검토 등)은 뺀다. */
export async function readCodexSessions(home: WorkHome, since: number): Promise<CodexSession[]> {
	const root = join(home.root, ".codex");
	const files = (
		await Promise.all(["sessions", "archived_sessions"].map((name) => rolloutFiles(join(root, name))))
	).flat();
	const titles = files.length === 0 ? new Map<string, string>() : await readTitles(join(root, "session_index.jsonl"));
	const found: CodexSession[] = [];
	for (const file of files) {
		const { mtimeMs, size } = await stat(file);
		if (mtimeMs < since) continue;
		const { id, cwd, branch, own, events } = await readRollout(file, mtimeMs, size);
		if (id === undefined || cwd === undefined || !own) continue;
		found.push({ id, file, title: titles.get(id), cwd, branch, changed: mtimeMs, events });
	}
	return found;
}

async function rolloutFiles(root: string): Promise<string[]> {
	try {
		const names = await readdir(root, { recursive: true });
		return names
			.filter((name) => /^rollout-.*\.jsonl(?:\.zst)?$/.test(basename(name)))
			.map((name) => join(root, name));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

/** 세션 이름 (id → 이름). 이름을 바꾸면 줄이 하나 더 붙으므로 뒤의 것이 이긴다. */
async function readTitles(path: string): Promise<Map<string, string>> {
	const titles = new Map<string, string>();
	for (const { id, thread_name: name } of jsonLines(await readFile(path, "utf8").catch(() => "")))
		if (typeof id === "string" && typeof name === "string" && name.trim() !== "") titles.set(id, name);
	return titles;
}

/** 파일 하나에서 여기까지 읽은 것. */
interface Rollout {
	id: string | undefined;
	cwd: string | undefined;
	branch: string | undefined;
	/** 연구원님이 연 세션인가 */
	own: boolean;
	events: CodexEvent[];
	/** 읽은 곳 (마지막 온전한 줄의 끝) */
	offset: number;
	version: string;
}

// 읽는 중인 것도 담아, 화면과 모으기가 같은 큰 파일을 함께 읽지 않게 한다
const rollouts = new Map<string, Promise<Rollout>>();

function readRollout(file: string, mtimeMs: number, size: number): Promise<Rollout> {
	const next = continueRollout(rollouts.get(file), file, `${mtimeMs}:${size}`, size);
	rollouts.set(file, next);
	// 읽지 못했으면 다음에 처음부터 다시
	next.catch(() => rollouts.delete(file));
	return next;
}

async function continueRollout(
	earlier: Promise<Rollout> | undefined,
	file: string,
	version: string,
	size: number,
): Promise<Rollout> {
	const known = await earlier?.catch(() => undefined);
	if (known?.version === version) return known;
	const packed = file.endsWith(".zst");
	const rollout: Rollout =
		known !== undefined && !packed && known.offset <= size
			? { ...known, events: [...known.events], version }
			: { id: undefined, cwd: undefined, branch: undefined, own: false, events: [], offset: 0, version };
	const raw = createReadStream(file, { start: rollout.offset });
	const input: Readable = packed ? raw.pipe(createZstdDecompress()) : raw;
	raw.on("error", (error) => input.destroy(error));
	for await (const line of completeLines(input)) {
		rollout.offset += line.length + 1;
		if (WANTED.test(line.toString("latin1", 0, HEAD_BYTES)))
			for (const entry of jsonLines(line.toString("utf8"))) addEntry(rollout, entry);
	}
	return rollout;
}

/** 온전한 줄들 (줄 바꿈 빼고). 쓰는 중이라 줄 바꿈이 없는 마지막 줄은 남겨 둔다. */
async function* completeLines(input: Readable): AsyncGenerator<Buffer> {
	let rest: Buffer[] = [];
	for await (const chunk of input as AsyncIterable<Buffer>) {
		let from = 0;
		for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
			yield Buffer.concat([...rest, chunk.subarray(from, end)]);
			rest = [];
			from = end + 1;
		}
		if (from < chunk.length) rest.push(chunk.subarray(from));
	}
}

// 줄의 머리만 보고 필요 없는 줄(대부분)은 JSON으로 풀지 않는다
const HEAD_BYTES = 300;
const WANTED =
	/"type":"(?:session_meta|turn_context|item_completed|task_started|task_complete|turn_aborted|function_call|function_call_output)"/;

function addEntry(rollout: Rollout, entry: Record<string, unknown>): void {
	const { timestamp: at, payload } = entry;
	if (typeof at !== "string" || !isRecord(payload)) return;
	const add = (kind: CodexEvent["kind"], text = "") => rollout.events.push({ kind, at, text });
	if (entry.type === "session_meta") {
		// 이어받은 세션은 앞 세션의 머리도 담을 수 있다. 자기 것은 첫 줄이다
		if (rollout.id !== undefined || typeof payload.id !== "string") return;
		rollout.id = payload.id;
		// 연구원님이 연 세션은 source가 글("cli", "vscode")이고, 하위 세션은 {subagent: ...}다
		rollout.own = typeof payload.source === "string";
		if (typeof payload.cwd === "string") rollout.cwd = payload.cwd;
		if (isRecord(payload.git) && typeof payload.git.branch === "string") rollout.branch = payload.git.branch;
	} else if (entry.type === "turn_context") {
		if (typeof payload.cwd === "string") rollout.cwd = payload.cwd;
	} else if (payload.type === "task_started") add("start");
	else if (payload.type === "task_complete" || payload.type === "turn_aborted") add("stop");
	else if (payload.type === "function_call" && isQuestionTool(payload.name))
		add("question", questions(payload.arguments));
	else if (payload.type === "item_completed" && isRecord(payload.item)) addItem(payload.item, add);
}

function addItem(item: Record<string, unknown>, add: (kind: CodexEvent["kind"], text: string) => void): void {
	const text = parts(item.content)
		.map((part) => (typeof part.text === "string" ? part.text : ""))
		.join("\n")
		.trim();
	switch (item.type) {
		case "UserMessage": {
			const typed = typedText(text);
			if (typed !== "") add("request", typed);
			return;
		}
		case "AgentMessage":
			if (text !== "") add("say", text);
			return;
		case "CommandExecution": {
			const command = Array.isArray(item.command) ? item.command.filter((word) => typeof word === "string") : [];
			// ["bash", "-lc", 명령] 꼴이면 명령만
			const wrapped = command.length === 3 && /^-(?:l?c|Command)$/i.test(command[1]);
			if (command.length > 0) add("command", (wrapped ? command[2] : command.join(" ")).slice(0, COMMAND_CHARS));
			return;
		}
		case "FileChange":
			if (item.status === "completed" && isRecord(item.changes))
				for (const path of Object.keys(item.changes)) add("file", path);
			return;
	}
}

// 기록에는 앞 200자만 쓴다. 긴 스크립트를 통째로 기억하지 않는다
const COMMAND_CHARS = 2000;

/** 사람이 친 글만: 앱이 앞에 붙인 첨부 파일 목록을 뺀다. */
function typedText(text: string): string {
	const reply = /<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>/.exec(text);
	if (reply !== null) return answers(reply[1]);
	// GLaDOS 웹에서 보낸 말의 앞머리는 Codex 화면에서만 필요하다
	if (text.startsWith(SENT_MARK)) return withoutMark(text);
	const attached = /^# Files mentioned by the user:[\s\S]*?^## My request[^\n]*:\n/m.exec(text);
	return (attached === null ? text : text.slice(attached[0].length)).trim();
}

/** 고르기 질문의 답 [{"question", "answer"}]을 "질문 → 답"으로. */
function answers(json: string): string {
	return parts(parseJson(json))
		.map(({ question, answer }) => (typeof answer === "string" ? `${question} → ${answer}` : ""))
		.join("\n")
		.trim();
}

function parseJson(text: unknown): unknown {
	try {
		return JSON.parse(String(text));
	} catch {
		return undefined;
	}
}

function isQuestionTool(name: unknown): boolean {
	return typeof name === "string" && name.startsWith("request_user_input");
}

/** {"questions":[{"title" 또는 "question": "...", "options": [...]}]}에서 물어본 글. */
function questions(json: unknown): string {
	const input = parseJson(json);
	return parts(isRecord(input) ? input.questions : undefined)
		.map((question) => question.title ?? question.question)
		.filter((question) => typeof question === "string")
		.join("\n");
}
