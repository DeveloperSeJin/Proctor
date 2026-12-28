// AI 세션 기록을 읽어 그날 한 일을 뽑는다: Claude Code(~/.claude/projects/*/*.jsonl), Codex(codex.ts), Proctor·Pi(~/.proctor/agent/sessions/*/*.jsonl).
// 모델 없이 코드로만 뽑는다 (docs/plan.md 4장 13번). 줄마다 바깥에서 온 JSON이라 모양을 믿지 않고 하나씩 확인한다.

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { type Language, language } from "../language.ts";
import { localDate } from "../vault/today.ts";
import { type CodexSession, readCodexSessions } from "./codex.ts";
import { pathInHome, type WorkHome } from "./homes.ts";
import { maskSecrets } from "./secrets.ts";

/** 세션 하나에서 그날 한 일. 글은 모두 비밀을 가린 뒤의 것. */
export interface SessionDigest {
	tool: "Claude Code" | "Codex" | "Proctor";
	/** 공유 서버에서 켠 세션이면 그 별칭 */
	server?: string;
	/** 원본 세션 파일 */
	file: string;
	cwd: string;
	branch: string | undefined;
	title: string | undefined;
	/** 그날 첫 활동·마지막 활동 (ISO) */
	start: string;
	end: string;
	/** 연구원님 요청, 시간 순 */
	prompts: string[];
	commands: string[];
	/** 고치거나 새로 쓴 파일 (읽기만 한 파일은 뺀다) */
	files: string[];
	lastAnswer: string | undefined;
}

/** 홈 하나의 세션 중 date(YYYY-MM-DD, 이 컴퓨터 시간대)에 활동이 있는 것을 시작 순으로. */
export async function readSessionsOn(date: string, home: WorkHome): Promise<SessionDigest[]> {
	const shown = (file: string) => pathInHome(file, home);
	const digests = [
		...(await readAll(home.claudeProjectsDir, date, (text, file) => digestClaude(text, shown(file), date))),
		...(
			await Promise.all(
				home.proctorSessionsDirs.map((folder) =>
					readAll(folder, date, (text, file) => digestProctor(text, shown(file), date)),
				),
			)
		).flat(),
	];
	for (const session of await readCodexSessions(home, new Date(`${date}T00:00:00`).getTime())) {
		const digest = digestCodex({ ...session, file: shown(session.file) }, date);
		if (digest !== undefined) digests.push(digest);
	}
	return digests
		.map((digest) => (home.server === undefined ? digest : { ...digest, server: home.server }))
		.sort((a, b) => a.start.localeCompare(b.start));
}

// 파일마다 어느 날짜의 활동이 있는지. 30일을 따라잡을 때 같은 큰 파일을 날마다 다시 읽지 않으려고 (WSL 폴더는 읽기가 느리다)
const activeDays = new Map<string, { version: string; days: Set<string> }>();

/** 글에 나온 모든 timestamp의 날짜 (이 컴퓨터 시간대). */
function daysIn(text: string): Set<string> {
	const days = new Set<string>();
	for (const match of text.matchAll(/"timestamp":\s*"([^"]+)"/g)) {
		const time = new Date(match[1]);
		if (!Number.isNaN(time.getTime())) days.add(localDate(time));
	}
	return days;
}

async function readAll(
	root: string,
	date: string,
	digest: (text: string, file: string) => SessionDigest | undefined,
): Promise<SessionDigest[]> {
	const results: SessionDigest[] = [];
	for (const file of await sessionFiles(root)) {
		// 그날 전에 마지막으로 바뀐 파일은 그날 활동이 없다 (읽지 않고 넘긴다)
		const { mtime, mtimeMs, size } = await stat(file);
		if (localDate(mtime) < date) continue;
		const version = `${mtimeMs}:${size}`;
		const known = activeDays.get(file);
		if (known?.version === version && !known.days.has(date)) continue;
		const text = await readFile(file, "utf8");
		if (known?.version !== version) activeDays.set(file, { version, days: daysIn(text) });
		const found = digest(text, file);
		if (found !== undefined) results.push(found);
	}
	return results;
}

/** root/<폴더>/*.jsonl. root가 없으면 빈 목록 (그 도구를 안 쓰는 컴퓨터). */
export async function sessionFiles(root: string): Promise<string[]> {
	let folders: string[];
	try {
		folders = await readdir(root);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const files: string[] = [];
	for (const folder of folders) {
		try {
			for (const name of await readdir(join(root, folder)))
				if (name.endsWith(".jsonl")) files.push(join(root, folder, name));
		} catch {
			// 폴더가 아니면(파일 등) 넘긴다
		}
	}
	return files;
}

// 파일을 바꾸는 Claude Code 도구 (Read도 file_path를 쓰므로 이름으로 가른다)
const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

/** 모으는 동안의 상태. 세션 형식마다 이것을 채운다. */
interface Collector {
	cwd: string | undefined;
	branch: string | undefined;
	title: string | undefined;
	times: string[];
	prompts: string[];
	commands: string[];
	files: Set<string>;
	answers: string[];
}

function newCollector(): Collector {
	return {
		cwd: undefined,
		branch: undefined,
		title: undefined,
		times: [],
		prompts: [],
		commands: [],
		files: new Set(),
		answers: [],
	};
}

function finish(tool: SessionDigest["tool"], file: string, collector: Collector): SessionDigest | undefined {
	if (collector.times.length === 0 || collector.cwd === undefined) return undefined;
	// 요청·명령·파일·답이 하나도 없는 세션(/clear만 한 것 등)은 기록하지 않는다
	const empty =
		collector.prompts.length + collector.commands.length + collector.files.size + collector.answers.length === 0;
	if (empty) return undefined;
	const times = [...collector.times].sort();
	return {
		tool,
		file,
		cwd: collector.cwd,
		branch: collector.branch,
		title: collector.title === undefined ? undefined : maskSecrets(collector.title),
		start: times[0],
		end: times[times.length - 1],
		prompts: collector.prompts.map(maskSecrets),
		commands: collector.commands.map(maskSecrets),
		files: [...collector.files],
		lastAnswer: collector.answers.at(-1) === undefined ? undefined : maskSecrets(collector.answers.at(-1) ?? ""),
	};
}

/** Claude Code 세션 한 파일. 줄: {type: user|assistant|ai-title|..., timestamp, cwd, gitBranch, message}. */
export function digestClaude(text: string, file: string, date: string): SessionDigest | undefined {
	const collector = newCollector();
	for (const entry of jsonLines(text)) {
		if (entry.type === "ai-title" && typeof entry.aiTitle === "string") collector.title = entry.aiTitle;
		if (typeof entry.timestamp !== "string" || localDate(new Date(entry.timestamp)) !== date) continue;
		if (entry.type !== "user" && entry.type !== "assistant" && humanPrompt(entry) === undefined) continue;
		collector.times.push(entry.timestamp);
		if (typeof entry.cwd === "string") collector.cwd = entry.cwd;
		if (typeof entry.gitBranch === "string" && entry.gitBranch !== "") collector.branch = entry.gitBranch;
		const message = isRecord(entry.message) ? entry.message : {};
		if (entry.type !== "assistant") {
			const prompt = humanPrompt(entry);
			if (prompt !== undefined) collector.prompts.push(prompt);
			continue;
		}
		for (const part of parts(message.content)) {
			const said = saidText(entry, part);
			if (said !== undefined) collector.answers.push(said);
			if (part.type !== "tool_use" || !isRecord(part.input)) continue;
			if (part.name === "Bash" && typeof part.input.command === "string")
				collector.commands.push(part.input.command);
			if (typeof part.name !== "string" || !EDIT_TOOLS.has(part.name)) continue;
			const path = part.input.file_path ?? part.input.notebook_path;
			if (typeof path === "string") collector.files.add(path);
		}
	}
	return finish("Claude Code", file, collector);
}

/** Proctor 웹에서 보낸 말의 앞머리. Claude Code에서 대화를 열었을 때 어디서 보낸 말인지 보이게. */
const SENT_MARKS: Record<Language, string> = { ko: "[Proctor에서 보냄]", en: "[Sent from Proctor]" };
// 언어나 이름(옛 이름 GLaDOS)을 바꾸기 전에 보낸 말도 있어 모두 본다
const KNOWN_SENT_MARKS = withOldName(Object.values(SENT_MARKS));

/** 지금 언어의 앞머리. */
export function sentMark(): string {
	return SENT_MARKS[language()];
}

/** 앞머리를 뺀 글. 앞머리는 그 프로그램의 화면에서만 필요하다. */
export function withoutMark(text: string): string {
	const mark = KNOWN_SENT_MARKS.find((known) => text.startsWith(known));
	return mark === undefined ? text : text.slice(mark.length).trim();
}

// 안내 글을 고쳐도 전에 보낸 말에서 뺄 수 있게, 이 머리로 찾는다
const REPLY_STARTS: Record<Language, string> = { ko: "(Proctor 웹 화면이", en: "(The Proctor web screen" };
const KNOWN_REPLY_STARTS = withOldName(Object.values(REPLY_STARTS));

function withOldName(texts: string[]): string[] {
	return [...texts, ...texts.map((text) => text.replace("Proctor", "GLaDOS"))];
}

/** 켜져 있는 Claude 세션에 보낸 말의 끝. "다른 세션이 보낸 말"로 보여서, 적지 않으면 SendMessage로 답하려다 실패한다. */
export function replyHere(): string {
	const start = REPLY_STARTS[language()];
	return language() === "en"
		? `${start} reads this conversation. Do not use SendMessage; answer in text right here. If you are in the middle of something, reply briefly first, then carry on.)`
		: `${start} 이 대화를 읽습니다. SendMessage로 보내지 말고 이 대화에 글로 답해 주세요. 하던 일이 있으면 먼저 짧게 답한 뒤 이어서 해 주세요.)`;
}

/**
 * Claude Code의 assistant 줄에서 content 조각 하나가 연구원님께 한 말이면 그 글.
 * 일하는 중간에 한 말은 text가 아니라 thinking 조각에 남고, 줄에 thinkingDisplay: "updates"가 붙는다 (12-28에 2.1.330~2.1.358의 기록으로 확인).
 */
export function saidText(entry: Record<string, unknown>, part: Record<string, unknown>): string | undefined {
	const isUpdate = part.type === "thinking" && entry.thinkingDisplay === "updates";
	const said = part.type === "text" ? part.text : isUpdate ? part.thinking : replyToWeb(part);
	return typeof said === "string" && said.trim() !== "" ? said.trim() : undefined;
}

/** Claude가 Proctor에게 SendMessage로 답하려던 글. 받을 세션이 없어 보내지지는 않지만 그것이 답이다. */
function replyToWeb(part: Record<string, unknown>): string | undefined {
	if (part.type !== "tool_use" || part.name !== "SendMessage" || !isRecord(part.input)) return undefined;
	const { to, message } = part.input;
	return typeof message === "string" && /proctor|glados/i.test(String(to)) ? message : undefined;
}

/** 열린 세션에 보낸 말은 "다른 세션이 보낸 말"로 남는다. Proctor 웹에서 연구원님이 적은 것이면 그 글만. */
function sentFromWeb(text: string | undefined): string | undefined {
	const mark = KNOWN_SENT_MARKS.find((known) => text?.includes(`${known}\n`));
	if (text === undefined || mark === undefined) return undefined;
	// 뒤에는 Claude Code가 붙인 안내가 온다
	const after = [...KNOWN_REPLY_STARTS, "This came from another Claude session"];
	const sent = after.reduce(
		(rest, start) => rest.split(`\n\n${start}`)[0],
		text.slice(text.indexOf(`${mark}\n`) + mark.length + 1),
	);
	return typedText(sent.trim());
}

/** Claude Code의 줄이 사람이 쓴 요청이면 그 글 (붙여 넣은 글은 줄여서). 도구 결과·알림이면 undefined. */
export function humanPrompt(entry: Record<string, unknown>): string | undefined {
	// 도는 중에 보낸 말은 user 줄이 아니라 attachment 줄로 남는다
	if (entry.type === "attachment" && isRecord(entry.attachment)) {
		const { type, origin, prompt } = entry.attachment;
		if (type === "queued_command" && isRecord(origin) && origin.kind === "peer")
			return sentFromWeb(plainText(prompt));
		if (type !== "queued_command" || !isRecord(origin) || origin.kind !== "human") return undefined;
		const queued = plainText(prompt);
		return queued === undefined ? undefined : typedText(queued);
	}
	// 맥락이 길어 줄인 요약도 user 줄로 남는다
	if (entry.type !== "user" || entry.isCompactSummary === true) return undefined;
	const prompt = plainText(isRecord(entry.message) ? entry.message.content : undefined);
	if (isRecord(entry.origin) && entry.origin.kind === "peer") return sentFromWeb(prompt);
	// 사람이 쓴 요청은 origin.kind가 human이다. 그 표시가 없는 옛 기록에서는 명령 감싸개(<command-name> 등)·멈춤 알림·메타 줄을 뺀다
	const human = isRecord(entry.origin)
		? entry.origin.kind === "human"
		: !/^\s*(?:<|\[Request interrupted by user)/.test(prompt ?? "");
	return prompt !== undefined && entry.isMeta !== true && human ? typedText(prompt) : undefined;
}

/** Codex 세션 하나. */
export function digestCodex(session: CodexSession, date: string): SessionDigest | undefined {
	const { cwd, branch, title } = session;
	const collector: Collector = { ...newCollector(), cwd, branch, title };
	for (const { kind, at, text } of session.events) {
		if (localDate(new Date(at)) !== date) continue;
		collector.times.push(at);
		if (kind === "request") collector.prompts.push(text);
		else if (kind === "say") collector.answers.push(text);
		else if (kind === "command") collector.commands.push(text);
		else if (kind === "file") collector.files.add(text);
	}
	return finish("Codex", session.file, collector);
}

/** Proctor·Pi 세션 한 파일 (packages/coding-agent/docs/session-format.md). */
export function digestProctor(text: string, file: string, date: string): SessionDigest | undefined {
	const collector = newCollector();
	for (const entry of jsonLines(text)) {
		if (entry.type === "session" && typeof entry.cwd === "string") collector.cwd = entry.cwd;
		if (entry.type === "session_info" && typeof entry.name === "string") collector.title = entry.name;
		if (entry.type !== "message" || typeof entry.timestamp !== "string") continue;
		if (localDate(new Date(entry.timestamp)) !== date || !isRecord(entry.message)) continue;
		const message = entry.message;
		if (message.role === "user") {
			collector.times.push(entry.timestamp);
			const prompt = plainText(message.content);
			if (prompt !== undefined) collector.prompts.push(prompt);
		}
		if (message.role !== "assistant") continue;
		collector.times.push(entry.timestamp);
		for (const part of parts(message.content)) {
			if (part.type === "text" && typeof part.text === "string") collector.answers.push(part.text);
			if (part.type !== "toolCall" || !isRecord(part.arguments)) continue;
			if (part.name === "bash" && typeof part.arguments.command === "string")
				collector.commands.push(part.arguments.command);
			if ((part.name === "write" || part.name === "edit") && typeof part.arguments.path === "string")
				collector.files.add(part.arguments.path);
		}
	}
	return finish("Proctor", file, collector);
}

/**
 * 요청에서 사람이 친 글만. 붙여 넣은 긴 글은 "[붙여 넣은 글 N자]"로 줄이고, /명령은 "/goal 할 말"로 적는다.
 * 앱이 붙인 맥락은 이름에 -가 든 태그(<system-reminder>, <artifact-view-context> 등)라 통째로 뺀다. 남는 글이 없으면 undefined.
 */
function typedText(prompt: string): string | undefined {
	const typed = prompt
		.replace(
			/<pasted_content[^>]*>([\s\S]*?)<\/pasted_content[^>]*>/g,
			(_match, body: string) => `[붙여 넣은 글 ${body.trim().length}자]`,
		)
		.replace(/<command-message>[\s\S]*?<\/command-message>\s*/g, "")
		.replace(/<command-(name|args)>([\s\S]*?)<\/command-\1>\s*/g, "$2 ")
		.replace(/<([a-z]+(?:-[a-z]+)+)(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/\1>)/g, "")
		.trim();
	return withoutMark(typed) || undefined;
}

/** jsonl의 줄들. 깨진 줄은 넘긴다. */
export function* jsonLines(text: string): Generator<Record<string, unknown>> {
	for (const line of text.split("\n")) {
		if (line.trim() === "") continue;
		try {
			const value: unknown = JSON.parse(line);
			if (isRecord(value)) yield value;
		} catch {
			// 깨진 줄(쓰는 중이던 마지막 줄 등)은 넘긴다
		}
	}
}

/** content가 글이거나 text 부분만 있으면 그 글, 도구 결과 등이면 undefined. */
function plainText(content: unknown): string | undefined {
	if (typeof content === "string") return content.trim() || undefined;
	const texts = parts(content);
	// 도구 결과는 연구원님 요청이 아니다. 그림 등이 함께 있으면 글 부분만 쓴다
	if (texts.length === 0 || texts.some((part) => part.type === "tool_result" || part.type === "toolResult"))
		return undefined;
	return (
		texts
			.map((part) => (typeof part.text === "string" ? part.text : ""))
			.join("\n")
			.trim() || undefined
	);
}

/** 메시지 content의 조각들. */
export function parts(content: unknown): Record<string, unknown>[] {
	return Array.isArray(content) ? content.filter(isRecord) : [];
}

/** 배열이 아닌 객체인가. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
