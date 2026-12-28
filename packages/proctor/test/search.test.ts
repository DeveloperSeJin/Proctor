// 볼트 검색 시험: 조사·여러 낱말·순서, 검색 도구 글, 실제 서버의 검색·글 읽기 API (볼트 밖은 거절).
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { LOOKUPS_AFTER_SEARCH, LookupCounter } from "../src/search/limit.ts";
import { type SearchResult, searchFiles, searchTerms } from "../src/search/search.ts";
import { describeSearch } from "../src/search/tool.ts";
import { readVaultFiles, type VaultDocument, type VaultFile } from "../src/search/vault-files.ts";
import type { ProjectView } from "../src/vault/project-view.ts";
import { localHosts } from "../src/web/security.ts";
import { startServer } from "../src/web/server.ts";
import type { SettingsView } from "../src/web/settings.ts";
import { noteRoute, parseRoute, type Route, routeHash } from "../src/web/ui/route.ts";
import { describeCollect } from "../src/work/tool.ts";

const file = (path: string, text: string, modified = 0): VaultFile => ({ path, text, modified });

describe("searchTerms", () => {
	it("drops particles and punctuation but keeps short words whole", () => {
		assert.deepEqual(searchTerms("전처리를 언제 했지?"), ["전처리", "언제", "했지"]);
		assert.deepEqual(searchTerms("회의 EEG는 eeg"), ["회의", "eeg"]);
		assert.deepEqual(searchTerms(" ?! "), []);
	});
});

describe("searchFiles", () => {
	const files = [
		file("10_Projects/A/log/2026-12-01 전처리.md", "필터를 바꿈\nICA 전처리 끝"),
		file("10_Projects/B/notes/표.md", "전처리 이야기\n다른 줄\n전처리와 ICA"),
		file("00_Inbox.md", "ica만 있음"),
	];

	it("keeps only the files with the most terms, title matches first", () => {
		const result = searchFiles(files, "전처리 ICA");
		assert.deepEqual(
			result.hits.map((hit) => hit.title),
			["2026-12-01 전처리", "표"],
		);
		assert.deepEqual(result.hits[1].lines, [
			{ line: 1, text: "전처리 이야기" },
			{ line: 3, text: "전처리와 ICA" },
		]);
	});

	it("weighs a rare word such as a date above several common ones", () => {
		const logs = ["23", "24", "25"].map((day) => file(`log/2026-12-${day} 기록.md`, "작업 내용\n"));
		logs[2] = file("log/2026-12-25 기록.md", "work log entry day\n");
		logs.push(file("a.md", "work log entry"), file("b.md", "work day log"));
		assert.equal(searchFiles(logs, "2026-12-24 work log").hits[0].title, "2026-12-24 기록");
	});

	it("puts a file with the word in a heading above one that only mentions it", () => {
		const drafts = [file("m.md", "intro intro\nintro\nintro"), file("p.md", "글\nintro 앞\n## Introduction\n글")];
		const { hits } = searchFiles(drafts, "intro introduction");
		assert.equal(hits[0].path, "p.md");
		assert.ok(hits[0].lines.some(({ text }) => text === "## Introduction"));
	});

	it("limits to one project and reports words found nowhere", () => {
		const result = searchFiles(files, "ICA 트랜스포머", "B");
		assert.deepEqual(
			result.hits.map((hit) => [hit.project, hit.path]),
			[["B", "10_Projects/B/notes/표.md"]],
		);
		assert.deepEqual(result.missing, ["트랜스포머"]);
	});

	it("matches file names stored with decomposed Hangul (macOS)", () => {
		assert.equal(searchFiles([file("노트.md".normalize("NFD"), "")], "노트").total, 1);
	});

	it("gives the model paths with line numbers, or says nothing is recorded", () => {
		assert.equal(
			describeSearch("필터", searchFiles(files, "필터"), "vault"),
			`Vault files matching "필터": 1 (showing 1)\n${join("vault", "10_Projects/A/log/2026-12-01 전처리.md")}\n  1: 필터를 바꿈
If the Researcher asked to see one of these, open it on their screen with show_note.`,
		);
		assert.match(describeSearch("없음", searchFiles(files, "없음"), "vault"), /No vault file matches/);
	});
});

describe("routes", () => {
	it("round-trips search and document addresses, including slashes in the text", () => {
		const routes: Route[] = [
			{ kind: "venues" },
			{ kind: "project", name: "EEG", tab: "agents" },
			{ kind: "project", name: "EEG", tab: "notes", newNote: true },
			{ kind: "project", name: "EEG", tab: "notes", note: "+.md" },
			{ kind: "today" },
			{ kind: "settings" },
			{ kind: "project", name: "EEG 1", tab: "tasks" },
			{ kind: "project", name: "EEG 1", tab: "notes", note: "2026-12-01 전처리.md" },
			{ kind: "search", query: "", project: undefined },
			{ kind: "search", query: "a/b 전처리", project: "EEG 1" },
			{ kind: "document", path: "10_Projects/EEG/experiments/2026-12-01 작업 기록.md" },
			{ kind: "document", path: "a.md", heading: "1/2 서론" },
		];
		for (const route of routes) assert.deepEqual(parseRoute(routeHash(route)), route);
	});
});

describe("describeCollect", () => {
	it("tells the model what was recorded and what was left out", () => {
		const path = "10_Projects/EEG/experiments/2026-12-01 작업 기록.md";
		const project = {
			project: "EEG",
			title: "감정",
			sessions: 2,
			runs: 0,
			commits: 1,
			pulls: 0,
			outcome: "written" as const,
			file: path,
		};
		assert.equal(
			describeCollect(
				{
					date: "2026-12-01",
					projects: [project],
					unmatched: [{ cwd: "~/x", sessions: 1 }],
					unreachable: ["/gone"],
				},
				"vault",
			),
			[
				"Work on 2026-12-01:",
				`- 감정: work log written | 2 sessions, 0 experiment runs, 1 commits, 0 pull request events | ${join("vault", path)}`,
				"- Not recorded: ~/x (1 sessions) belongs to no project. The Researcher can link it on the Today screen.",
				"- Not read, its work may be missing: /gone",
			].join("\n"),
		);
	});
});

describe("LookupCounter", () => {
	const allowed = (counter: LookupCounter, tool: string, times: number) =>
		Array.from({ length: times }, () => counter.allows(tool)).filter((allows) => allows).length;

	it("limits lookups only after a vault search, per question", () => {
		const counter = new LookupCounter();
		assert.equal(allowed(counter, "bash", 30), 30);
		assert.equal(counter.allows("search_vault"), true);
		assert.equal(allowed(counter, "bash", 30), LOOKUPS_AFTER_SEARCH);
		assert.equal(counter.allows("search_vault"), false);
		counter.reset();
		assert.equal(allowed(counter, "bash", 30), 30);
	});

	it("stops counting once the work turns to writing", () => {
		const counter = new LookupCounter();
		counter.allows("search_vault");
		assert.equal(counter.allows("edit"), true);
		assert.equal(allowed(counter, "bash", 30), 30);
	});
});

describe("search and document API", () => {
	const port = 18791;
	const token = "search-test-token";
	const record = "10_Projects/EEG/experiments/2026-12-01 작업 기록.md";
	let root = "";
	let vault = "";
	let close: () => Promise<void> = async () => {};

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "proctor-search-"));
		// 설정 화면의 모델 목록을 읽는 Pi가 진짜 홈에 빈 파일을 만들지 않게
		process.env.PROCTOR_CODING_AGENT_DIR = join(root, ".agent");
		vault = join(root, "vault");
		await mkdir(join(vault, "10_Projects", "EEG", "experiments"), { recursive: true });
		await mkdir(join(vault, ".obsidian"));
		await mkdir(join(vault, "90_Templates"));
		await mkdir(join(root, "outside"));
		await writeFile(join(vault, record), "---\ndate: 2026-12-01\n---\n# 기록\n전처리 끝\n");
		await writeFile(join(vault, "90_Templates", "틀.md"), "전처리\n");
		await writeFile(join(vault, ".obsidian", "secret.md"), "전처리\n");
		await writeFile(join(root, "outside", "private.md"), "전처리\n");
		// 폴더 링크: Windows에서는 관리자 권한이 없어도 되는 junction
		await symlink(join(root, "outside"), join(vault, "linked"), "junction");
		const server = await startServer({
			port,
			vaultRoot: vault,
			ledgerPath: join(root, "ledger.json"),
			access: { token, allowedHosts: localHosts(port) },
			engine: undefined,
			work: undefined,
			venueCheck: { auto: false, statePath: "unused-venue-checks.json" },
		});
		close = server.close;
	});

	after(async () => {
		await close();
		await rm(root, { recursive: true, force: true });
	});

	const get = async (path: string, params: Record<string, string>) => {
		const response = await fetch(`http://127.0.0.1:${port}${path}?${new URLSearchParams(params)}`, {
			headers: { cookie: `proctor_token=${token}` },
		});
		return { status: response.status, body: (await response.json()) as unknown };
	};

	it("finds vault notes but not templates, hidden folders or linked folders", async () => {
		const { body } = await get("/api/search", { q: "전처리를" });
		assert.deepEqual(
			(body as SearchResult).hits.map((hit) => hit.path),
			[record],
		);
	});

	it("sees edits made in Obsidian", async () => {
		const path = join(vault, "00_Inbox.md");
		await writeFile(path, "하나\n");
		assert.equal((await readVaultFiles(vault)).find((found) => found.path === "00_Inbox.md")?.text, "하나\n");
		await writeFile(path, "하나 둘\n");
		assert.equal((await readVaultFiles(vault)).find((found) => found.path === "00_Inbox.md")?.text, "하나 둘\n");
		await rm(path);
		assert.equal((await readVaultFiles(vault)).length, 1);
	});

	it("reads a document without its frontmatter", async () => {
		const { status, body } = await get("/api/document", { path: record });
		assert.equal(status, 200);
		assert.deepEqual(body as VaultDocument, {
			path: record,
			title: "2026-12-01 작업 기록",
			body: "# 기록\n전처리 끝",
		});
	});

	it("refuses paths outside the vault", async () => {
		const paths = [
			"../outside/private.md",
			"linked/private.md",
			".obsidian/secret.md",
			"10_Projects/../../outside/private.md",
			"..\\outside\\private.md",
			join(root, "outside", "private.md"),
			"",
		];
		for (const path of paths) assert.equal((await get("/api/document", { path })).status, 404, path);
	});

	it("tells an open screen when the vault changes", async () => {
		const response = await fetch(`http://127.0.0.1:${port}/api/events`, {
			headers: { cookie: `proctor_token=${token}` },
			signal: AbortSignal.timeout(15_000),
		});
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		let seen = new TextDecoder().decode((await reader.read()).value);
		assert.match(seen, /"type":"engine","state":"off"/);
		// 첫 상태를 읽은 뒤에 바뀌도록 두 번 고친다 (첫 상태는 알리지 않음)
		const path = join(vault, "00_Inbox.md");
		await writeFile(path, "하나\n");
		await new Promise((done) => setTimeout(done, 300));
		await writeFile(path, "하나 둘 셋\n");
		while (!seen.includes('"type":"vault"')) seen += new TextDecoder().decode((await reader.read()).value);
		await reader.cancel();
		await rm(path);
	});

	it("shows how it is set up", async () => {
		const { status, body } = await get("/api/settings", {});
		assert.equal(status, 200);
		assert.deepEqual([(body as SettingsView).settings.vault, (body as SettingsView).vaultReachable], [vault, true]);
	});

	it("lists the day records in the project view", async () => {
		const { body } = await get("/api/projects/EEG", {});
		assert.deepEqual((body as ProjectView).records, [{ date: "2026-12-01", title: "작업 기록", path: record }]);
	});
});

describe("noteRoute", () => {
	it("opens research notes where they can be edited, and others or a heading in the reader", () => {
		const log = "10_Projects/A/log/x.md";
		assert.deepEqual(noteRoute(log, undefined), { kind: "project", name: "A", tab: "notes", note: "x.md" });
		assert.deepEqual(noteRoute(log, "서론"), { kind: "document", path: log, heading: "서론" });
		assert.deepEqual(noteRoute("10_Projects/A/tasks.md", undefined), { kind: "project", name: "A", tab: "tasks" });
		assert.deepEqual(noteRoute("a.md", undefined), { kind: "document", path: "a.md" });
	});
});
