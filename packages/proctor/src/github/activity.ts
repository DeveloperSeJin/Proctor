// _project.md의 github: 저장소에서 최근 커밋과 PR을 읽어 이 컴퓨터에 둔다. 작업 기록과 화면은 둔 것만 읽는다.
// 브랜치 끝이 그대로면 그 브랜치의 커밋은 다시 묻지 않는다: 바뀐 것이 없으면 요청 2번.

import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { t } from "../language.ts";
import { dataFolder } from "../old-names.ts";
import { listProjects, readOptional } from "../vault/project.ts";
import { localDate } from "../vault/today.ts";
import { maskSecrets } from "../work/secrets.ts";
import { type GitHubClient, GitHubError } from "./client.ts";

/** GitHub의 커밋 하나. */
export interface GitHubCommit {
	sha: string;
	/** ISO */
	time: string;
	subject: string;
	/** 처음 본 브랜치 */
	branch: string;
}

/** GitHub의 PR 하나. */
export interface GitHubPull {
	number: number;
	title: string;
	draft: boolean;
	/** 보내는 브랜치 → 받는 브랜치 */
	head: string;
	base: string;
	createdAt: string;
	mergedAt: string | undefined;
	closedAt: string | undefined;
}

/** 저장소 하나에서 읽어 둔 것. */
export interface RepoActivity {
	/** owner/name */
	repo: string;
	fetchedAt: string;
	/** 브랜치 → 끝 커밋 */
	heads: Record<string, string>;
	commits: GitHubCommit[];
	pulls: GitHubPull[];
}

// 처음 읽을 때 거슬러 보는 날 수: 켤 때 지난 30일을 다시 모으는 것(work-routes.ts)에 맞춤
const DAYS_BACK = 31;
const PER_PAGE = 100;
// 한 목록에서 넘겨 볼 쪽 수. 넘치면 빠진 것이 있다고 알린다
const MAX_PAGES = 5;

/** 읽어 둔 것이 있는 기본 폴더. */
export function defaultGitHubDir(): string {
	return join(dataFolder(), "github");
}

/** "owner/name"이나 GitHub 주소를 owner/name으로. 알아볼 수 없으면 undefined. */
export function repoName(text: string): string | undefined {
	const found = /^(?:https?:\/\/github\.com\/|git@github\.com:)?([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(text.trim());
	if (found === null || /^\.+$/.test(found[2])) return undefined;
	return `${found[1]}/${found[2]}`;
}

/** 읽어 둔 것. 아직 없으면 undefined. */
export async function readActivity(dir: string, repo: string): Promise<RepoActivity | undefined> {
	const text = await readOptional(activityPath(dir, repo));
	return text === undefined ? undefined : (JSON.parse(text) as RepoActivity);
}

function activityPath(dir: string, repo: string): string {
	return join(dir, `${repo.toLowerCase().replace("/", "__")}.json`);
}

/** 저장소 하나를 새로 읽어 둔다. 일부만 읽었으면 그 까닭을 돌려준다. */
export async function fetchActivity(
	client: GitHubClient,
	dir: string,
	repo: string,
	now: Date,
): Promise<string | undefined> {
	const before = await readActivity(dir, repo);
	const since = new Date(now.getTime() - DAYS_BACK * 24 * 60 * 60 * 1000).toISOString();
	const branches = await pages(client, `/repos/${repo}/branches`, "", branchOf);
	const heads: Record<string, string> = {};
	const commits = new Map((before?.commits ?? []).map((commit) => [commit.sha, commit]));
	let cut = branches.cut;
	// 여러 브랜치에 있는 커밋은 먼저 읽은 브랜치로 적힌다. 갈라져 나온 브랜치보다 main이 먼저다
	const isMain = (name: string) => name === "main" || name === "master";
	const ordered = branches.items.toSorted((a, b) => Number(isMain(b.name)) - Number(isMain(a.name)));
	for (const { name, sha } of ordered) {
		// 감시 에이전트의 스냅샷은 연구원님이 한 커밋이 아니다 (work/git.ts와 같게)
		if (name.startsWith("auto/")) continue;
		heads[name] = sha;
		if (before?.heads[name] === sha) continue;
		const query = `sha=${encodeURIComponent(name)}&since=${since}`;
		const found = await pages(client, `/repos/${repo}/commits`, query, (item) => commitOf(item, name));
		cut ||= found.cut;
		for (const commit of found.items) if (!commits.has(commit.sha)) commits.set(commit.sha, commit);
	}
	const pulls = new Map((before?.pulls ?? []).map((pull) => [pull.number, pull]));
	// 최근에 바뀐 PR 100개면 10분마다 읽기에 넉넉하다
	const latest = await client.get(`/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=${PER_PAGE}`);
	for (const pull of list(latest).map(pullOf)) if (pull !== undefined) pulls.set(pull.number, pull);
	const activity: RepoActivity = {
		repo,
		fetchedAt: now.toISOString(),
		heads,
		commits: [...commits.values()],
		pulls: [...pulls.values()],
	};
	await mkdir(dir, { recursive: true });
	const temp = `${activityPath(dir, repo)}.${randomUUID()}.tmp`;
	await writeFile(temp, JSON.stringify(activity));
	await rename(temp, activityPath(dir, repo));
	return cut ? t`브랜치나 커밋이 ${PER_PAGE * MAX_PAGES}개를 넘어 일부만 읽었습니다` : undefined;
}

/** 볼트의 모든 프로젝트(또는 하나)의 저장소를 새로 읽는다. 문제마다 글 하나. 꺼져 있으면 아무것도 보내지 않는다. */
export async function fetchGitHub(options: {
	client: GitHubClient | undefined;
	dir: string;
	vaultRoot: string;
	project?: string;
	now: Date;
}): Promise<string[]> {
	const { client } = options;
	if (client === undefined) return [];
	const projects = (await listProjects(options.vaultRoot)).filter(
		(project) => options.project === undefined || project.name === options.project,
	);
	const problems: string[] = [];
	for (const text of new Set(projects.flatMap((project) => project.github))) {
		const repo = repoName(text);
		try {
			const problem =
				repo === undefined
					? t`owner/이름 모양이 아닙니다`
					: await fetchActivity(client, options.dir, repo, options.now);
			if (problem !== undefined) problems.push(`GitHub ${text}: ${problem}`);
		} catch (error) {
			if (!(error instanceof GitHubError)) throw error;
			problems.push(`GitHub ${text}: ${error.message}`);
		}
	}
	return problems;
}

/** 그날 PR에 있었던 일 하나. */
export interface PullEvent {
	time: string;
	repo: string;
	pull: GitHubPull;
	what: "opened" | "merged" | "closed";
}

/** 그날(YYYY-MM-DD, 이 컴퓨터 시간대)의 커밋과 PR에 있었던 일, 시각 순. */
export function activityOn(activity: RepoActivity, date: string): { commits: GitHubCommit[]; pulls: PullEvent[] } {
	const isThatDay = (time: string | undefined) => time !== undefined && localDate(new Date(time)) === date;
	const pulls: PullEvent[] = [];
	for (const pull of activity.pulls) {
		const add = (what: PullEvent["what"], time: string | undefined) => {
			if (time !== undefined && isThatDay(time)) pulls.push({ time, repo: activity.repo, pull, what });
		};
		add("opened", pull.createdAt);
		if (pull.mergedAt === undefined) add("closed", pull.closedAt);
		else add("merged", pull.mergedAt);
	}
	return {
		commits: activity.commits.filter((commit) => isThatDay(commit.time)).sort(byTime),
		pulls: pulls.sort(byTime),
	};
}

function byTime(a: { time: string }, b: { time: string }): number {
	return Date.parse(a.time) - Date.parse(b.time);
}

async function pages<T>(
	client: GitHubClient,
	path: string,
	query: string,
	convert: (item: unknown) => T | undefined,
): Promise<{ items: T[]; cut: boolean }> {
	const items: T[] = [];
	for (let page = 1; page <= MAX_PAGES; page++) {
		const found = list(
			await client.get(`${path}?${query}${query === "" ? "" : "&"}per_page=${PER_PAGE}&page=${page}`),
		);
		items.push(...found.map(convert).filter((item) => item !== undefined));
		if (found.length < PER_PAGE) return { items, cut: false };
	}
	return { items, cut: true };
}

// 아래는 바깥에서 온 값이라 모양을 하나씩 확인한다. 모르는 모양은 뺀다
type Json = Record<string, unknown>;

function record(value: unknown): Json {
	return typeof value === "object" && value !== null ? (value as Json) : {};
}

function list(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function branchOf(item: unknown): { name: string; sha: string } | undefined {
	const name = text(record(item).name);
	const sha = text(record(record(item).commit).sha);
	return name === undefined || sha === undefined ? undefined : { name, sha };
}

function commitOf(item: unknown, branch: string): GitHubCommit | undefined {
	const commit = record(record(item).commit);
	const sha = text(record(item).sha);
	const time = text(record(commit.committer).date);
	if (sha === undefined || time === undefined) return undefined;
	return { sha, time, subject: maskSecrets((text(commit.message) ?? "").split("\n")[0]), branch };
}

function pullOf(item: unknown): GitHubPull | undefined {
	const pull = record(item);
	const createdAt = text(pull.created_at);
	if (typeof pull.number !== "number" || createdAt === undefined) return undefined;
	return {
		number: pull.number,
		title: maskSecrets(text(pull.title) ?? ""),
		draft: pull.draft === true,
		head: text(record(pull.head).ref) ?? "?",
		base: text(record(pull.base).ref) ?? "?",
		createdAt,
		mergedAt: text(pull.merged_at),
		closedAt: text(pull.closed_at),
	};
}
