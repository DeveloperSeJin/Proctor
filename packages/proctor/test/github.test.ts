// GitHub 읽기의 시험: 가짜 응답으로 커밋·PR을 날짜별로 나누는지, 바뀐 것이 없으면 덜 묻는지, 토큰이 새지 않는지.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { activityOn, fetchActivity, fetchGitHub, readActivity, repoName } from "../src/github/activity.ts";
import { type Fetch, GitHubClient, githubFromEnv } from "../src/github/client.ts";
import { collectWork } from "../src/work/collect.ts";

const NOW = new Date(2026, 11, 27, 12);
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
const SHA = "abcdef1234567890abcdef1234567890abcdef12";
const commit = (sha: string, day: number, message: string) => ({
	sha,
	commit: { message, committer: { date: at(day, 10) } },
});
const PULL = {
	number: 3,
	title: "Add noise baseline",
	draft: false,
	head: { ref: "exp/noise" },
	base: { ref: "main" },
	created_at: at(26, 9),
	merged_at: at(27, 11),
	closed_at: at(27, 11),
};

function fake(heads: Record<string, string>): { fetch: Fetch; urls: string[]; auth: (string | undefined)[] } {
	const urls: string[] = [];
	const auth: (string | undefined)[] = [];
	const fetch: Fetch = async (url, init) => {
		urls.push(url.replace("https://api.github.com/repos/o/r", ""));
		auth.push(init.headers.authorization);
		if (url.includes("/branches"))
			return Response.json(Object.entries(heads).map(([name, sha]) => ({ name, commit: { sha } })));
		if (url.includes("/pulls")) return Response.json([PULL, { number: "이상한 값" }]);
		return Response.json([commit(SHA, 27, "Fix loss\n\n본문"), commit("b".repeat(40), 26, "Old")]);
	};
	return { fetch, urls, auth };
}

const withDir = async (run: (dir: string) => Promise<void>) => {
	const dir = await mkdtemp(join(tmpdir(), "proctor-github-"));
	try {
		await run(dir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
};

describe("repoName", () => {
	it("reads names and addresses, and nothing that could leave the repos path", () => {
		for (const text of ["o/r", "https://github.com/o/r", "git@github.com:o/r.git"])
			assert.equal(repoName(text), "o/r");
		for (const text of ["r", "o/..", "o/r/pulls", "o/r?x=1", "https://example.com/o/r"])
			assert.equal(repoName(text), undefined);
	});
});

describe("fetchActivity", () => {
	it("splits commits and PR events by day and asks less when no branch moved", () =>
		withDir(async (dir) => {
			const heads: Record<string, string> = { "exp/a": SHA, main: SHA, "auto/snap": "x" };
			const { fetch, urls } = fake(heads);
			const client = new GitHubClient("github_pat_t", fetch);
			await fetchActivity(client, dir, "o/r", NOW);
			assert.equal(client.sent, 4);
			const activity = await readActivity(dir, "o/r");
			assert.ok(activity);
			assert.equal(activity.commits[0].branch, "main");
			const today = activityOn(activity, "2026-12-27");
			assert.deepEqual(
				[today.commits.map((found) => found.subject), today.pulls.map((event) => event.what)],
				[["Fix loss"], ["merged"]],
			);
			assert.deepEqual(
				activityOn(activity, "2026-12-26").pulls.map((event) => event.what),
				["opened"],
			);
			await fetchActivity(client, dir, "o/r", NOW);
			assert.equal(client.sent, 6);
			heads.main = "c".repeat(40);
			await fetchActivity(client, dir, "o/r", NOW);
			assert.equal(client.sent, 9);
			assert.ok(urls.every((url) => !url.includes("auto")));
		}));
});

describe("fetchGitHub", () => {
	it("sends nothing when off, and explains refusals without the token", () =>
		withDir(async (root) => {
			await mkdir(join(root, "10_Projects", "P"), { recursive: true });
			await writeFile(join(root, "10_Projects", "P", "_project.md"), "---\ngithub: o/r\n---\n");
			const options = { dir: join(root, "gh"), vaultRoot: root, now: NOW };
			assert.equal(githubFromEnv({}), undefined);
			assert.deepEqual(await fetchGitHub({ ...options, client: undefined }), []);
			for (const [status, words] of [
				[401, /기한/],
				[403, /권한/],
				[404, /보이지 않습니다/],
			] as const) {
				const client = new GitHubClient("github_pat_secret-token", async () => new Response("{}", { status }));
				const [problem] = await fetchGitHub({ ...options, client });
				assert.match(problem, words);
				assert.doesNotMatch(problem, /secret-token/);
			}
			const denied = new GitHubClient(
				"github_pat_t",
				async () =>
					new Response("{}", { status: 403, headers: { "x-accepted-github-permissions": "contents=read" } }),
			);
			assert.match((await fetchGitHub({ ...options, client: denied }))[0], /필요: contents=read\)/);
			const offline = new GitHubClient("github_pat_secret-token", () =>
				Promise.reject(new Error("github_pat_secret-token")),
			);
			assert.match((await fetchGitHub({ ...options, client: offline }))[0], /연결되지 않습니다/);
			const wrong = new GitHubClient("other-service-key", () => assert.fail("보내면 안 된다"));
			assert.match((await fetchGitHub({ ...options, client: wrong }))[0], /GitHub 토큰이 아니라/);
			assert.equal(wrong.sent, 0);
		}));
});

describe("collectWork with GitHub", () => {
	it("writes commits and PRs that exist only on GitHub into the day's log", () =>
		withDir(async (root) => {
			const vaultRoot = join(root, "vault");
			await mkdir(join(vaultRoot, "10_Projects", "P"), { recursive: true });
			await writeFile(join(vaultRoot, "10_Projects", "P", "_project.md"), "---\ngithub: [o/r]\n---\n");
			const { fetch, auth } = fake({ main: SHA });
			const githubDir = join(root, "gh");
			await fetchGitHub({
				client: new GitHubClient("github_pat_secret-token", fetch),
				dir: githubDir,
				vaultRoot,
				now: NOW,
			});
			assert.ok(auth.every((value) => value === "Bearer github_pat_secret-token"));
			assert.doesNotMatch(await readFile(join(githubDir, "o__r.json"), "utf8"), /secret-token/);
			const { projects } = await collectWork({
				vaultRoot,
				date: "2026-12-27",
				ledgerPath: join(root, "ledger.json"),
				homes: [],
				servers: [],
				githubDir,
			});
			assert.deepEqual([projects[0].outcome, projects[0].commits, projects[0].pulls], ["written", 1, 1]);
			const log = await readFile(join(vaultRoot, projects[0].file ?? ""), "utf8");
			assert.match(log, /- `abcdef123` 10:00 Fix loss \(GitHub의 `main`\)/);
			assert.match(log, /합침: \[o\/r#3\]\(https:\/\/github\.com\/o\/r\/pull\/3\) Add noise baseline/);
		}));
});
