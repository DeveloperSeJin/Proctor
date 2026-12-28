// 오늘 화면의 잔디: 날짜마다 볼트에 남은 활동을 센다 (연구노트, 끝낸 할 일, 작업 기록에 적힌 세션·실행·커밋·PR).
// 볼트의 글만 읽는다. 작업 기록이 없는 날의 세션과 커밋은 세지 않는다.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { workLogDate } from "../work/work-log.ts";
import { addDays, weekdayOf } from "./calendar.ts";
import { listNotes } from "./notes.ts";
import { EXPERIMENTS_DIR, LOG_DIR, PROJECTS_DIR, projectDir, TASKS_FILE } from "./paths.ts";
import { listProjects, type Project, readOptional } from "./project.ts";
import { parseTasks } from "./tasks.ts";

/** 작업 기록 한 장에 적힌 수. */
export interface WorkCounts {
	sessions: number;
	runs: number;
	commits: number;
	pulls: number;
}

/** 프로젝트 하나의 하루. */
export interface ProjectDay extends WorkCounts {
	project: string;
	title: string;
	/** 끝낸 할 일 수 */
	done: number;
	/** path는 볼트 안 경로 */
	notes: { title: string; path: string }[];
	/** 작업 기록의 볼트 안 경로 */
	log: string | undefined;
}

/** 활동이 있는 날 하나. */
export interface ActivityDay {
	date: string;
	/** 모두 더한 수 */
	total: number;
	projects: ProjectDay[];
}

/** 잔디 전체. from은 일요일, days는 활동이 있는 날만 날짜 순서로. */
export interface Activity {
	from: string;
	today: string;
	days: ActivityDay[];
}

// 이번 주까지 53주 (GitHub과 같음)
const WEEKS = 53;

/** 볼트에서 지난 1년의 활동을 센다. */
export async function buildActivity(vaultRoot: string, today: string): Promise<Activity> {
	const from = addDays(today, -weekdayOf(today) - (WEEKS - 1) * 7);
	const projects = await listProjects(vaultRoot);
	const found = (await Promise.all(projects.map((project) => projectDays(vaultRoot, project)))).flat();
	const days = new Map<string, ProjectDay[]>();
	for (const { date, day } of found) {
		if (date < from || date > today || countOf(day) === 0) continue;
		days.set(date, [...(days.get(date) ?? []), day]);
	}
	return {
		from,
		today,
		days: [...days]
			.map(([date, list]) => ({ date, total: list.reduce((sum, day) => sum + countOf(day), 0), projects: list }))
			.sort((a, b) => a.date.localeCompare(b.date)),
	};
}

function countOf(day: ProjectDay): number {
	return day.notes.length + day.done + day.sessions + day.runs + day.commits + day.pulls;
}

async function projectDays(vaultRoot: string, project: Project): Promise<{ date: string; day: ProjectDay }[]> {
	const days = new Map<string, ProjectDay>();
	const on = (date: string): ProjectDay => {
		const day = days.get(date) ?? {
			project: project.name,
			title: project.title,
			done: 0,
			notes: [],
			log: undefined,
			sessions: 0,
			runs: 0,
			commits: 0,
			pulls: 0,
		};
		days.set(date, day);
		return day;
	};
	const dir = projectDir(vaultRoot, project.name);
	const shown = `${PROJECTS_DIR}/${project.name}`;
	for (const note of await listNotes(vaultRoot, project.name))
		if (note.date !== undefined)
			on(note.date).notes.push({ title: note.title, path: `${shown}/${LOG_DIR}/${note.file}` });
	for (const task of parseTasks((await readOptional(join(dir, TASKS_FILE))) ?? "")) {
		const date = task.status === "done" ? /✅\s*(\d{4}-\d{2}-\d{2})/u.exec(task.raw)?.[1] : undefined;
		if (date !== undefined) on(date).done++;
	}
	const logs = await Promise.all(
		(await filesIn(join(dir, EXPERIMENTS_DIR))).map(async (file) => {
			const date = workLogDate(file);
			return date === undefined ? [] : [{ date, file, counts: await readCounts(join(dir, EXPERIMENTS_DIR, file)) }];
		}),
	);
	for (const { date, file, counts } of logs.flat())
		Object.assign(on(date), counts, { log: `${shown}/${EXPERIMENTS_DIR}/${file}` });
	return [...days].map(([date, day]) => ({ date, day }));
}

async function filesIn(dir: string): Promise<string[]> {
	try {
		return await readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

// 볼트가 바뀔 때마다 1년치를 다시 읽지 않게, 바뀌지 않은 작업 기록은 센 것을 기억한다
const counted = new Map<string, { version: string; counts: WorkCounts }>();

async function readCounts(path: string): Promise<WorkCounts> {
	const { mtimeMs, size } = await stat(path);
	const version = `${mtimeMs}:${size}`;
	const known = counted.get(path);
	if (known?.version === version) return known.counts;
	const counts = countWork(await readFile(path, "utf8"));
	counted.set(path, { version, counts });
	return counts;
}

/** 작업 기록 글(work/work-log.ts의 모양)에 적힌 세션·실행·커밋·PR 수. */
export function countWork(text: string): WorkCounts {
	const counts: WorkCounts = { sessions: 0, runs: 0, commits: 0, pulls: 0 };
	let section: "runs" | "commits" | "pulls" | undefined;
	for (const line of text.split(/\r?\n/)) {
		if (line.startsWith("## ")) {
			section = SECTIONS[line.slice(3).trim()];
			if (section === undefined && /^## [^·]+ · /.test(line)) counts.sessions++;
		} else if (section !== undefined && line.startsWith("- ")) counts[section]++;
	}
	return counts;
}

const SECTIONS: Record<string, "runs" | "commits" | "pulls"> = {
	"실험 실행": "runs",
	커밋: "commits",
	"GitHub PR": "pulls",
};
