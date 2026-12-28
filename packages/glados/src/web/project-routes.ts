// 프로젝트 화면의 API: 읽기, 할 일 추가·고치기·지우기, 일정 추가·지우기, 연구노트 읽기·쓰기·고치기. 쓰기는 모두 추적 쓰기(vault/tracked-write.ts).
//   POST /api/projects                        {name, code?, github?}  새 프로젝트 (_project.md)
//   GET  /api/projects/<p>                    화면 데이터
//   POST /api/projects/<p>/tasks              {title, due?, priority?}
//   PUT  /api/projects/<p>/tasks              {seen: {line, raw, description}, title, due?, priority?, description}
//   DELETE /api/projects/<p>/tasks            {seen}
//   POST /api/projects/<p>/tasks/status       {line, raw, status}
//   POST /api/projects/<p>/events             {title, date, end?, time?, weekly?}  calendar.md에 한 줄
//   DELETE /api/projects/<p>/events           {raw}
//   GET  /api/projects/<p>/notes/<file>       {file, content, hash}
//   POST /api/projects/<p>/notes              {date, title, body, task?}
//   PUT  /api/projects/<p>/notes/<file>       {content, baseHash}
//   DELETE /api/projects/<p>/notes/<file>     {baseHash}  볼트의 .trash/로 옮김
//   POST /api/projects/<p>/attachments        (이미지 본문) → {file}
//   GET  /api/projects/<p>/attachments/<file> 이미지
//   POST /api/projects/<p>/code               {folder}  작업 폴더를 _project.md 앞머리 code:에 더함
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { repoName } from "../github/activity.ts";
import { readImage, saveImage } from "../vault/attachments.ts";
import { appendEvent, eventLine, removeEvent } from "../vault/calendar-edit.ts";
import { createProject, isNewProjectName } from "../vault/new-project.ts";
import { createNote, readNote, saveNote, trashNote } from "../vault/notes.ts";
import { CALENDAR_FILE, PROJECT_FILE, projectDir, TASKS_FILE } from "../vault/paths.ts";
import { addCodeFolder } from "../vault/project.ts";
import { buildProjectView, isSafeProjectName } from "../vault/project-view.ts";
import {
	appendTask,
	editTask,
	isSettableStatus,
	removeTask,
	type SeenTask,
	setTaskStatus,
} from "../vault/task-edit.ts";
import type { TaskPriority } from "../vault/tasks.ts";
import { localDate } from "../vault/today.ts";
import { createFile, editFile, readCurrent, type WriteResult } from "../vault/tracked-write.ts";
import { localFolder, vaultFolder } from "../work/folder.ts";
import { readBytes, readJson, sendJson, sendText, stringField } from "./http.ts";

/** 볼트 위치와 쓰기 기록 위치. */
export interface ProjectApiContext {
	vaultRoot: string;
	ledgerPath: string;
	/** 작업 폴더를 ~로 줄일 홈 폴더들 */
	homeDirs: string[];
}

const PROJECT_PATH =
	/^\/api\/projects\/([^/]+)(?:\/(tasks\/status|tasks|events|notes|code|attachments)(?:\/([^/]+))?)?$/;

/** /api/projects/... 요청이면 처리하고 true, 아니면 false. */
export async function handleProjectApi(
	request: IncomingMessage,
	response: ServerResponse,
	path: string,
	context: ProjectApiContext,
): Promise<boolean> {
	if (path === "/api/projects" && request.method === "POST") {
		await newProject(request, response, context);
		return true;
	}
	const found = PROJECT_PATH.exec(path);
	if (found === null) return false;
	const project = decodeURIComponent(found[1]);
	const file = found[3] === undefined ? undefined : decodeURIComponent(found[3]);
	if (!isSafeProjectName(project)) {
		sendJson(response, 400, { error: "bad project name" });
		return true;
	}
	const today = localDate(new Date());
	const key = `${request.method} ${found[2] ?? ""}${file === undefined ? "" : "/*"}`;
	switch (key) {
		case "GET ": {
			const view = await buildProjectView(context.vaultRoot, project, today);
			sendJson(response, view === undefined ? 404 : 200, view ?? { error: "no such project" });
			return true;
		}
		case "POST tasks":
			await addTask(request, response, project, context);
			return true;
		case "PUT tasks":
		case "DELETE tasks":
			await changeTask(request, response, project, context);
			return true;
		case "POST tasks/status":
			await changeStatus(request, response, project, today, context);
			return true;
		case "POST events":
			await addEvent(request, response, project, context);
			return true;
		case "DELETE events": {
			const raw = stringField(await readJson(request), "raw");
			const path = join(projectDir(context.vaultRoot, project), CALENDAR_FILE);
			if (raw === undefined) sendJson(response, 400, { error: "bad event" });
			else
				sendWriteResult(response, await editFile(path, (text) => removeEvent(text, raw), context.ledgerPath), 200);
			return true;
		}
		case "GET notes/*": {
			const note = await readNote(context.vaultRoot, project, file ?? "");
			sendJson(response, note === undefined ? 404 : 200, note ?? { error: "no such note" });
			return true;
		}
		case "POST notes":
			await newNote(request, response, project, today, context);
			return true;
		case "PUT notes/*":
			await editNote(request, response, project, file ?? "", context);
			return true;
		case "DELETE notes/*": {
			const baseHash = stringField(await readJson(request), "baseHash");
			if (baseHash === undefined) sendJson(response, 400, { error: "bad note" });
			else
				sendWriteResult(
					response,
					await trashNote(context.vaultRoot, project, file ?? "", baseHash, context.ledgerPath),
					200,
				);
			return true;
		}
		case "POST attachments":
			await addImage(request, response, project, context);
			return true;
		case "GET attachments/*": {
			const image = await readImage(context.vaultRoot, project, file ?? "");
			if (image === undefined) sendJson(response, 404, { error: "no such image" });
			else sendText(response, 200, image.type, image.bytes);
			return true;
		}
		case "POST code":
			await addCode(request, response, project, context);
			return true;
		default:
			sendJson(response, 404, { error: "not found" });
			return true;
	}
}

async function newProject(
	request: IncomingMessage,
	response: ServerResponse,
	context: ProjectApiContext,
): Promise<void> {
	const body = await readJson(request);
	const name = (stringField(body, "name") ?? "").trim().normalize("NFC");
	if (!isNewProjectName(name)) return sendJson(response, 400, { error: "bad project name" });
	const given = Array.isArray(body.code) ? body.code.filter((folder) => typeof folder === "string") : [];
	const code = given.map((folder) => codeFolder(folder, context.homeDirs) ?? serverPath(folder));
	const bad = code.indexOf(undefined);
	if (bad >= 0) return sendJson(response, 400, { error: "bad folder", detail: given[bad] });
	const repository = stringField(body, "github")?.trim() ?? "";
	const github = repository === "" ? undefined : repoName(repository);
	if (repository !== "" && github === undefined) return sendJson(response, 400, { error: "bad repository" });
	const project = { name, code: [...new Set(code.filter((folder) => folder !== undefined))], github };
	const result = await createProject(context.vaultRoot, project, localDate(new Date()), context.ledgerPath);
	if (result.kind !== "ok") return sendWriteResult(response, result, 201);
	sendJson(response, 201, { name });
}

/** 화면에서 받은 폴더를 _project.md에 적을 모양으로 (홈 아래는 ~). 폴더 경로가 아니면 undefined. */
function codeFolder(given: string, homeDirs: string[]): string | undefined {
	const path = given.trim();
	const home = homeDirs.find((homeDir) => vaultFolder(path, homeDir).startsWith("~")) ?? "";
	const folder = vaultFolder(path, home);
	return localFolder(folder, home) === undefined || /[\r\n]/.test(folder) ? undefined : folder;
}

/** "<서버 별칭>:~/폴더". 아니면 undefined. */
function serverPath(given: string): string | undefined {
	const path = given.trim();
	return /^[\w.-]+:[~/][^\r\n]*$/.test(path) ? path : undefined;
}

const PRIORITIES: TaskPriority[] = ["highest", "high", "medium", "low", "lowest"];

async function addTask(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	context: ProjectApiContext,
): Promise<void> {
	const body = await readJson(request);
	const title = stringField(body, "title")?.trim() ?? "";
	const due = stringField(body, "due");
	const priority = PRIORITIES.find((value) => value === body.priority);
	if (title === "") return sendJson(response, 400, { error: "empty title" });
	if (due !== undefined && due !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(due))
		return sendJson(response, 400, { error: "bad due date" });
	const path = join(projectDir(context.vaultRoot, project), TASKS_FILE);
	const task = { title, due: due === "" ? undefined : due, priority };
	sendWriteResult(response, await appendTo(path, "", (text) => appendTask(text, task), context.ledgerPath), 201);
}

/** 할 일 하나를 고치거나(PUT) 지운다(DELETE). seen = 화면이 본 그 할 일. */
async function changeTask(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	context: ProjectApiContext,
): Promise<void> {
	const body = await readJson(request);
	const seen = seenTask(body.seen);
	if (seen === undefined) return sendJson(response, 400, { error: "bad task" });
	const path = join(projectDir(context.vaultRoot, project), TASKS_FILE);
	if (request.method === "DELETE") {
		const removed = await editFile(path, (text) => removeTask(text, seen), context.ledgerPath);
		return sendWriteResult(response, removed, 200);
	}
	const change = {
		title: stringField(body, "title") ?? "",
		due: stringField(body, "due"),
		priority: PRIORITIES.find((value) => value === body.priority),
		description: textLines(body.description) ?? [],
	};
	// 적은 값이 틀린 것과 그사이 볼트에서 바뀐 것을 가른다
	if (editTask(`- [ ] ${seen.raw}`, { ...seen, line: 0, description: [] }, change) === undefined)
		return sendJson(response, 400, { error: "bad task" });
	sendWriteResult(response, await editFile(path, (text) => editTask(text, seen, change), context.ledgerPath), 200);
}

function seenTask(value: unknown): SeenTask | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { line, raw, description } = value as Record<string, unknown>;
	const lines = textLines(description);
	if (!Number.isInteger(line) || typeof raw !== "string" || lines === undefined) return undefined;
	return { line: line as number, raw, description: lines };
}

function textLines(value: unknown): string[] | undefined {
	if (!Array.isArray(value) || value.some((line) => typeof line !== "string" || /[\r\n]/.test(line))) return undefined;
	return value as string[];
}

/** 글에 붙인다. 파일이 없으면 empty에 붙여 새로 만든다 (그사이 누가 만들었으면 그 파일에 붙인다). */
async function appendTo(
	path: string,
	empty: string,
	append: (text: string) => string,
	ledgerPath: string,
): Promise<WriteResult> {
	if ((await readCurrent(path)) === undefined) {
		const created = await createFile(path, append(empty), ledgerPath);
		if (created.kind !== "exists") return created;
	}
	return editFile(path, append, ledgerPath);
}

async function addEvent(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	context: ProjectApiContext,
): Promise<void> {
	const body = await readJson(request);
	const line = eventLine({
		title: stringField(body, "title") ?? "",
		date: stringField(body, "date") ?? "",
		end: stringField(body, "end"),
		time: stringField(body, "time"),
		weekly: body.weekly === true,
	});
	if (line === undefined) return sendJson(response, 400, { error: "bad event" });
	const path = join(projectDir(context.vaultRoot, project), CALENDAR_FILE);
	const append = (text: string) => appendEvent(text, line);
	sendWriteResult(response, await appendTo(path, "# 일정\n\n", append, context.ledgerPath), 201);
}

async function changeStatus(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	today: string,
	context: ProjectApiContext,
): Promise<void> {
	const body = await readJson(request);
	const line = body.line;
	const raw = stringField(body, "raw");
	if (typeof line !== "number" || !Number.isInteger(line) || raw === undefined || !isSettableStatus(body.status))
		return sendJson(response, 400, { error: "bad status change" });
	const status = body.status;
	const path = join(projectDir(context.vaultRoot, project), TASKS_FILE);
	sendWriteResult(
		response,
		await editFile(path, (text) => setTaskStatus(text, line, raw, status, today), context.ledgerPath),
		200,
	);
}

async function newNote(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	today: string,
	context: ProjectApiContext,
): Promise<void> {
	const body = await readJson(request);
	const date = stringField(body, "date") ?? today;
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return sendJson(response, 400, { error: "bad date" });
	const task = stringField(body, "task");
	// 앞머리에 그대로 들어가므로 할 일 번호 모양만
	if (task !== undefined && !/^[\w-]+$/.test(task)) return sendJson(response, 400, { error: "bad task id" });
	const file = await createNote(
		context.vaultRoot,
		project,
		{ date, title: stringField(body, "title") ?? "", body: stringField(body, "body") ?? "", task },
		context.ledgerPath,
	);
	sendJson(response, 201, { file });
}

// 붙인 이미지 한 장의 상한
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

async function addImage(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	context: ProjectApiContext,
): Promise<void> {
	const bytes = await readBytes(request, MAX_IMAGE_BYTES);
	if (bytes === undefined) return sendJson(response, 413, { error: "image over 10 MB" });
	const image = { type: request.headers["content-type"] ?? "", bytes };
	const file = await saveImage(context.vaultRoot, project, image, new Date(), context.ledgerPath);
	if (file === undefined) return sendJson(response, 415, { error: "not a supported image" });
	sendJson(response, 201, { file });
}

async function editNote(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	file: string,
	context: ProjectApiContext,
): Promise<void> {
	const body = await readJson(request);
	const content = stringField(body, "content");
	const baseHash = stringField(body, "baseHash");
	if (content === undefined || baseHash === undefined) return sendJson(response, 400, { error: "bad note" });
	sendWriteResult(
		response,
		await saveNote(context.vaultRoot, project, file, content, baseHash, context.ledgerPath),
		200,
	);
}

/** 작업 폴더 한 줄을 _project.md 앞머리에 더한다. 이미 있는 폴더거나 더할 수 없는 모양이면 409 (연구원님이 Obsidian에서 고침). */
async function addCode(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	context: ProjectApiContext,
): Promise<void> {
	const given = stringField(await readJson(request), "folder") ?? "";
	const folder = codeFolder(given, context.homeDirs) ?? serverPath(given);
	if (folder === undefined) return sendJson(response, 400, { error: "bad folder" });
	const path = join(projectDir(context.vaultRoot, project), PROJECT_FILE);
	sendWriteResult(response, await editFile(path, (text) => addCodeFolder(text, folder), context.ledgerPath), 200);
}

/** 쓰기 결과를 응답으로. 그사이 볼트에서 바뀐 것은 409: 화면이 다시 읽고 연구원님께 알린다. */
export function sendWriteResult(response: ServerResponse, result: WriteResult, okStatus: number): void {
	const [status, body] = writeResponse(result, okStatus);
	sendJson(response, status, body);
}

function writeResponse(result: WriteResult, okStatus: number): [number, unknown] {
	switch (result.kind) {
		case "ok":
			return [okStatus, { ok: true, hash: result.hash }];
		case "conflict":
			return [409, { error: "changed in the vault since you loaded it" }];
		case "exists":
			return [409, { error: "already exists" }];
		case "missing":
			return [404, { error: "not found" }];
	}
}
