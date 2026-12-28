// Proctor가 볼트의 마크다운을 정리하는 동작: 목록, 읽기, 고치기, 덧붙이기, 옮기기(링크까지), 버리기 (docs/record.md 2-1).
// 연구원님 글이 바뀌는 일은 approve로 먼저 묻고, 앞 글을 볼트의 .trash/에 남긴다. 덧붙이기만 하는 일은 묻지 않는다.
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { t } from "../language.ts";
import { isVaultPath, markdownPaths, readVaultFiles } from "../search/vault-files.ts";
import { workLogDate } from "../work/work-log.ts";
import { CALENDAR_FILE, FINDINGS_FILE, PROJECT_FILE, PROJECTS_DIR, TASKS_FILE } from "./paths.ts";
import {
	contentHash,
	createFile,
	keepCopy,
	moveIfUnchanged,
	readCurrent,
	replaceIfUnchanged,
	trashIfUnchanged,
	type WriteResult,
} from "./tracked-write.ts";

/** 볼트를 고치는 데 필요한 것. */
export interface Organizer {
	vaultRoot: string;
	ledgerPath: string;
	/** 연구원님께 보일 글과, 이번 답 동안 모두 허락해도 되는 일인가. 허락하지 않으면 false */
	approve(title: string, canAllowAll: boolean): Promise<boolean>;
	/** 이번 답에서 이미 앞 글을 남긴 파일. 같은 파일을 여러 번 고쳐도 처음 글 하나만 남긴다 */
	kept: Set<string>;
}

const MAX_LISTED = 100;
// 작은 모델의 맥락(32k)을 아끼려고
const MAX_READ = 12_000;
const NOT_APPROVED =
	"NOT CHANGED. The Researcher did not approve it. Tell them nothing was changed, and do not try again.";

/** 폴더 안의 마크다운 목록 (모델이 읽는 글). */
export async function listNotes(vaultRoot: string, folder = ""): Promise<string> {
	const inside = folderPath(vaultRoot, folder);
	const all = await markdownPaths(vaultRoot);
	const paths = all.filter((path) => inside === "" || path.startsWith(`${inside}/`));
	if (paths.length === 0) {
		const folders = [...new Set(all.map((path) => dirname(path)))].sort().slice(0, MAX_LISTED);
		return [`No notes in "${inside}". Folders with notes:`, ...folders].join("\n");
	}
	const shown = paths.sort().slice(0, MAX_LISTED);
	return [
		`${paths.length} notes${paths.length > shown.length ? ` (showing ${shown.length}; list one folder at a time)` : ""}:`,
		...shown,
	].join("\n");
}

/** 노트의 글 그대로 (모델이 고칠 글을 베낄 수 있게). 길면 앞부분만. */
export async function readVaultNote(vaultRoot: string, path: string): Promise<string> {
	const { path: inside, text } = await openNote(vaultRoot, path);
	const rest = text.length - MAX_READ;
	const cut = rest > 0 ? `\n[${rest} more characters. Use read on ${join(vaultRoot, inside)} for the rest.]` : "";
	return `${inside}\n\n${text.slice(0, MAX_READ)}${cut}`;
}

/** 노트에 딱 한 번 나오는 글을 바꾼다. 앞 글이 그대로 남으면(빈 칸 채우기) 묻지 않는다. */
export async function editNote(organizer: Organizer, path: string, before: string, after: string): Promise<string> {
	const note = await openNote(organizer.vaultRoot, path);
	const [old, next] = [before, after].map((text) => withLineEnds(text, note.text));
	if (old === "" || old === next) throw new Error("NOT CHANGED. oldText must not be empty or equal to newText.");
	const count = note.text.split(old).length - 1;
	if (count === 0) throw new Error(`NOT CHANGED. oldText is not in ${note.path}. Read the note and copy it exactly.`);
	if (count > 1)
		throw new Error(`NOT CHANGED. oldText is in ${note.path} ${count} times. Include more lines around it.`);
	const changed = note.text.replace(old, () => next);
	if (hasFrontmatter(note.text) && !hasFrontmatter(changed))
		throw new Error("NOT CHANGED. This would break the properties (---) at the top of the note.");
	if (!next.includes(old)) {
		const title = t`${note.path}의 글을 고칩니다.\n\n지금:\n${before.trim()}\n\n바꾼 뒤:\n${after.trim() || t`(지움)`}\n\n고칠까요?`;
		if (!(await organizer.approve(title, true))) throw new Error(NOT_APPROVED);
		await keepOnce(organizer, note);
	}
	done(await replaceIfUnchanged(note.file, contentHash(note.text), changed, organizer.ledgerPath, "edit"), note.path);
	return `Changed ${note.path}.`;
}

/** 노트 끝이나 제목 아래에 덧붙인다. 노트가 없으면 묻고 만든다. 있던 글은 그대로다. */
export async function addToNote(
	organizer: Organizer,
	path: string,
	text: string,
	heading: string | undefined,
): Promise<string> {
	if (text.trim() === "") throw new Error("NOT CHANGED. text is empty.");
	const { path: inside, file } = await findNote(organizer.vaultRoot, path);
	const current = await readCurrent(file);
	if (current === undefined) {
		if (!inside.includes("/")) throw new Error(`There is no note "${inside}". To create one, give its folder too.`);
		const start = heading === undefined ? "" : `## ${headingName(heading)}\n\n`;
		await refuseNewProject(organizer.vaultRoot, inside);
		const content = `${start}${text.trim()}\n`;
		const title = t`새 노트를 만듭니다.\n\n${inside}\n\n${content.trim()}\n\n만들까요?`;
		if (!(await organizer.approve(title, true))) throw new Error(NOT_APPROVED);
		done(await createFile(file, content, organizer.ledgerPath, "edit"), inside);
		return `Created ${inside}.`;
	}
	const next = insertText(current, text.trim(), heading);
	if (next === undefined) throw new Error(`NOT CHANGED. ${inside} has no heading "${heading}". Read the note first.`);
	done(await replaceIfUnchanged(file, contentHash(current), next, organizer.ledgerPath, "edit"), inside);
	return `Added to ${inside}.`;
}

/** heading 아래(다음 같은 단계 제목 앞)나 끝에 넣은 글. 그 제목이 없으면 undefined. */
export function insertText(current: string, text: string, heading: string | undefined): string | undefined {
	const lines = current.split(/\r?\n/);
	const headings = headingLines(lines);
	let end = lines.length;
	if (heading !== undefined) {
		const found = headings.find(({ name }) => name === headingName(heading));
		if (found === undefined) return undefined;
		end = headings.find(({ line, level }) => line > found.line && level <= found.level)?.line ?? lines.length;
	}
	const above = lines.slice(0, end);
	while (above.at(-1)?.trim() === "") above.pop();
	const below = lines.slice(end);
	// 목록에 목록 줄을 더할 때는 빈 줄로 끊지 않는다
	const isList = (line: string | undefined) => /^\s*(?:[-*+]|\d+\.)\s/.test(line ?? "");
	const gap = above.length === 0 || (isList(above.at(-1)) && isList(text)) ? [] : [""];
	const merged = [...above, ...gap, ...text.split(/\r?\n/), "", ...below].join("\n");
	return withLineEnds(below.length === 0 ? merged.replace(/\n+$/, "\n") : merged, current);
}

/** 글의 제목들 (코드 블록 안은 뺀다). line은 0부터. */
export function headingLines(lines: string[]): { line: number; level: number; name: string }[] {
	let fence: string | undefined;
	return lines.flatMap((text, line) => {
		const mark = /^\s*(```|~~~)/.exec(text)?.[1];
		if (mark !== undefined && (fence === undefined || fence === mark)) fence = fence === undefined ? mark : undefined;
		const found = fence === undefined ? /^(#{1,6})\s+(.+?)\s*$/.exec(text) : null;
		return found === null ? [] : [{ line, level: found[1].length, name: found[2] }];
	});
}

function headingName(heading: string): string {
	return heading.replace(/^#+\s*/, "").trim();
}

/** 노트를 옮기거나 이름을 바꾸고, 다른 노트의 [[링크]]를 따라 고친다. */
export async function moveNote(organizer: Organizer, from: string, to: string): Promise<string> {
	const { vaultRoot, ledgerPath } = organizer;
	const note = await openNote(vaultRoot, from);
	// 이름만 주면 같은 폴더에서 이름만 바꾼다
	const isName = !/[\\/]/.test(to);
	const target = await notePath(vaultRoot, isName ? `${dirname(note.path)}/${to.replace(/\.md$/, "")}.md` : to);
	refuseFixed(note.path);
	refuseFixed(target.path);
	await refuseNewProject(vaultRoot, target.path);
	if ((await readCurrent(target.file)) !== undefined)
		throw new Error(`NOT MOVED. ${target.path} already exists. Choose another name.`);
	const files = await readVaultFiles(vaultRoot);
	const relink = linkChanger(
		note.path,
		target.path,
		files.map((file) => file.path),
	);
	const linking = files.filter((file) => file.path !== note.path && relink(file.text) !== file.text);
	const links =
		linking.length === 0
			? ""
			: t`\n링크를 고칠 노트 ${linking.length}개: ${linking.map((file) => file.path).join(", ")}`;
	const title = t`노트를 옮깁니다.\n\n${note.path}\n→ ${target.path}${links}\n\n옮길까요?`;
	if (!(await organizer.approve(title, true))) throw new Error(NOT_APPROVED);
	done(await moveIfUnchanged(note.file, target.file, contentHash(note.text), ledgerPath), note.path);
	const missed: string[] = [];
	for (const { path } of linking) {
		const file = join(vaultRoot, path);
		const current = await readCurrent(file);
		const next = current === undefined ? undefined : relink(current);
		if (current === undefined || next === undefined || next === current) continue;
		await keepOnce(organizer, { path, file, text: current });
		const result = await replaceIfUnchanged(file, contentHash(current), next, ledgerPath, "edit");
		if (result.kind !== "ok") missed.push(path);
	}
	return [
		`Moved ${note.path} to ${target.path}. Updated links in ${linking.length - missed.length} notes.`,
		...(missed.length === 0 ? [] : [`Links NOT updated in: ${missed.join(", ")}`]),
	].join("\n");
}

/** 노트를 볼트의 .trash/로 옮긴다. 늘 묻는다. */
export async function trashVaultNote(organizer: Organizer, path: string): Promise<string> {
	const note = await openNote(organizer.vaultRoot, path);
	refuseFixed(note.path);
	const title = t`노트를 볼트의 .trash 폴더로 옮깁니다. 거기서 되살릴 수 있습니다.\n\n${note.path}\n\n옮길까요?`;
	if (!(await organizer.approve(title, false))) throw new Error(NOT_APPROVED);
	done(
		await trashIfUnchanged(organizer.vaultRoot, note.file, contentHash(note.text), organizer.ledgerPath),
		note.path,
	);
	return `Moved ${note.path} to .trash.`;
}

/** from을 가리키는 [[링크]]를 to로 바꾸는 함수. 같은 이름의 노트가 또 있으면 이름만 적은 링크는 어느 것인지 몰라 두고, 경로를 적은 것만 고친다. */
export function linkChanger(from: string, to: string, paths: string[]): (text: string) => string {
	const bare = (path: string) => path.replace(/\.md$/, "");
	const nameOf = (path: string) => bare(path).split("/").at(-1) ?? path;
	const same = (path: string, name: string) => nameOf(path).toLowerCase() === name.toLowerCase();
	const isOnly = paths.filter((path) => same(path, nameOf(from))).length === 1;
	const isTaken = paths.some((path) => path !== from && same(path, nameOf(to)));
	const newName = isTaken ? bare(to) : nameOf(to);
	return (text) =>
		text.replace(/\[\[([^\]|#^\\\n]+)((?:\\?\||[#^])[^\]\n]*)?\]\]/g, (link, target: string, rest = "") => {
			const written = bare(target.trim());
			if (written.toLowerCase() === bare(from).toLowerCase() && written.includes("/"))
				return `[[${bare(to)}${rest}]]`;
			return isOnly && same(from, written) ? `[[${newName}${rest}]]` : link;
		});
}

interface OpenNote {
	/** 볼트 안 경로 */
	path: string;
	/** 디스크의 경로 */
	file: string;
	text: string;
}

async function openNote(vaultRoot: string, path: string): Promise<OpenNote> {
	const found = await findNote(vaultRoot, path);
	const text = await readCurrent(found.file);
	if (text === undefined) throw new Error(`There is no note at ${found.path}. Use list_notes to find it.`);
	return { ...found, text };
}

/** 폴더 없이 이름만 주면 그 이름의 노트를 찾는다 (작은 모델은 이름만 준다). 여럿이면 고르지 않고 알린다. */
async function findNote(vaultRoot: string, path: string): Promise<{ path: string; file: string }> {
	const name = path.trim().replace(/\.md$/, "");
	if (/[\\/]/.test(name)) return notePath(vaultRoot, path);
	const same = (await markdownPaths(vaultRoot)).filter(
		(found) => titleOfFile(found).normalize("NFC").toLowerCase() === name.normalize("NFC").toLowerCase(),
	);
	if (same.length > 1) throw new Error(`Several notes have this name. Give the path: ${same.join(", ")}`);
	return notePath(vaultRoot, same[0] ?? `${name}.md`);
}

/** 모델이 준 경로(볼트 기준이나 전체)를 볼트 안 마크다운으로. 볼트 밖, 숨은 폴더, .md가 아닌 것은 거절한다. */
async function notePath(vaultRoot: string, path: string): Promise<{ path: string; file: string }> {
	const inside = insideVault(vaultRoot, path);
	if (inside === undefined || !isVaultPath(inside) || /[<>:"|?*]|[ .](?:\/|$)/.test(inside))
		throw new Error(
			`"${path}" is not a note path. Use a path inside the vault that ends with .md, without < > : " | ? *`,
		);
	// 링크(바로가기)를 따라가 볼트 밖에 쓰는 것도 막는다. 아직 없는 폴더는 가장 가까운 있는 폴더를 본다
	const root = await realpath(vaultRoot);
	let existing = join(vaultRoot, inside);
	while (!(await exists(existing))) existing = dirname(existing);
	const real = relative(root, await realpath(existing));
	if (isAbsolute(real) || real.split(sep).some((part) => part.startsWith(".")))
		throw new Error(`"${path}" leads outside the vault.`);
	return { path: inside, file: join(vaultRoot, inside) };
}

function folderPath(vaultRoot: string, folder: string): string {
	const inside = insideVault(vaultRoot, folder);
	if (inside === undefined) throw new Error(`"${folder}" is outside the vault.`);
	return inside;
}

/** 볼트 기준 경로 (구분자 /). 볼트 밖이면 undefined. */
export function insideVault(vaultRoot: string, path: string): string | undefined {
	const inside = relative(vaultRoot, resolve(vaultRoot, path.trim()));
	return isAbsolute(inside) || inside.split(sep)[0] === ".." ? undefined : inside.split(sep).join("/");
}

async function exists(path: string): Promise<boolean> {
	return stat(path).then(
		() => true,
		() => false,
	);
}

/** 이 자리에 있어야 Proctor가 읽는 파일과, 없으면 다시 만드는 파일은 옮기거나 버리지 않는다. */
function refuseFixed(path: string): void {
	const [top, , ...rest] = path.split("/");
	const name = rest.at(-1) ?? "";
	const isFixed = rest.length === 1 && [PROJECT_FILE, TASKS_FILE, CALENDAR_FILE, FINDINGS_FILE].includes(name);
	if (top === PROJECTS_DIR && (isFixed || workLogDate(name) !== undefined))
		throw new Error(`NOT CHANGED. Proctor needs ${path} at this place. It can be edited, but not moved or deleted.`);
}

function titleOfFile(path: string): string {
	return basename(path, ".md");
}

/** 프로젝트 이름을 잘못 적어 새 프로젝트 폴더가 생기지 않게 한다. */
async function refuseNewProject(vaultRoot: string, path: string): Promise<void> {
	const [top, project] = path.split("/");
	if (top !== PROJECTS_DIR || (await exists(join(vaultRoot, top, project)))) return;
	const known = [...new Set((await markdownPaths(vaultRoot, PROJECTS_DIR)).map((found) => found.split("/")[1]))];
	throw new Error(`NOT CHANGED. There is no project "${project}". Projects: ${known.join(", ")}`);
}

async function keepOnce({ vaultRoot, ledgerPath, kept }: Organizer, note: OpenNote): Promise<void> {
	if (kept.has(note.path)) return;
	// 버린 노트와 헷갈리지 않게 이름에 적는다 (12-28 시험: 모델이 이 사본을 보고 노트가 이미 지워졌다고 답했다)
	await keepCopy(vaultRoot, `${titleOfFile(note.path)} (${t`고치기 전`}).md`, note.text, ledgerPath);
	kept.add(note.path);
}

function done(result: WriteResult, path: string): void {
	if (result.kind === "ok") return;
	const why = { conflict: "it changed meanwhile. Read it again", exists: "it already exists", missing: "it is gone" };
	throw new Error(`NOT CHANGED. ${path}: ${why[result.kind]}.`);
}

/** 모델은 \n으로 쓴다. 노트가 Windows 줄 끝이면 그것에 맞춘다. */
function withLineEnds(text: string, note: string): string {
	const plain = text.replaceAll("\r\n", "\n");
	return note.includes("\r\n") ? plain.replaceAll("\n", "\r\n") : plain;
}

function hasFrontmatter(text: string): boolean {
	try {
		return Object.keys(parseFrontmatter(text).frontmatter).length > 0;
	} catch {
		return false;
	}
}
