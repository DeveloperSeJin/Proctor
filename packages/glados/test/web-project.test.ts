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
		vault = await mkdtemp(join(tmpdir(), "glados-project-"));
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
			headers: { cookie: `glados_token=${token}`, origin: base, "content-type": "application/json" },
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

	it("adds a task and changes its status, keeping the Researcher's lines", async () => {
		assert.equal((await call("POST", "/api/projects/EEG/tasks", { title: "둘째", due: "2026-12-09" })).status, 201);
		assert.equal(
			await readFile(tasksPath, "utf8"),
			"- [ ] 첫째 🆔 rpm-1\n연구원님 메모\n- [ ] 둘째 📅 2026-12-09 🆔 glados-1\n",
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
		const headers = { cookie: `glados_token=${token}`, origin: base };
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
