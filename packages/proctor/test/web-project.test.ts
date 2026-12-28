// 프로젝트 API 시험: 엔진 없이 띄운 실제 서버에 할 일·연구노트 쓰기를 보내고 볼트 파일을 확인한다.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { NoteSummary } from "../src/vault/notes.ts";
import { localHosts } from "../src/web/security.ts";
import { startServer } from "../src/web/server.ts";

describe("project API", () => {
	const port = 18789;
	const token = "project-test-token";
	const base = `http://127.0.0.1:${port}`;
	let vault = "";
	let tasksPath = "";
	let close: () => Promise<void> = async () => {};

	before(async () => {
		vault = await mkdtemp(join(tmpdir(), "proctor-project-"));
		const dir = join(vault, "10_Projects", "EEG");
		await mkdir(dir, { recursive: true });
		tasksPath = join(dir, "tasks.md");
		await writeFile(join(dir, "_project.md"), "---\ntitle: EEG 감정 인식\n---\n## 목표\n- 질문\n");
		await writeFile(tasksPath, "- [ ] 첫째 🆔 rpm-1\n연구원님 메모\n");
		const server = await startServer({
			port,
			vaultRoot: vault,
			ledgerPath: join(vault, "ledger.json"),
			access: { token, allowedHosts: localHosts(port) },
			engine: undefined,
			work: undefined,
			venueCheck: { auto: false, statePath: "unused-venue-checks.json" },
		});
		close = server.close;
	});

	after(async () => {
		await close();
		await rm(vault, { recursive: true, force: true });
	});

	const call = async (method: string, path: string, body?: unknown) => {
		const response = await fetch(`${base}${path}`, {
			method,
			headers: { cookie: `proctor_token=${token}`, origin: base, "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		return { status: response.status, body: (await response.json()) as Record<string, unknown> };
	};

	it("reads the project view", async () => {
		const { status, body } = await call("GET", "/api/projects/EEG");
		assert.equal(status, 200);
		assert.equal((body.project as { title: string }).title, "EEG 감정 인식");
		assert.equal(body.goals, "## 목표\n- 질문");
	});

	it("creates a project once, from the Researcher's template when there is one", async () => {
		const path = (name: string) => join(vault, "10_Projects", name, "_project.md");
		const code = ["~/code/new", "D:\\code\\new", "gpu1:~/new"];
		const body = { name: "새 연구: 1", code, github: "https://github.com/me/new.git" };
		assert.equal((await call("POST", "/api/projects", body)).status, 400);
		assert.deepEqual((await call("POST", "/api/projects", { ...body, name: "새 연구 1" })).body, {
			name: "새 연구 1",
		});
		const made = await readFile(path("새 연구 1"), "utf8");
		assert.match(made, /^---\nname: "새 연구 1"\nstatus: active\n/);
		assert.match(made, /^code: \[~\/code\/new, "D:\/code\/new", "gpu1:~\/new"\]$/m);
		assert.match(made, /^github: me\/new$/m);
		assert.equal((await call("POST", "/api/projects", { name: "새 연구 1" })).status, 409);
		assert.equal(await readFile(path("새 연구 1"), "utf8"), made);

		await mkdir(join(vault, "90_Templates"));
		const template = "---\nname: {{title}}\ngithub:\nstarted: {{date}}\n---\n# {{title}}\n## 가설\n";
		await writeFile(join(vault, "90_Templates", "Project.md"), template);
		await call("POST", "/api/projects", { name: "2027", github: "me/x" });
		const filled = await readFile(path("2027"), "utf8");
		assert.match(filled, /^---\nname: "2027"\ngithub: me\/x\nstarted: \d{4}-\d{2}-\d{2}\n---\n# 2027\n## 가설\n$/);
	});

	it("refuses names, folders and repositories it could not read back", async () => {
		const status = async (body: object) => (await call("POST", "/api/projects", body)).status;
		for (const name of ["", "..", ".x", "_x", "a/b", "a\\b", "a.", "a[b]", "x\ny", "가".repeat(81)])
			assert.equal(await status({ name }), 400, name);
		for (const folder of ["code", "~/a\nstatus: x", "ssh -x"])
			assert.equal(await status({ name: "안 됨", code: [folder] }), 400, folder);
		assert.equal(await status({ name: "안 됨", github: "없음" }), 400);
		assert.equal((await call("GET", "/api/projects/안 됨")).status, 404);
	});

	it("adds a task and changes its status, keeping the Researcher's lines", async () => {
		assert.equal((await call("POST", "/api/projects/EEG/tasks", { title: "둘째", due: "2026-12-09" })).status, 201);
		assert.equal(
			await readFile(tasksPath, "utf8"),
			"- [ ] 첫째 🆔 rpm-1\n연구원님 메모\n- [ ] 둘째 📅 2026-12-09 🆔 proctor-1\n",
		);
		const change = { line: 0, raw: "첫째 🆔 rpm-1", status: "doing" };
		assert.equal((await call("POST", "/api/projects/EEG/tasks/status", change)).status, 200);
		assert.match(await readFile(tasksPath, "utf8"), /^- \[\/\] 첫째 🆔 rpm-1\n연구원님 메모\n/);
	});

	it("answers 409 when the line changed in the vault since the screen read it", async () => {
		await writeFile(tasksPath, "- [/] 첫째 (Obsidian에서 고침) 🆔 rpm-1\n");
		const stale = { line: 0, raw: "첫째 🆔 rpm-1", status: "done" };
		assert.equal((await call("POST", "/api/projects/EEG/tasks/status", stale)).status, 409);
		assert.equal(await readFile(tasksPath, "utf8"), "- [/] 첫째 (Obsidian에서 고침) 🆔 rpm-1\n");
	});

	it("edits and deletes a task, telling bad values from tasks that changed meanwhile", async () => {
		await writeFile(tasksPath, "- [/] 첫째 🆔 rpm-1\n    설명\n- [ ] 둘째\n");
		const path = "/api/projects/EEG/tasks";
		const seen = { line: 0, raw: "첫째 🆔 rpm-1", description: ["설명"] };
		const change = { seen, title: "첫째 고침 #글", priority: "high", description: ["새 설명"] };
		assert.equal((await call("PUT", path, { ...change, title: "" })).status, 400);
		assert.equal((await call("PUT", path, change)).status, 200);
		assert.equal(await readFile(tasksPath, "utf8"), "- [/] 첫째 고침 #글 ⏫ 🆔 rpm-1\n    새 설명\n- [ ] 둘째\n");
		assert.equal((await call("DELETE", path, { seen })).status, 409);
		const now = { line: 0, raw: "첫째 고침 #글 ⏫ 🆔 rpm-1", description: ["새 설명"] };
		assert.equal((await call("DELETE", path, { seen: now })).status, 200);
		assert.equal(await readFile(tasksPath, "utf8"), "- [ ] 둘째\n");
	});

	it("adds events to calendar.md and removes them", async () => {
		const path = "/api/projects/EEG/events";
		const calendar = join(vault, "10_Projects", "EEG", "calendar.md");
		assert.equal((await call("POST", path, { title: "발표", date: "2026-12-29", time: "14:00" })).status, 201);
		assert.equal((await call("POST", path, { title: "랩미팅", date: "2026-12-29", weekly: true })).status, 201);
		assert.equal((await call("POST", path, { title: "", date: "2026-12-29" })).status, 400);
		assert.equal(await readFile(calendar, "utf8"), "# 일정\n\n- 2026-12-29 14:00 발표\n- 매주 화 랩미팅\n");
		assert.equal((await call("DELETE", path, { raw: "- 2026-12-29 14:00 발표" })).status, 200);
		assert.equal((await call("DELETE", path, { raw: "- 2026-12-29 14:00 발표" })).status, 409);
		assert.equal(await readFile(calendar, "utf8"), "# 일정\n\n- 매주 화 랩미팅\n");
	});

	it("creates and edits notes, refusing stale edits", async () => {
		const created = await call("POST", "/api/projects/EEG/notes", {
			date: "2026-12-01",
			title: "전처리",
			body: "첫 글",
		});
		assert.deepEqual(created, { status: 201, body: { file: "2026-12-01 전처리.md" } });
		const path = "/api/projects/EEG/notes/2026-12-01%20%EC%A0%84%EC%B2%98%EB%A6%AC.md";
		const note = await call("GET", path);
		assert.equal(note.body.content, "---\ndate: 2026-12-01\nproject: EEG\n---\n\n첫 글\n");
		assert.equal((await call("PUT", path, { content: "고침", baseHash: note.body.hash })).status, 200);
		assert.equal((await call("PUT", path, { content: "또 고침", baseHash: note.body.hash })).status, 409);

		// 버리기: 화면이 읽은 판일 때만, 지우지 않고 볼트의 .trash로 (앞서 버린 같은 이름은 덮지 않는다)
		assert.equal((await call("DELETE", path, { baseHash: note.body.hash })).status, 409);
		const file = decodeURIComponent(path.split("/").at(-1) ?? "");
		await mkdir(join(vault, ".trash"), { recursive: true });
		await writeFile(join(vault, ".trash", file), "앞서 버린 글");
		const latest = await call("GET", path);
		assert.equal((await call("DELETE", path, { baseHash: latest.body.hash })).status, 200);
		assert.equal((await call("GET", path)).status, 404);
		assert.equal(await readFile(join(vault, ".trash", file), "utf8"), "앞서 버린 글");
		assert.equal(await readFile(join(vault, ".trash", file.replace(/\.md$/, " (2).md")), "utf8"), "고침");
	});

	it("links a new note to its task, accepting only an id", async () => {
		const note = { date: "2026-12-02", title: "첫째", body: "", task: "rpm-1" };
		assert.equal((await call("POST", "/api/projects/EEG/notes", note)).status, 201);
		const { body } = await call("GET", "/api/projects/EEG");
		assert.equal((body.notes as NoteSummary[]).find((found) => found.title === "첫째")?.task, "rpm-1");
		assert.equal((await call("POST", "/api/projects/EEG/notes", { ...note, task: "a\nb: c" })).status, 400);
	});

	it("stores a pasted image and gives it back, refusing other files", async () => {
		const url = `${base}/api/projects/EEG/attachments`;
		const headers = { cookie: `proctor_token=${token}`, origin: base };
		const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
		const post = (type: string, body: Uint8Array<ArrayBuffer>) =>
			fetch(url, { method: "POST", headers: { ...headers, "content-type": type }, body });
		const names = [];
		for (let copy = 0; copy < 2; copy++) {
			const saved = await post("image/png", bytes);
			assert.equal(saved.status, 201);
			names.push(((await saved.json()) as { file: string }).file);
		}
		assert.notEqual(names[0], names[1]);
		assert.match(names[0], /^\d{4}-\d{2}-\d{2} \d{6}\.png$/);
		const image = await fetch(`${url}/${encodeURIComponent(names[0])}`, { headers });
		assert.equal(image.headers.get("content-type"), "image/png");
		assert.deepEqual(new Uint8Array(await image.arrayBuffer()), bytes);
		assert.equal((await post("image/svg+xml", bytes)).status, 415);
		for (const file of ["..%2F_project.md", "..%2Fx.png", "no.png", "a.constructor"])
			assert.equal((await fetch(`${url}/${file}`, { headers })).status, 404, file);
	});

	it("refuses names that leave the project or log folder", async () => {
		// fetch가 ..을 미리 정리해 다른 주소가 되므로 404, 이름 검사는 역슬래시로 본다
		assert.equal((await call("GET", "/api/projects/..")).status, 404);
		assert.equal((await call("GET", "/api/projects/a%5Cb")).status, 400);
		assert.equal((await call("GET", "/api/projects/EEG/notes/..%2F..%2F_project.md")).status, 404);
		assert.equal((await call("GET", "/api/projects/nope")).status, 404);
	});
});
