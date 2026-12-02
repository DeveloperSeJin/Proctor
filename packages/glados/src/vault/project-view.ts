// 웹 프로젝트 화면(개요·할 일·연구노트)에 보낼 데이터를 볼트에서 모은다 (docs/design.md 8-2).
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { type CalendarEvent, parseCalendar } from "./calendar.ts";
import { listNotes, type NoteSummary } from "./notes.ts";
import { CALENDAR_FILE, PROJECT_FILE, projectDir, TASKS_FILE } from "./paths.ts";
import { type Project, readOptional, readProject } from "./project.ts";
import { parseTasks, type Task } from "./tasks.ts";

/** 프로젝트 화면의 할 일 (줄 번호·원문을 함께 보내 상태를 바꿀 때 그 줄을 가리킨다). */
export interface ProjectTask extends Task {
	overdue: boolean;
}

/** 프로젝트 화면 전체. */
export interface ProjectView {
	project: Project;
	/** _project.md 본문 (목표: 연구 질문·가설·기여) */
	goals: string;
	tasks: ProjectTask[];
	/** 펴지 않은 일정. 화면이 달력 기간에 맞춰 편다 (calendar.ts는 브라우저에서도 돈다) */
	events: CalendarEvent[];
	notes: NoteSummary[];
	warnings: string[];
}

/** 프로젝트 이름이 폴더 하나를 가리키는가 (화면이 보낸 값이라 경로를 벗어나지 못하게). */
export function isSafeProjectName(name: string): boolean {
	return name !== "" && !/[/\\]/.test(name) && !name.startsWith(".") && name !== "..";
}

/** 프로젝트 화면 데이터. 프로젝트 폴더가 없으면 undefined. */
export async function buildProjectView(
	vaultRoot: string,
	name: string,
	today: string,
): Promise<ProjectView | undefined> {
	if (!isSafeProjectName(name) || !(await isFolder(projectDir(vaultRoot, name)))) return undefined;
	const dir = projectDir(vaultRoot, name);
	const calendar = parseCalendar((await readOptional(join(dir, CALENDAR_FILE))) ?? "");
	return {
		project: await readProject(vaultRoot, name),
		goals: goalsOf((await readOptional(join(dir, PROJECT_FILE))) ?? ""),
		tasks: parseTasks((await readOptional(join(dir, TASKS_FILE))) ?? "").map((task) => ({
			...task,
			overdue: task.due !== undefined && task.due < today && task.status !== "done" && task.status !== "cancelled",
		})),
		events: calendar.events,
		notes: await listNotes(vaultRoot, name),
		warnings: calendar.unparsed.map((line) => `일정에서 알아보지 못한 줄: ${line}`),
	};
}

function goalsOf(text: string): string {
	try {
		return parseFrontmatter(text).body.trim();
	} catch {
		return text.trim();
	}
}

async function isFolder(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isDirectory();
	} catch {
		return false;
	}
}
