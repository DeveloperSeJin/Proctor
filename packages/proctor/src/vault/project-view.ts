// 웹 프로젝트 화면(개요·할 일·연구노트)에 보낼 데이터를 볼트에서 모은다 (docs/design.md 8-2).

import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { t } from "../language.ts";
import { type CalendarEvent, parseCalendar } from "./calendar.ts";
import { listNotes, type NoteSummary } from "./notes.ts";
import {
	CALENDAR_FILE,
	EXPERIMENTS_DIR,
	FINDINGS_FILE,
	PROJECT_FILE,
	PROJECTS_DIR,
	projectDir,
	TASKS_FILE,
} from "./paths.ts";
import { type Project, readOptional, readProject } from "./project.ts";
import { parseTasks, type Task } from "./tasks.ts";
import { listVenues, venueEvents } from "./venues.ts";

/** 프로젝트 화면의 할 일 (줄 번호·원문을 함께 보내 상태를 바꿀 때 그 줄을 가리킨다). */
export interface ProjectTask extends Task {
	overdue: boolean;
}

/** 하루 기록 하나: experiments/<날짜> 작업 기록.md (Proctor가 모음) 또는 <날짜> 실험 기록.md (감시 에이전트). */
export interface DayRecord {
	date: string;
	title: string;
	/** 볼트 안 경로 */
	path: string;
}

/** 프로젝트 화면 전체. */
export interface ProjectView {
	project: Project;
	/** _project.md 본문 (목표: 연구 질문·가설·기여) */
	goals: string;
	tasks: ProjectTask[];
	/** 펴지 않은 일정 (calendar.md와 묶은 학회의 날짜). 화면이 달력 기간에 맞춰 편다 (calendar.ts는 브라우저에서도 돈다) */
	events: CalendarEvent[];
	notes: NoteSummary[];
	/** 에이전트 결과 한 장 (work/findings.ts)의 볼트 안 경로와, 이미 있는가 */
	findings: { path: string; exists: boolean };
	/** 하루 기록, 늦은 날부터 */
	records: DayRecord[];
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
	const project = await readProject(vaultRoot, name);
	const venues = (await listVenues(vaultRoot)).filter((venue) => project.targets.includes(venue.name));
	return {
		project,
		goals: goalsOf((await readOptional(join(dir, PROJECT_FILE))) ?? ""),
		tasks: parseTasks((await readOptional(join(dir, TASKS_FILE))) ?? "").map((task) => ({
			...task,
			overdue: task.due !== undefined && task.due < today && task.status !== "done" && task.status !== "cancelled",
		})),
		events: [...calendar.events, ...venueEvents(venues)],
		notes: await listNotes(vaultRoot, name),
		findings: {
			path: `${PROJECTS_DIR}/${name}/${FINDINGS_FILE}`,
			exists: (await readOptional(join(dir, FINDINGS_FILE))) !== undefined,
		},
		records: await listRecords(vaultRoot, name),
		warnings: calendar.unparsed.map((line) => t`일정에서 알아보지 못한 줄: ${line}`),
	};
}

async function listRecords(vaultRoot: string, name: string): Promise<DayRecord[]> {
	let files: string[];
	try {
		files = await readdir(join(projectDir(vaultRoot, name), EXPERIMENTS_DIR));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	return files
		.flatMap((file) => {
			const found = /^(\d{4}-\d{2}-\d{2}) ((?:작업|실험) 기록)\.md$/.exec(file.normalize("NFC"));
			if (found === null) return [];
			return [{ date: found[1], title: found[2], path: `${PROJECTS_DIR}/${name}/${EXPERIMENTS_DIR}/${file}` }];
		})
		.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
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
