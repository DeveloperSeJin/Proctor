// 볼트의 연구 프로젝트 목록과 각 프로젝트의 _project.md 앞머리(제목·상태·태그·작업 폴더)를 읽는다.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { PROJECT_FILE, PROJECTS_DIR, projectDir } from "./paths.ts";

/** 프로젝트 하나. name은 폴더 이름, title은 _project.md의 title (없으면 폴더 이름). */
export interface Project {
	name: string;
	title: string;
	status: string | undefined;
	tags: string[];
	/** 작업 폴더 (앞머리 code:). 다른 AI 세션을 이 프로젝트에 묶을 때 쓴다 (docs/plan.md 4장 13번) */
	code: string[];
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
		title: typeof frontmatter.title === "string" && frontmatter.title.trim() ? frontmatter.title.trim() : name,
		status: typeof frontmatter.status === "string" ? frontmatter.status : undefined,
		tags: stringList(frontmatter.tags),
		code: stringList(frontmatter.code),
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

/** "a" 또는 ["a", "b"]를 글 목록으로. */
function stringList(value: unknown): string[] {
	if (typeof value === "string") return value.trim() ? [value.trim()] : [];
	if (!Array.isArray(value)) return [];
	return value
		.filter((item): item is string => typeof item === "string" && item.trim() !== "")
		.map((item) => item.trim());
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
