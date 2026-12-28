// 프로젝트 연구노트 log/<YYYY-MM-DD> <제목>.md: 목록·읽기·새로 쓰기·고치기·버리기 (docs/record.md 2장). 쓰기는 모두 추적 쓰기.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { LOG_DIR, projectDir } from "./paths.ts";
import {
	contentHash,
	createFile,
	readCurrent,
	replaceIfUnchanged,
	trashIfUnchanged,
	type WriteResult,
} from "./tracked-write.ts";

/** 연구노트 목록의 한 줄. */
export interface NoteSummary {
	/** log/ 안 파일 이름 */
	file: string;
	date: string | undefined;
	title: string;
	/** 앞머리 task: 이 노트를 쓴 할 일 */
	task: string | undefined;
	/** 본문 첫 줄 (제목 줄·빈 줄 제외) */
	firstLine: string;
}

/** 노트 한 편과, 고칠 때 보낼 그 판의 해시. */
export interface Note {
	file: string;
	content: string;
	hash: string;
}

/** 노트 폴더 밖을 가리키는 이름(경로 구분자, ..)은 받지 않는다. 화면이 보낸 값이라 여기서 막는다. */
export function isSafeNoteFile(file: string): boolean {
	return /^[^/\\]+\.md$/.test(file) && !file.startsWith(".") && !file.includes("..");
}

/** 프로젝트의 연구노트를 날짜가 늦은 순으로. */
export async function listNotes(vaultRoot: string, project: string): Promise<NoteSummary[]> {
	const dir = join(projectDir(vaultRoot, project), LOG_DIR);
	let files: string[];
	try {
		files = (await readdir(dir)).filter(isSafeNoteFile);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const notes = await Promise.all(
		files.map(async (file) => summarize(file, (await readCurrent(join(dir, file))) ?? "")),
	);
	// 날짜는 늦은 것부터, 같은 날은 파일 이름 순 ("제목", "제목 (2)")
	return notes.sort(
		(a, b) =>
			(b.date ?? "").localeCompare(a.date ?? "") ||
			withoutExtension(a.file).localeCompare(withoutExtension(b.file), "ko"),
	);
}

function withoutExtension(file: string): string {
	return file.replace(/\.md$/, "");
}

/** 노트 하나를 읽는다. 없으면 undefined. */
export async function readNote(vaultRoot: string, project: string, file: string): Promise<Note | undefined> {
	if (!isSafeNoteFile(file)) return undefined;
	const content = await readCurrent(join(projectDir(vaultRoot, project), LOG_DIR, file));
	return content === undefined ? undefined : { file, content, hash: contentHash(content) };
}

/** 새 노트. 같은 이름이 있으면 " (2)", " (3)"…을 붙인다. 만든 파일 이름을 돌려준다. */
export async function createNote(
	vaultRoot: string,
	project: string,
	note: { date: string; title: string; body: string; task?: string },
	ledgerPath: string,
): Promise<string> {
	const base = `${note.date} ${safeTitle(note.title)}`;
	// 앞머리는 Research PM 노트와 같은 모양 (date, project, task는 할 일에서 쓸 때만)
	const content = `---\ndate: ${note.date}\nproject: ${project}\n${note.task === undefined ? "" : `task: ${note.task}\n`}---\n\n${note.body.trim()}\n`;
	for (let copy = 1; copy < 100; copy++) {
		const file = `${copy === 1 ? base : `${base} (${copy})`}.md`;
		const result = await createFile(join(projectDir(vaultRoot, project), LOG_DIR, file), content, ledgerPath);
		if (result.kind === "ok") return file;
	}
	throw new Error(`Too many notes named ${base}`);
}

/** 노트를 고친다. 화면이 읽은 판(baseHash) 뒤에 Obsidian 등에서 바뀌었으면 conflict. */
export async function saveNote(
	vaultRoot: string,
	project: string,
	file: string,
	content: string,
	baseHash: string,
	ledgerPath: string,
): Promise<WriteResult> {
	if (!isSafeNoteFile(file)) return { kind: "missing" };
	return replaceIfUnchanged(join(projectDir(vaultRoot, project), LOG_DIR, file), baseHash, content, ledgerPath);
}

/** 노트를 볼트의 .trash/로 옮긴다. 화면이 읽은 판(baseHash) 뒤에 바뀌었으면 conflict. */
export async function trashNote(
	vaultRoot: string,
	project: string,
	file: string,
	baseHash: string,
	ledgerPath: string,
): Promise<WriteResult> {
	if (!isSafeNoteFile(file)) return { kind: "missing" };
	return trashIfUnchanged(vaultRoot, join(projectDir(vaultRoot, project), LOG_DIR, file), baseHash, ledgerPath);
}

// 파일 이름에 못 쓰는 글자(Windows 포함)와 Obsidian 링크를 깨는 글자는 빼고, 길이를 줄인다
function safeTitle(title: string): string {
	const cleaned = title
		.replace(/[/\\:*?"<>|#^[\]]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 80);
	return cleaned === "" ? "연구노트" : cleaned;
}

function summarize(file: string, text: string): NoteSummary {
	let frontmatter: Record<string, unknown> = {};
	let body = text;
	try {
		({ frontmatter, body } = parseFrontmatter(text));
	} catch {
		// 앞머리가 깨졌으면 본문 전체로 본다
	}
	const dateFromName = /^(\d{4}-\d{2}-\d{2})/.exec(file)?.[1];
	const date = frontmatter.date instanceof Date ? frontmatter.date.toISOString().slice(0, 10) : frontmatter.date;
	return {
		file,
		date: typeof date === "string" ? date : dateFromName,
		title: withoutExtension(file).replace(/^\d{4}-\d{2}-\d{2}\s*/, "") || file,
		task: typeof frontmatter.task === "string" ? frontmatter.task : undefined,
		firstLine:
			body
				.split("\n")
				.find((line) => line.trim() !== "" && !line.startsWith("#"))
				?.trim() ?? "",
	};
}
