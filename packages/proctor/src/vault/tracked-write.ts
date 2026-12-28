// 볼트에 쓰는 유일한 길 (CLAUDE.md 3번 "추적 쓰기"): 연구원님 글을 덮어쓰지 않고, 쓴 파일의 해시를 기록한다.
// - 새 파일은 없을 때만 만든다
// - 고칠 때는 읽은 뒤 그사이 바뀌지 않았을 때만 쓴다 (Obsidian에서 동시에 고친 것을 지키려고)
// - 임시 파일에 쓴 뒤 바꿔치기해 반쪽 파일이 남지 않게 한다

import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, copyFile, link, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { dataFolder } from "../old-names.ts";

/** 쓰기 결과. conflict = 읽은 뒤 누가 고침, exists = 만들려는 파일이 이미 있음, missing = 고칠 파일이 없음. */
export type WriteResult =
	| { kind: "ok"; hash: string }
	| { kind: "conflict" }
	| { kind: "exists" }
	| { kind: "missing" };

// Obsidian이 볼트 안에서 지운 글을 두는 곳
const TRASH_DIR = ".trash";

/** Proctor가 볼트에 쓴 기록이 남는 파일. */
export function defaultLedgerPath(): string {
	return join(dataFolder(), "vault-writes.json");
}

/** 글의 해시 (화면이 읽은 판을 알려 줄 때 쓴다). */
export function contentHash(text: string | Uint8Array): string {
	return createHash("sha256").update(text).digest("hex");
}

/** 없을 때만 새 파일을 만든다. 폴더가 없으면 만든다. */
export async function createFile(
	path: string,
	content: string | Uint8Array,
	ledgerPath: string,
	action: LedgerEntry["action"] = "create",
): Promise<WriteResult> {
	await mkdir(dirname(path), { recursive: true });
	const temp = await writeTemp(path, content);
	try {
		await moveIfAbsent(temp, path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") return { kind: "exists" };
		throw error;
	} finally {
		await unlink(temp).catch(() => {});
	}
	return record(path, content, action, ledgerPath);
}

/** temp의 글로 path를 만든다. path가 이미 있으면 EEXIST로 실패한다: "확인하고 쓰기" 사이에 누가 만들어도 덮어쓰지 않는다. */
async function moveIfAbsent(temp: string, path: string): Promise<void> {
	try {
		await link(temp, path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") throw error;
		// Google Drive 드라이브처럼 link가 없는 디스크 (12-27 진짜 볼트에서 확인, 오류 이름은 디스크마다 다르다)
		await copyFile(temp, path, constants.COPYFILE_EXCL);
	}
}

/** 파일의 지금 글이 expectedHash와 같을 때만 content로 바꾼다. */
export async function replaceIfUnchanged(
	path: string,
	expectedHash: string,
	content: string,
	ledgerPath: string,
	action: LedgerEntry["action"] = "replace",
): Promise<WriteResult> {
	const current = await readCurrent(path);
	if (current === undefined) return { kind: "missing" };
	if (contentHash(current) !== expectedHash) return { kind: "conflict" };
	await rename(await writeTemp(path, content), path);
	return record(path, content, action, ledgerPath);
}

/** 파일의 지금 글이 expectedHash와 같을 때만 볼트의 .trash/로 옮긴다 (Obsidian의 볼트 휴지통과 같은 곳, 지우지 않는다). */
export async function trashIfUnchanged(
	vaultRoot: string,
	path: string,
	expectedHash: string,
	ledgerPath: string,
): Promise<WriteResult> {
	const current = await readCurrent(path);
	if (current === undefined) return { kind: "missing" };
	if (contentHash(current) !== expectedHash) return { kind: "conflict" };
	const trash = join(vaultRoot, TRASH_DIR);
	await mkdir(trash, { recursive: true });
	const target = await freePath(trash, basename(path));
	await rename(path, target);
	return record(target, current, "trash", ledgerPath);
}

/** 파일의 지금 글이 expectedHash와 같을 때만 to로 옮긴다. to가 이미 있으면 exists. */
export async function moveIfUnchanged(
	path: string,
	to: string,
	expectedHash: string,
	ledgerPath: string,
): Promise<WriteResult> {
	const current = await readCurrent(path);
	if (current === undefined) return { kind: "missing" };
	if (contentHash(current) !== expectedHash) return { kind: "conflict" };
	await mkdir(dirname(to), { recursive: true });
	try {
		await moveIfAbsent(path, to);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") return { kind: "exists" };
		throw error;
	}
	await unlink(path);
	return record(to, current, "edit", ledgerPath);
}

/** 고치기 전의 글을 볼트의 .trash/에 name으로 남긴다. */
export async function keepCopy(vaultRoot: string, name: string, content: string, ledgerPath: string): Promise<void> {
	const trash = join(vaultRoot, TRASH_DIR);
	await mkdir(trash, { recursive: true });
	await createFile(await freePath(trash, name), content, ledgerPath, "trash");
}

/** 폴더 안에서 아직 없는 이름. 있으면 " (2)", " (3)"…을 붙인다 (앞서 버린 같은 이름의 글을 덮지 않게). */
async function freePath(dir: string, file: string): Promise<string> {
	const extension = extname(file);
	for (let copy = 1; ; copy++) {
		const path = join(dir, copy === 1 ? file : `${basename(file, extension)} (${copy})${extension}`);
		try {
			await access(path);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return path;
			throw error;
		}
	}
}

/** 지금 글에 edit을 적용해 쓴다. edit이 undefined를 돌려주면(고칠 줄이 바뀜 등) conflict. */
export async function editFile(
	path: string,
	edit: (current: string) => string | undefined,
	ledgerPath: string,
): Promise<WriteResult> {
	const current = await readCurrent(path);
	if (current === undefined) return { kind: "missing" };
	const next = edit(current);
	if (next === undefined) return { kind: "conflict" };
	return replaceIfUnchanged(path, contentHash(current), next, ledgerPath);
}

/** 파일이 없으면 undefined. */
export async function readCurrent(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

// 같은 폴더에 숨은 임시 파일 (같은 디스크라야 rename이 한 번에 바뀐다)
async function writeTemp(path: string, content: string | Uint8Array): Promise<string> {
	const temp = join(dirname(path), `.${basename(path)}.proctor-${randomBytes(4).toString("hex")}`);
	await writeFile(temp, content, { flag: "wx" });
	return temp;
}

interface LedgerEntry {
	hash: string;
	at: string;
	/** edit = 연구원님이 Proctor에게 시켜 고침. 저절로 쓴 글이 아니라 연구원님 글로 친다 */
	action: "create" | "replace" | "trash" | "edit";
}

/** Proctor가 저절로 쓴 글(작업 기록 등)의 해시. 쓴 적이 없거나, 그 뒤 연구원님이 시켜 고쳤으면 undefined (다시 써서 지우지 않게). */
export async function recordedHash(path: string, ledgerPath: string): Promise<string | undefined> {
	const entry = (await readLedger(ledgerPath))[path];
	return entry?.action === "edit" ? undefined : entry?.hash;
}

/** 쓰기 기록을 읽는다. 깨졌으면 빈 기록 (기록은 캐시, 볼트가 원본). */
async function readLedger(ledgerPath: string): Promise<Record<string, LedgerEntry>> {
	try {
		const parsed: unknown = JSON.parse((await readCurrent(ledgerPath)) ?? "{}");
		if (typeof parsed === "object" && parsed !== null && "files" in parsed && typeof parsed.files === "object")
			return parsed.files as Record<string, LedgerEntry>;
	} catch {
		// 깨진 기록은 새로 시작한다
	}
	return {};
}

// 기록 파일은 하나라, 동시에 쓰면 앞 기록이 사라진다. 이 프로그램 안에서는 차례로 쓴다
let lastRecord: Promise<unknown> = Promise.resolve();

/** 쓴 파일과 해시를 기록에 남긴다. */
function record(
	path: string,
	content: string | Uint8Array,
	action: LedgerEntry["action"],
	ledgerPath: string,
): Promise<WriteResult> {
	const next = lastRecord.then(() => writeRecord(path, content, action, ledgerPath));
	lastRecord = next.catch(() => {});
	return next;
}

async function writeRecord(
	path: string,
	content: string | Uint8Array,
	action: LedgerEntry["action"],
	ledgerPath: string,
): Promise<WriteResult> {
	const hash = contentHash(content);
	const files = await readLedger(ledgerPath);
	files[path] = { hash, at: new Date().toISOString(), action };
	await mkdir(dirname(ledgerPath), { recursive: true });
	await writeFile(ledgerPath, `${JSON.stringify({ version: 1, files }, null, "\t")}\n`);
	return { kind: "ok", hash };
}
