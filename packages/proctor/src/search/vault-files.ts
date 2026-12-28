// 볼트의 마크다운 파일 목록과 글. 검색과 기록 읽기 화면이 같이 쓴다. 볼트가 원본이라 따로 저장하지 않고, 바뀐 파일만 다시 읽는다.
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

/** 볼트의 마크다운 파일 하나. path는 볼트 안 경로 (구분자 /). */
export interface VaultFile {
	path: string;
	text: string;
	modified: number;
}

/** 화면에 보일 글 하나 (앞머리는 뺌). */
export interface VaultDocument {
	path: string;
	title: string;
	body: string;
}

// 연구 기록이 아닌 폴더: 새 노트의 빈 틀
const SKIPPED_FOLDERS = new Set(["90_Templates"]);

interface CachedFile {
	size: number;
	text: string;
	modified: number;
}

const cache = new Map<string, Map<string, CachedFile>>();

/** 볼트의 마크다운 파일을 모두 읽는다. 점으로 시작하는 폴더(.obsidian, .trash)와 노트 틀은 뺀다. */
export async function readVaultFiles(vaultRoot: string): Promise<VaultFile[]> {
	const before = cache.get(vaultRoot) ?? new Map<string, CachedFile>();
	const found = await Promise.all(
		(await markdownPaths(vaultRoot)).map(async (path) => {
			const file = await readCached(join(vaultRoot, path), before.get(path));
			return file === undefined ? undefined : { path, ...file };
		}),
	);
	const files = found.filter((file) => file !== undefined);
	// 지워진 파일은 여기서 빠진다
	cache.set(vaultRoot, new Map(files.map((file) => [file.path, file])));
	return files;
}

async function readCached(path: string, cached: CachedFile | undefined): Promise<CachedFile | undefined> {
	try {
		const { size, mtimeMs: modified } = await stat(path);
		if (cached?.size === size && cached.modified === modified) return cached;
		return { size, modified, text: await readFile(path, "utf8") };
	} catch (error) {
		// 목록을 읽은 뒤 Obsidian에서 지우거나 이름을 바꾼 파일
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

/** 볼트의 마크다운 파일 경로 (볼트 안, 구분자 /). */
export async function markdownPaths(vaultRoot: string, folder = ""): Promise<string[]> {
	const items = await readdir(join(vaultRoot, folder), { withFileTypes: true });
	const nested = await Promise.all(
		items.map(async (item) => {
			if (item.name.startsWith(".") || SKIPPED_FOLDERS.has(item.name)) return [];
			const path = folder === "" ? item.name : `${folder}/${item.name}`;
			if (item.isDirectory()) return markdownPaths(vaultRoot, path);
			return item.isFile() && item.name.endsWith(".md") ? [path] : [];
		}),
	);
	return nested.flat();
}

/** 볼트 안 마크다운 하나를 화면용으로. 화면이 보낸 경로라, 볼트 밖이나 숨은 폴더를 가리키면 undefined. */
export async function readVaultDocument(vaultRoot: string, path: string): Promise<VaultDocument | undefined> {
	if (!isVaultPath(path)) return undefined;
	try {
		const root = await realpath(vaultRoot);
		const file = await realpath(join(root, path));
		// 링크를 따라가 볼트 밖으로 나가는 것도 막는다
		const inside = relative(root, file);
		if (isAbsolute(inside) || !isVaultPath(inside.split(sep).join("/"))) return undefined;
		return { path, title: titleOf(path), body: bodyOf(await readFile(file, "utf8")) };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

/** 볼트 안 마크다운의 경로 모양인가 (구분자 /, 숨은 폴더 아님). */
export function isVaultPath(path: string): boolean {
	return (
		path.endsWith(".md") &&
		!/[\\:\0]/.test(path) &&
		path.split("/").every((part) => part !== "" && !part.startsWith("."))
	);
}

/** 파일 이름에서 .md를 뺀 제목. _project.md는 프로젝트 폴더 이름. */
export function titleOf(path: string): string {
	const parts = path.split("/");
	const name = parts.at(-1)?.replace(/\.md$/, "") ?? path;
	return name === "_project" ? (parts.at(-2) ?? name) : name;
}

function bodyOf(text: string): string {
	try {
		return parseFrontmatter(text).body.trim();
	} catch {
		return text.trim();
	}
}
