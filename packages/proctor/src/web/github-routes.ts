// 프로젝트 화면의 GitHub 칸 (github/activity.ts).
//   GET  /api/github/<p>   읽어 둔 것 (밖으로 보내지 않는다)
//   POST /api/github/<p>   지금 새로 읽는다
import type { ServerResponse } from "node:http";
import { fetchGitHub, type GitHubCommit, type GitHubPull, readActivity, repoName } from "../github/activity.ts";
import { readProject } from "../vault/project.ts";
import { hideIdentity } from "../work/secrets.ts";
import { sendJson } from "./http.ts";
import type { WorkContext } from "./work-routes.ts";

/** 저장소 하나의 지금 모습. */
export interface RepoView {
	repo: string;
	/** 아직 읽은 적이 없으면 undefined */
	fetchedAt: string | undefined;
	/** 열린 PR, 최근에 연 것부터 */
	open: GitHubPull[];
	/** 최근 커밋 */
	commits: GitHubCommit[];
}

/** GitHub 칸 전체. */
export interface GitHubView {
	/** PROCTOR_GITHUB_TOKEN이 있는가 */
	on: boolean;
	repos: RepoView[];
	problems: string[];
}

const RECENT_COMMITS = 5;

/** /api/github/<p>. */
export async function handleGitHub(
	method: string | undefined,
	response: ServerResponse,
	project: string,
	context: WorkContext,
): Promise<void> {
	if (method !== "GET" && method !== "POST") return sendJson(response, 404, { error: "not found" });
	const { github: client, githubDir: dir, vaultRoot } = context;
	const problems = method === "POST" ? await fetchGitHub({ client, dir, vaultRoot, project, now: new Date() }) : [];
	const names = (await readProject(vaultRoot, project)).github.map((text) => repoName(text) ?? text);
	const repos = await Promise.all([...new Set(names)].map((repo) => viewOf(repo, dir)));
	const view: GitHubView = { on: client !== undefined, repos, problems };
	sendJson(response, 200, view);
}

async function viewOf(repo: string, dir: string): Promise<RepoView> {
	const activity = await readActivity(dir, repo);
	const newest = (time: string) => -Date.parse(time);
	return {
		repo,
		fetchedAt: activity?.fetchedAt,
		open: (activity?.pulls ?? [])
			.filter((pull) => pull.closedAt === undefined)
			.sort((a, b) => newest(a.createdAt) - newest(b.createdAt)),
		commits: (activity?.commits ?? [])
			.sort((a, b) => newest(a.time) - newest(b.time))
			.slice(0, RECENT_COMMITS)
			.map((commit) => ({ ...commit, subject: hideIdentity(commit.subject, []) })),
	};
}
