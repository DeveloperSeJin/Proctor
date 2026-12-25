// 프로젝트 화면의 API: 읽기, 할 일 추가·상태 바꾸기, 연구노트 읽기·쓰기·고치기. 쓰기는 모두 추적 쓰기(vault/tracked-write.ts).
//   GET  /api/projects/<p>                    화면 데이터
//   POST /api/projects/<p>/tasks              {title, due?, priority?}
//   POST /api/projects/<p>/tasks/status       {line, raw, status}
//   GET  /api/projects/<p>/notes/<file>       {file, content, hash}
//   POST /api/projects/<p>/notes              {date, title, body}
//   PUT  /api/projects/<p>/notes/<file>       {content, baseHash}
//   POST /api/projects/<p>/code               {folder}  작업 폴더를 _project.md 앞머리 code:에 더함
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createNote, readNote, saveNote } from "../vault/notes.ts";
import { PROJECT_FILE, projectDir, TASKS_FILE } from "../vault/paths.ts";
import { addCodeFolder } from "../vault/project.ts";
import { buildProjectView, isSafeProjectName } from "../vault/project-view.ts";
import { appendTask, isSettableStatus, setTaskStatus } from "../vault/task-edit.ts";
import type { TaskPriority } from "../vault/tasks.ts";
import { localDate } from "../vault/today.ts";
import { createFile, editFile, readCurrent, type WriteResult } from "../vault/tracked-write.ts";
import { readJson, sendJson, stringField } from "./http.ts";

/** 볼트 위치와 쓰기 기록 위치. */
export interface ProjectApiContext {
	vaultRoot: string;
	ledgerPath: string;
}

const PROJECT_PATH = /^\/api\/projects\/([^/]+)(?:\/(tasks\/status|tasks|notes|code)(?:\/([^/]+))?)?$/;

/** /api/projects/... 요청이면 처리하고 true, 아니면 false. */
export async function handleProjectApi(
	request: IncomingMessage,
	response: ServerResponse,
	path: string,
	context: ProjectApiContext,
): Promise<boolean> {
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
		case "POST tasks/status":
			await changeStatus(request, response, project, today, context);
			return true;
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
		case "POST code":
			await addCode(request, response, project, context);
			return true;
		default:
			sendJson(response, 404, { error: "not found" });
			return true;
	}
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
	// tasks.md가 없으면 새로 만든다 (그사이 누가 만들었으면 그 파일에 붙인다)
	let result: WriteResult =
		(await readCurrent(path)) === undefined
			? await createFile(path, appendTask("", task), context.ledgerPath)
			: { kind: "exists" };
	if (result.kind === "exists") result = await editFile(path, (text) => appendTask(text, task), context.ledgerPath);
	sendWriteResult(response, result, 201);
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
	const file = await createNote(
		context.vaultRoot,
		project,
		{ date, title: stringField(body, "title") ?? "", body: stringField(body, "body") ?? "" },
		context.ledgerPath,
	);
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

/** 작업 폴더 한 줄을 _project.md 앞머리에 더한다. 이미 code:가 있으면 409 (연구원님이 Obsidian에서 고침). */
async function addCode(
	request: IncomingMessage,
	response: ServerResponse,
	project: string,
	context: ProjectApiContext,
): Promise<void> {
	// 홈 폴더 아래는 ~로 적는다 (볼트는 여러 컴퓨터에서 쓰고, 사용자 이름을 남기지 않으려고)
	const given = stringField(await readJson(request), "folder")?.trim() ?? "";
	const folder = given.startsWith(`${homedir()}/`) ? `~${given.slice(homedir().length)}` : given;
	if (!/^(~|\/)/.test(folder) || /[\r\n]/.test(folder)) return sendJson(response, 400, { error: "bad folder" });
	const path = join(projectDir(context.vaultRoot, project), PROJECT_FILE);
	sendWriteResult(response, await editFile(path, (text) => addCodeFolder(text, folder), context.ledgerPath), 200);
}

/** 쓰기 결과를 응답으로. 그사이 볼트에서 바뀐 것은 409: 화면이 다시 읽고 연구원님께 알린다. */
function sendWriteResult(response: ServerResponse, result: WriteResult, okStatus: number): void {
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
