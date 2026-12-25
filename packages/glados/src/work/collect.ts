// 작업 모으기 (docs/plan.md 4장 13번): 그날의 AI 세션과 git 커밋을 프로젝트별로 묶어 볼트에 하루 작업 기록으로 쓴다.
// 세션은 작업 폴더로 프로젝트에 묶는다 (_project.md 앞머리 code:). 묶이지 않은 폴더는 쓰지 않고 알려 준다.
import { join } from "node:path";
import { EXPERIMENTS_DIR, projectDir } from "../vault/paths.ts";
import { listProjects, type Project } from "../vault/project.ts";
import { contentHash, createFile, readCurrent, recordedHash, replaceIfUnchanged } from "../vault/tracked-write.ts";
import { type CommitDigest, commitsOn } from "./git.ts";
import { readSessionsOn, type SessionDigest, type SessionSources } from "./sessions.ts";
import { renderWorkLog, workLogFile } from "./work-log.ts";

/** 모으기 설정. */
export interface CollectOptions {
	vaultRoot: string;
	/** YYYY-MM-DD, 이 컴퓨터 시간대 */
	date: string;
	sources: SessionSources;
	ledgerPath: string;
	homeDir: string;
}

/**
 * 프로젝트 하나의 결과.
 * written = 새로 씀, updated = GLaDOS가 쓴 기록을 새로 씀, same = 바뀐 것 없음,
 * kept = 연구원님이 고친 기록이라 그대로 둠, nothing = 그날 작업 없음.
 */
export interface ProjectCollect {
	project: string;
	title: string;
	sessions: number;
	commits: number;
	outcome: "written" | "updated" | "same" | "kept" | "nothing";
	/** 볼트 안 경로 (쓴 경우) */
	file: string | undefined;
}

/** 모으기 결과. unmatched = 어느 프로젝트의 작업 폴더에도 들지 않은 세션 폴더와 세션 수. */
export interface CollectResult {
	date: string;
	projects: ProjectCollect[];
	unmatched: { cwd: string; sessions: number }[];
}

/** 그날 작업을 모아 프로젝트마다 기록을 쓴다. */
export async function collectWork(options: CollectOptions): Promise<CollectResult> {
	const projects = await listProjects(options.vaultRoot);
	const sessions = await readSessionsOn(options.date, options.sources);
	const claimed = new Set<SessionDigest>();
	const results: ProjectCollect[] = [];
	for (const project of projects) {
		const folders = localFolders(project, options.homeDir);
		const mine = sessions.filter((session) => folders.some((folder) => isInside(session.cwd, folder)));
		for (const session of mine) claimed.add(session);
		const commits = (await Promise.all(folders.map((folder) => commitsOn(folder, options.date)))).flat();
		results.push(await writeProjectLog(project, mine, commits, options));
	}
	return {
		date: options.date,
		projects: results,
		unmatched: countByFolder(sessions.filter((session) => !claimed.has(session))),
	};
}

async function writeProjectLog(
	project: Project,
	sessions: SessionDigest[],
	commits: CommitDigest[],
	options: CollectOptions,
): Promise<ProjectCollect> {
	const base = { project: project.name, title: project.title, sessions: sessions.length, commits: commits.length };
	if (sessions.length === 0 && commits.length === 0) return { ...base, outcome: "nothing", file: undefined };
	const relative = join(EXPERIMENTS_DIR, workLogFile(options.date));
	const path = join(projectDir(options.vaultRoot, project.name), relative);
	const content = renderWorkLog(project.name, options.date, sessions, commits, options.homeDir);
	const current = await readCurrent(path);
	if (current === undefined) {
		const created = await createFile(path, content, options.ledgerPath);
		return { ...base, outcome: created.kind === "ok" ? "written" : "kept", file: relative };
	}
	if (current === content) return { ...base, outcome: "same", file: relative };
	// GLaDOS가 마지막으로 쓴 그대로일 때만 새로 쓴다. 연구원님이 고쳤으면 그대로 둔다
	if (contentHash(current) !== (await recordedHash(path, options.ledgerPath)))
		return { ...base, outcome: "kept", file: relative };
	const replaced = await replaceIfUnchanged(path, contentHash(current), content, options.ledgerPath);
	return { ...base, outcome: replaced.kind === "ok" ? "updated" : "kept", file: relative };
}

/** _project.md의 code: 중 이 컴퓨터 폴더(~ 또는 /로 시작)만, ~는 홈 폴더로. "temp:~/x" 같은 서버 폴더는 뺀다. */
export function localFolders(project: Project, homeDir: string): string[] {
	return project.code
		.filter((folder) => folder.startsWith("/") || folder === "~" || folder.startsWith("~/"))
		.map((folder) => (folder.startsWith("~") ? `${homeDir}${folder.slice(1)}` : folder).replace(/\/+$/, ""));
}

/** cwd가 folder이거나 그 안인가. */
function isInside(cwd: string, folder: string): boolean {
	return cwd === folder || cwd.startsWith(`${folder}/`);
}

function countByFolder(sessions: SessionDigest[]): CollectResult["unmatched"] {
	const counts = new Map<string, number>();
	for (const session of sessions) counts.set(session.cwd, (counts.get(session.cwd) ?? 0) + 1);
	return [...counts].map(([cwd, count]) => ({ cwd, sessions: count }));
}
