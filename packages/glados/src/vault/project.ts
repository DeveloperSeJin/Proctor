// 볼트의 연구 프로젝트 목록과 각 프로젝트의 _project.md 앞머리(제목·상태·태그·작업 폴더)를 읽는다.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { addListItem, type FrontmatterList, removeListItem } from "./frontmatter-list.ts";
import { PROJECT_FILE, PROJECTS_DIR, projectDir } from "./paths.ts";

/** 프로젝트 하나. name은 폴더 이름, title은 _project.md의 title 또는 name (없으면 폴더 이름). */
export interface Project {
	name: string;
	title: string;
	status: string | undefined;
	tags: string[];
	/** 작업 폴더 (앞머리 code:). 다른 AI 세션을 이 프로젝트에 묶을 때 쓴다 (docs/plan.md 4장 13번) */
	code: string[];
	/** GitHub 저장소 (앞머리 github:, "owner/name" 하나나 목록) */
	github: string[];
	/** 노리는 학회·저널 (앞머리 target:, 40_Venues의 파일 이름) */
	targets: string[];
}

/** <볼트>/10_Projects/ 아래 폴더를 이름 순으로 읽는다. _project.md가 없거나 깨진 폴더도 이름만으로 넣는다. */
export async function listProjects(vaultRoot: string): Promise<Project[]> {
	const names = (await subfolders(join(vaultRoot, PROJECTS_DIR))).filter((name) => !/^[._]/.test(name)).sort();
	return Promise.all(names.map((name) => readProject(vaultRoot, name)));
}

/** 프로젝트 하나를 읽는다. */
export async function readProject(vaultRoot: string, name: string): Promise<Project> {
	const text = await readOptional(join(projectDir(vaultRoot, name), PROJECT_FILE));
	return projectFromFrontmatter(name, text === undefined ? {} : safeFrontmatter(text));
}

/** 앞머리 값을 Project로. 연구원님이 손으로 쓴 값이라 모양을 믿지 않고 하나씩 확인한다. */
export function projectFromFrontmatter(name: string, frontmatter: Record<string, unknown>): Project {
	return {
		name,
		// Research PM은 이름을 name:에 둔다 (12-02 진짜 볼트에서 확인)
		title: firstText(frontmatter.title, frontmatter.name) ?? name,
		status: typeof frontmatter.status === "string" ? frontmatter.status : undefined,
		tags: stringList(frontmatter.tags),
		code: folderList(frontmatter.code),
		github: stringList(frontmatter.github)
			.flatMap((text) => text.split(/[\s,]+/))
			.filter((text) => text !== ""),
		targets: targetList(frontmatter.target),
	};
}

// YAML이 깨졌으면 앞머리 없이 본다 (볼트 파일 하나 때문에 화면 전체가 멈추지 않게)
function safeFrontmatter(text: string): Record<string, unknown> {
	try {
		return parseFrontmatter(text).frontmatter;
	} catch {
		return {};
	}
}

/** 앞에서부터 비지 않은 글 하나. */
function firstText(...values: unknown[]): string | undefined {
	for (const value of values) if (typeof value === "string" && value.trim() !== "") return value.trim();
	return undefined;
}

/** "a" 또는 ["a", "b"]를 글 목록으로. */
function stringList(value: unknown): string[] {
	if (typeof value === "string") return value.trim() ? [value.trim()] : [];
	if (!Array.isArray(value)) return [];
	return value
		.filter((item): item is string => typeof item === "string" && item.trim() !== "")
		.map((item) => item.trim());
}

/**
 * 폴더 목록. "~/a, ~/b"처럼 [ ] 없이 쉼표로 이어도 나눈다 (12-27 진짜 볼트에서 확인: 폴더 하나로 읽혀 아무 세션도 묶이지 않았다).
 * 쉼표가 든 폴더 이름은 그대로 두려고, 뒤가 새 경로나 "<서버>:"의 시작일 때만 나눈다.
 */
function folderList(value: unknown): string[] {
	return stringList(value).flatMap((text) => text.split(/\s*,\s*(?=[~/]|[\w.-]+:)/));
}

/** 파일이 없으면 undefined. 볼트는 연구원님 파일이라 없는 것이 정상일 수 있다. */
export async function readOptional(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

async function subfolders(path: string): Promise<string[]> {
	try {
		const items = await readdir(path, { withFileTypes: true });
		return items.filter((item) => item.isDirectory()).map((item) => item.name);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

/** _project.md 앞머리의 code:에 폴더 하나를 더한 글. 이미 있거나 안전하게 더할 수 없으면 undefined. */
export function addCodeFolder(text: string, folder: string): string | undefined {
	return addListItem(text, CODE, folder);
}

/** 앞머리의 target:에 학회 하나를 더한 글. */
export function addTarget(text: string, venue: string): string | undefined {
	return addListItem(text, TARGET, venue);
}

/** 앞머리의 target:에서 학회 하나를 뺀 글. */
export function removeTarget(text: string, venue: string): string | undefined {
	return removeListItem(text, TARGET, venue);
}

const CODE: FrontmatterList = {
	key: "code",
	read: (text) => listIn(text, (values) => folderList(values.code)),
	write: (item) => (/^[~/][\p{L}\p{N}/_.-]*$/u.test(item) ? item : JSON.stringify(item)),
};

const TARGET: FrontmatterList = {
	key: "target",
	read: (text) => listIn(text, (values) => targetList(values.target)),
	write: (item) => (/^\p{L}+\p{N}+$/u.test(item) ? item : JSON.stringify(item)),
};

/** 학회 파일 이름들. Obsidian 링크([[ACL2027]])로 적어도 이름만 본다. */
function targetList(value: unknown): string[] {
	return stringList(value).map((text) => text.replace(/^\[\[(.+)\]\]$/, "$1"));
}

function listIn(text: string, read: (values: Record<string, unknown>) => string[]): string[] | undefined {
	try {
		return read(parseFrontmatter(text).frontmatter);
	} catch {
		return undefined;
	}
}
