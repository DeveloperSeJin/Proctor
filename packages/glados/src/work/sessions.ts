// AI 세션 기록을 읽어 그날 한 일을 뽑는다: Claude Code(~/.claude/projects/*/*.jsonl)와 GLaDOS·Pi(~/.glados/agent/sessions/*/*.jsonl).
// 모델 없이 코드로만 뽑는다 (docs/plan.md 4장 13번). 줄마다 바깥에서 온 JSON이라 모양을 믿지 않고 하나씩 확인한다.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { localDate } from "../vault/today.ts";
import { maskSecrets } from "./secrets.ts";

/** 세션 하나에서 그날 한 일. 글은 모두 비밀을 가린 뒤의 것. */
export interface SessionDigest {
	tool: "Claude Code" | "GLaDOS";
	/** 원본 세션 파일 */
	file: string;
	cwd: string;
	branch: string | undefined;
	title: string | undefined;
	/** 그날 첫 활동·마지막 활동 (ISO) */
	start: string;
	end: string;
	firstPrompt: string | undefined;
	commands: string[];
	files: string[];
	lastAnswer: string | undefined;
}

/** 세션 기록이 있는 곳. */
export interface SessionSources {
	claudeProjectsDir: string;
	gladosSessionsDir: string;
}

/** 두 곳의 세션 파일 중 date(YYYY-MM-DD, 이 컴퓨터 시간대)에 활동이 있는 것을 시작 순으로. */
export async function readSessionsOn(date: string, sources: SessionSources): Promise<SessionDigest[]> {
	const digests = [
		...(await readAll(sources.claudeProjectsDir, date, (text, file) => digestClaude(text, file, date))),
		...(await readAll(sources.gladosSessionsDir, date, (text, file) => digestGlados(text, file, date))),
	];
	return digests.sort((a, b) => a.start.localeCompare(b.start));
}

async function readAll(
	root: string,
	date: string,
	digest: (text: string, file: string) => SessionDigest | undefined,
): Promise<SessionDigest[]> {
	const results: SessionDigest[] = [];
	for (const file of await sessionFiles(root)) {
		// 그날 전에 마지막으로 바뀐 파일은 그날 활동이 없다 (읽지 않고 넘긴다)
		if (localDate((await stat(file)).mtime) < date) continue;
		const found = digest(await readFile(file, "utf8"), file);
		if (found !== undefined) results.push(found);
	}
	return results;
}

/** root/<폴더>/*.jsonl. root가 없으면 빈 목록 (그 도구를 안 쓰는 컴퓨터). */
async function sessionFiles(root: string): Promise<string[]> {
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
		firstPrompt: collector.prompts[0] === undefined ? undefined : maskSecrets(collector.prompts[0]),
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
		if (entry.type !== "user" && entry.type !== "assistant") continue;
		collector.times.push(entry.timestamp);
		if (typeof entry.cwd === "string") collector.cwd = entry.cwd;
		if (typeof entry.gitBranch === "string" && entry.gitBranch !== "") collector.branch = entry.gitBranch;
		const message = isRecord(entry.message) ? entry.message : {};
		if (entry.type === "user") {
			// 사람이 쓴 요청은 origin.kind가 human이다. 그 표시가 없는 옛 기록에서는 명령 감싸개(<command-name> 등)·메타 줄을 뺀다
			const prompt = plainText(message.content);
			const human = isRecord(entry.origin) ? entry.origin.kind === "human" : !prompt?.trimStart().startsWith("<");
			if (prompt !== undefined && entry.isMeta !== true && human) collector.prompts.push(withoutPastes(prompt));
			continue;
		}
		for (const part of parts(message.content)) {
			if (part.type === "text" && typeof part.text === "string") collector.answers.push(part.text);
			if (part.type !== "tool_use" || !isRecord(part.input)) continue;
			if (part.name === "Bash" && typeof part.input.command === "string")
				collector.commands.push(part.input.command);
			const path = part.input.file_path ?? part.input.notebook_path;
			if (typeof path === "string") collector.files.add(path);
		}
	}
	return finish("Claude Code", file, collector);
}

/** GLaDOS·Pi 세션 한 파일 (packages/coding-agent/docs/session-format.md). */
export function digestGlados(text: string, file: string, date: string): SessionDigest | undefined {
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
	return finish("GLaDOS", file, collector);
}

/** 붙여 넣은 긴 글(<pasted_content>…</pasted_content>)은 "[붙여 넣은 글 N자]"로 줄인다. */
function withoutPastes(prompt: string): string {
	const shortened = prompt.replace(
		/<pasted_content[^>]*>([\s\S]*?)<\/pasted_content[^>]*>/g,
		(_match, body: string) => `[붙여 넣은 글 ${body.trim().length}자]`,
	);
	return shortened.trim();
}

function* jsonLines(text: string): Generator<Record<string, unknown>> {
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

function parts(content: unknown): Record<string, unknown>[] {
	return Array.isArray(content) ? content.filter(isRecord) : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
