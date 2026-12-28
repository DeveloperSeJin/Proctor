// 작업 모으기 (docs/plan.md 4장 13번): 그날의 AI 세션, 실험 실행, git 커밋을 프로젝트별로 묶어 볼트에 하루 작업 기록으로 쓴다.
// 세션은 작업 폴더로 프로젝트에 묶는다 (_project.md 앞머리 code:). 묶이지 않은 폴더는 쓰지 않고 알려 준다.
import { join } from "node:path";
import { activityOn, type PullEvent, readActivity, repoName } from "../github/activity.ts";
import { type AgentServer, readServerRuns } from "../servers/agent-runs.ts";
import { EXPERIMENTS_DIR, PROJECTS_DIR } from "../vault/paths.ts";
import { listProjects, type Project } from "../vault/project.ts";
import { contentHash, createFile, readCurrent, recordedHash, replaceIfUnchanged } from "../vault/tracked-write.ts";
import { isInside, localFolder, normalizeFolder, serverFolder } from "./folder.ts";
import { type CommitDigest, commitsOn } from "./git.ts";
import { isReachable, type WorkHome } from "./homes.ts";
import { isOn, type RunDigest, readRunsOn } from "./runs.ts";
import { readSessionsOn, type SessionDigest } from "./sessions.ts";
import { losesSessions, originalLine, renderWorkLog, workLogFile } from "./work-log.ts";

/** 모으기 설정. */
export interface CollectOptions {
	vaultRoot: string;
	/** YYYY-MM-DD, 이 컴퓨터 시간대 */
	date: string;
	ledgerPath: string;
	/** 세션 기록을 읽을 홈들 (work/homes.ts) */
	homes: WorkHome[];
	/** 실행 기록을 가져와 둔 공유 서버들. 여기서는 접속하지 않는다 (servers/agent-runs.ts) */
	servers: AgentServer[];
	/** GitHub에서 읽어 둔 것이 있는 폴더. 여기서는 접속하지 않는다 (github/activity.ts) */
	githubDir: string;
}

/**
 * 프로젝트 하나의 결과.
 * written = 새로 씀, updated = GLaDOS가 쓴 기록을 새로 씀, same = 바뀐 것 없음,
 * kept = 연구원님이 고친 기록이라 그대로 둠, preserved = 원본 세션이 지워져 앞 기록을 그대로 둠, nothing = 그날 작업 없음.
 */
export interface ProjectCollect {
	project: string;
	title: string;
	sessions: number;
	runs: number;
	commits: number;
	/** 그날 열리거나 닫힌 GitHub PR의 일 */
	pulls: number;
	outcome: "written" | "updated" | "same" | "kept" | "preserved" | "nothing";
	/** 볼트 안 경로 (쓴 경우) */
	file: string | undefined;
}

/** 모으기 결과. unmatched = 어느 프로젝트의 작업 폴더에도 들지 않은 세션 폴더와 세션 수. */
export interface CollectResult {
	date: string;
	projects: ProjectCollect[];
	unmatched: { cwd: string; sessions: number }[];
	/** 읽지 못한 홈 폴더. 여기서 한 작업은 이번 기록에 없다 */
	unreachable: string[];
}

/** 그날 작업을 모아 프로젝트마다 기록을 쓴다. */
export async function collectWork(options: CollectOptions): Promise<CollectResult> {
	const projects = await listProjects(options.vaultRoot);
	const homes: { home: WorkHome; sessions: SessionDigest[]; runs: RunDigest[] }[] = [];
	const unreachable: string[] = [];
	for (const home of options.homes) {
		if (!(await isReachable(home))) {
			unreachable.push(home.root);
			continue;
		}
		const [sessions, runs] = await Promise.all([readSessionsOn(options.date, home), readRunsOn(options.date, home)]);
		homes.push({ home, sessions, runs });
	}
	const serverRuns = (await Promise.all(options.servers.map(readServerRuns)))
		.flat()
		.filter((run) => isOn(run, options.date));
	const sessionsOf = new Map(
		projects.map((project) => [
			project,
			homes.flatMap(({ home, sessions }) => {
				const folders = localFolders(project, home.homeDir);
				return sessions.filter((session) => folders.some((folder) => isInside(session.cwd, folder)));
			}),
		]),
	);
	const claimed = new Set([...sessionsOf.values()].flat());
	const results: ProjectCollect[] = [];
	for (const [project, mine] of sessionsOf) {
		const myRuns = serverRuns.filter((run) => project.code.some((folder) => ranIn(run, folder)));
		const commits = new Map<string, CommitDigest>();
		for (const { home, runs } of homes) {
			const folders = localFolders(project, home.homeDir);
			myRuns.push(...runs.filter((run) => folders.some((folder) => isInside(run.cwd, folder))));
			const found = await Promise.all(folders.map((folder) => commitsOn(folder, options.date, home.wslDistro)));
			for (const commit of found.flat()) commits.set(commit.hash, commit);
		}
		const pulls: PullEvent[] = [];
		for (const repo of new Set(project.github.map(repoName))) {
			const activity = repo === undefined ? undefined : await readActivity(options.githubDir, repo);
			if (activity === undefined) continue;
			const day = activityOn(activity, options.date);
			pulls.push(...day.pulls);
			for (const { sha, time, subject, branch } of day.commits) {
				// 이 컴퓨터의 git에서 이미 본 커밋이면 그쪽을 쓴다 (바뀐 파일을 안다)
				const hash = sha.slice(0, 9);
				if (!commits.has(hash)) commits.set(hash, { hash, time, subject, files: [], githubBranch: branch });
			}
		}
		mine.sort((a, b) => a.start.localeCompare(b.start));
		myRuns.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
		const ordered = [...commits.values()]
			.filter((commit) => commit.fromUpstream !== true)
			.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
		const elsewhere = [...claimed].filter((session) => !mine.includes(session));
		results.push(await writeProjectLog(project, mine, myRuns, ordered, pulls, elsewhere, options));
	}
	// 볼트에서 연 세션은 GLaDOS와 나눈 대화라, 프로젝트에 묶으라고 묻지 않는다
	const vault = normalizeFolder(options.vaultRoot);
	const others = homes
		.flatMap(({ sessions }) => sessions)
		.filter((session) => !claimed.has(session) && !isInside(session.cwd, vault));
	return {
		date: options.date,
		projects: results,
		unmatched: countByFolder(others),
		unreachable,
	};
}

async function writeProjectLog(
	project: Project,
	sessions: SessionDigest[],
	runs: RunDigest[],
	commits: CommitDigest[],
	pulls: PullEvent[],
	/** 다른 프로젝트에 묶인 그날의 세션 */
	elsewhere: SessionDigest[],
	options: CollectOptions,
): Promise<ProjectCollect> {
	const base = {
		project: project.name,
		title: project.title,
		sessions: sessions.length,
		runs: runs.length,
		commits: commits.length,
		pulls: pulls.length,
	};
	if (sessions.length + runs.length + commits.length + pulls.length === 0)
		return { ...base, outcome: "nothing", file: undefined };
	const file = `${PROJECTS_DIR}/${project.name}/${EXPERIMENTS_DIR}/${workLogFile(options.date)}`;
	const path = join(options.vaultRoot, file);
	const runHomes = runs.map((run) => run.home).filter((home) => home !== undefined);
	const homeDirs = [...new Set([...options.homes.map((home) => home.homeDir), ...runHomes])];
	const content = renderWorkLog(project.name, options.date, sessions, runs, commits, homeDirs, pulls);
	const current = await readCurrent(path);
	if (current === undefined) {
		const created = await createFile(path, content, options.ledgerPath);
		return { ...base, outcome: created.kind === "ok" ? "written" : "kept", file };
	}
	if (current === content) return { ...base, outcome: "same", file };
	// GLaDOS가 마지막으로 쓴 그대로일 때만 새로 쓴다. 연구원님이 고쳤으면 그대로 둔다
	if (contentHash(current) !== (await recordedHash(path, options.ledgerPath)))
		return { ...base, outcome: "kept", file };
	const moved = elsewhere.map((session) => originalLine(session, homeDirs));
	if (losesSessions(current, content, moved)) return { ...base, outcome: "preserved", file };
	const replaced = await replaceIfUnchanged(path, contentHash(current), content, options.ledgerPath);
	return { ...base, outcome: replaced.kind === "ok" ? "updated" : "kept", file };
}

/** 서버에서 돌린 실행이 _project.md의 code: 폴더 안인가. */
export function ranIn(run: RunDigest, folder: string): boolean {
	const path = serverFolder(folder, run.server ?? "", run.home ?? "~");
	return path !== undefined && isInside(run.cwd, path);
}

/** _project.md의 code: 중 이 컴퓨터 폴더만, ~는 홈 폴더로. "gpu1:~/x" 같은 서버 폴더는 뺀다. */
export function localFolders(project: Project, homeDir: string): string[] {
	return project.code.map((folder) => localFolder(folder, homeDir)).filter((folder) => folder !== undefined);
}

function countByFolder(sessions: SessionDigest[]): CollectResult["unmatched"] {
	const counts = new Map<string, number>();
	for (const session of sessions) counts.set(session.cwd, (counts.get(session.cwd) ?? 0) + 1);
	return [...counts].map(([cwd, count]) => ({ cwd, sessions: count }));
}
