// "오늘" 요약: 모든 프로젝트의 끝나지 않은 할 일(마감 순)과 앞으로 며칠의 일정. 웹 오늘 화면(docs/design.md 8-2)과 vault 도구가 같이 쓴다.

import { join } from "node:path";
import { t } from "../language.ts";
import { addDays, type Occurrence, occurrencesBetween, parseCalendar } from "./calendar.ts";
import { CALENDAR_FILE, projectDir, TASKS_FILE } from "./paths.ts";
import { listProjects, type Project, readOptional } from "./project.ts";
import { isOpen, parseTasks, type Task, type TaskPriority, type TaskStatus } from "./tasks.ts";
import { listVenues, venueEvents } from "./venues.ts";

/** 오늘 화면의 할 일 한 줄. */
export interface TodayTask {
	project: string;
	projectTitle: string;
	title: string;
	status: TaskStatus;
	due: string | undefined;
	priority: TaskPriority | undefined;
	tags: string[];
	overdue: boolean;
}

/** 오늘 화면의 일정 하나. project가 없으면 볼트 전체 일정(00_Calendar.md). */
export interface TodayEvent extends Occurrence {
	project: string | undefined;
}

/** 오늘 화면 전체. */
export interface TodayData {
	date: string;
	projects: { name: string; title: string }[];
	tasks: TodayTask[];
	events: TodayEvent[];
	/** 알아보지 못한 일정 줄 등, 연구원님이 볼트에서 고칠 것 */
	warnings: string[];
}

// 볼트 맨 위 일정 파일 (Research PM 구조)
const VAULT_CALENDAR = "00_Calendar.md";

// 오늘 화면에 보일 일정 기간 (오늘 포함)
const EVENT_DAYS = 14;

/** 볼트를 읽어 오늘 화면 데이터를 만든다. today는 연구원님 시간대의 YYYY-MM-DD. */
export async function buildToday(vaultRoot: string, today: string): Promise<TodayData> {
	const projects = await listProjects(vaultRoot);
	const warnings: string[] = [];
	const tasks = (await Promise.all(projects.map((project) => projectTasks(vaultRoot, project, today)))).flat();
	const calendars = [
		{ project: undefined, path: join(vaultRoot, VAULT_CALENDAR) },
		...projects.map((project) => ({
			project: project.name,
			path: join(projectDir(vaultRoot, project.name), CALENDAR_FILE),
		})),
	];
	const events: TodayEvent[] = [];
	for (const { project, path } of calendars) {
		const parsed = parseCalendar((await readOptional(path)) ?? "");
		for (const line of parsed.unparsed) warnings.push(t`${project ?? t`볼트`} 일정에서 알아보지 못한 줄: ${line}`);
		const between = occurrencesBetween(parsed.events, today, addDays(today, EVENT_DAYS - 1));
		events.push(...between.map((occurrence) => ({ ...occurrence, project })));
	}
	// 어느 프로젝트든 노리는 학회의 날짜
	const targets = new Set(projects.flatMap((project) => project.targets));
	const venues = (await listVenues(vaultRoot)).filter((venue) => targets.has(venue.name));
	events.push(
		...occurrencesBetween(venueEvents(venues), today, addDays(today, EVENT_DAYS - 1)).map((occurrence) => ({
			...occurrence,
			project: undefined,
		})),
	);
	return {
		date: today,
		projects: projects.map((project) => ({ name: project.name, title: project.title })),
		tasks: tasks.sort(byDueThenPriority),
		events: events.sort((a, b) => `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`)),
		warnings,
	};
}

async function projectTasks(vaultRoot: string, project: Project, today: string): Promise<TodayTask[]> {
	const text = (await readOptional(join(projectDir(vaultRoot, project.name), TASKS_FILE))) ?? "";
	return parseTasks(text)
		.filter(isOpen)
		.map((task: Task) => ({
			project: project.name,
			projectTitle: project.title,
			title: task.title,
			status: task.status,
			due: task.due,
			priority: task.priority,
			tags: task.tags,
			overdue: task.due !== undefined && task.due < today,
		}));
}

const PRIORITY_RANK: Record<TaskPriority, number> = { highest: 0, high: 1, medium: 2, low: 4, lowest: 5 };

// 마감이 있는 것을 먼저 마감 순으로, 같으면 우선순위(없으면 보통 3), 그다음 프로젝트·제목
function byDueThenPriority(a: TodayTask, b: TodayTask): number {
	const due = (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99");
	if (due !== 0) return due;
	const rank = (task: TodayTask) => (task.priority === undefined ? 3 : PRIORITY_RANK[task.priority]);
	return rank(a) - rank(b) || a.project.localeCompare(b.project) || a.title.localeCompare(b.title);
}

/** Date를 연구원님 컴퓨터 시간대의 YYYY-MM-DD로. */
export function localDate(now: Date): string {
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
