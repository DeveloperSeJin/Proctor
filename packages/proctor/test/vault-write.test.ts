// 볼트 쓰기 시험: 할 일 고치기(순수 함수), 추적 쓰기, 연구노트. 연구원님 글은 그대로 남고 동시에 고친 것은 덮어쓰지 않는지.
import assert from "node:assert/strict";
import fsPromises, { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it, mock } from "node:test";
import { createNote, isSafeNoteFile, listNotes, readNote, saveNote } from "../src/vault/notes.ts";
import { appendTask, editTask, nextTaskId, removeTask, setTaskStatus } from "../src/vault/task-edit.ts";
import { parseTasks } from "../src/vault/tasks.ts";
import { contentHash, createFile, editFile, recordedHash, replaceIfUnchanged } from "../src/vault/tracked-write.ts";

const TASKS =
	"# 할 일\n\n- [ ] 첫째 📅 2026-12-03 🆔 rpm-4\n    설명 줄\n- [x] 둘째 ✅ 2026-11-20 🆔 proctor-7\n연구원님 메모\n";

describe("task edits", () => {
	it("appends one line with the next Proctor id and leaves the rest untouched", () => {
		const next = appendTask(TASKS, { title: "셋째\n줄바꿈", due: "2026-12-09", priority: "high" });
		assert.equal(next, `${TASKS}- [ ] 셋째 줄바꿈 ⏫ 📅 2026-12-09 🆔 proctor-8\n`);
		assert.equal(
			appendTask("- [ ] a", { title: "b", due: undefined, priority: undefined }),
			"- [ ] a\n- [ ] b 🆔 proctor-1\n",
		);
		assert.equal(nextTaskId(parseTasks("")), "proctor-1");
	});

	it("changes only the status mark of the line it was given", () => {
		const done = setTaskStatus(TASKS, 2, "첫째 📅 2026-12-03 🆔 rpm-4", "done", "2026-12-01");
		assert.equal(
			done,
			TASKS.replace("- [ ] 첫째 📅 2026-12-03 🆔 rpm-4", "- [x] 첫째 📅 2026-12-03 🆔 rpm-4 ✅ 2026-12-01"),
		);
		const reopened = setTaskStatus(TASKS, 4, "둘째 ✅ 2026-11-20 🆔 proctor-7", "doing", "2026-12-01");
		assert.equal(reopened, TASKS.replace("- [x] 둘째 ✅ 2026-11-20 🆔 proctor-7", "- [/] 둘째 🆔 proctor-7"));
	});

	it("refuses when the line changed since the screen read it", () => {
		assert.equal(setTaskStatus(TASKS, 2, "첫째 (예전 글)", "done", "2026-12-01"), undefined);
		assert.equal(setTaskStatus(TASKS, 3, "설명 줄", "done", "2026-12-01"), undefined);
		assert.equal(setTaskStatus(TASKS, 99, "첫째", "done", "2026-12-01"), undefined);
	});

	it("keeps Windows line endings", () => {
		const crlf = "- [ ] a 🆔 x\r\n- [ ] b\r\n";
		assert.equal(setTaskStatus(crlf, 1, "b", "review", "2026-12-01"), "- [ ] a 🆔 x\r\n- [r] b\r\n");
	});
});

describe("tracked writes and notes", () => {
	let vault = "";
	let ledger = "";

	before(async () => {
		vault = await mkdtemp(join(tmpdir(), "proctor-write-"));
		ledger = join(vault, "ledger.json");
	});

	after(async () => {
		await rm(vault, { recursive: true, force: true });
	});

	it("creates a file only when it does not exist, and records its hash", async () => {
		const path = join(vault, "a", "new.md");
		assert.deepEqual(await createFile(path, "first", ledger), { kind: "ok", hash: contentHash("first") });
		assert.deepEqual(await createFile(path, "second", ledger), { kind: "exists" });
		assert.equal(await readFile(path, "utf8"), "first");
		const recorded = JSON.parse(await readFile(ledger, "utf8"));
		assert.equal(recorded.files[path].hash, contentHash("first"));
	});

	it("creates files the same way on a disk without hard links, such as Google Drive", async () => {
		const failing = mock.method(fsPromises, "link", async () => {
			throw Object.assign(new Error("link"), { code: "EISDIR" });
		});
		syncBuiltinESMExports();
		try {
			const path = join(vault, "drive", "new.md");
			assert.deepEqual(await createFile(path, "first", ledger), { kind: "ok", hash: contentHash("first") });
			assert.deepEqual(await createFile(path, "second", ledger), { kind: "exists" });
			assert.equal(failing.mock.callCount(), 2);
			assert.equal(await readFile(path, "utf8"), "first");
			assert.deepEqual(await readdir(join(vault, "drive")), ["new.md"]);
		} finally {
			failing.mock.restore();
			syncBuiltinESMExports();
		}
	});

	it("replaces only the version that was read", async () => {
		const path = join(vault, "b.md");
		await writeFile(path, "연구원님 글");
		assert.deepEqual(await replaceIfUnchanged(path, contentHash("예전 판"), "Proctor 글", ledger), {
			kind: "conflict",
		});
		assert.equal(await readFile(path, "utf8"), "연구원님 글");
		assert.equal((await replaceIfUnchanged(path, contentHash("연구원님 글"), "고친 글", ledger)).kind, "ok");
		assert.equal(await readFile(path, "utf8"), "고친 글");
		assert.deepEqual(await editFile(join(vault, "none.md"), (text) => text, ledger), { kind: "missing" });
	});

	it("writes notes as new files and refuses paths outside log/", async () => {
		const first = await createNote(
			vault,
			"P",
			{ date: "2026-12-01", title: "EEG: 전처리/필터", body: "본문" },
			ledger,
		);
		const second = await createNote(
			vault,
			"P",
			{ date: "2026-12-01", title: "EEG: 전처리/필터", body: "둘째" },
			ledger,
		);
		assert.equal(first, "2026-12-01 EEG 전처리 필터.md");
		assert.equal(second, "2026-12-01 EEG 전처리 필터 (2).md");
		assert.deepEqual(
			(await listNotes(vault, "P")).map((note) => [note.date, note.title, note.firstLine]),
			[
				["2026-12-01", "EEG 전처리 필터", "본문"],
				["2026-12-01", "EEG 전처리 필터 (2)", "둘째"],
			],
		);
		for (const bad of ["../x.md", "a/b.md", ".hidden.md", "x.txt", "..md"])
			assert.equal(isSafeNoteFile(bad), false, bad);
		assert.equal(await readNote(vault, "P", "../../ledger.json"), undefined);
	});

	it("saves a note only if it was not changed in the vault meanwhile", async () => {
		const note = await readNote(vault, "P", "2026-12-01 EEG 전처리 필터.md");
		assert.ok(note !== undefined);
		await writeFile(join(vault, "10_Projects", "P", "log", note.file), `${note.content}Obsidian에서 더함\n`);
		assert.deepEqual(await saveNote(vault, "P", note.file, "웹에서 고침", note.hash, ledger), { kind: "conflict" });
		const fresh = await readNote(vault, "P", note.file);
		assert.ok(fresh !== undefined);
		assert.equal((await saveNote(vault, "P", note.file, "웹에서 고침", fresh.hash, ledger)).kind, "ok");
	});
});

describe("write ledger", () => {
	it("keeps every record when files are written at the same time", async () => {
		const dir = await mkdtemp(join(tmpdir(), "proctor-ledger-"));
		const ledger = join(dir, "ledger.json");
		const paths = Array.from({ length: 8 }, (_, index) => join(dir, `${index}.md`));
		await Promise.all(paths.map((path) => createFile(path, path, ledger)));
		for (const path of paths) assert.equal(await recordedHash(path, ledger), contentHash(path));
		await rm(dir, { recursive: true, force: true });
	});
});

describe("editTask and removeTask", () => {
	const text =
		"# 할 일\r\n- [/] 전처리 #실험 ⏫ 🔁 every week 📅 2026-10-01 🆔 rpm-12\r\n  - 필터\r\n    - 0.5 Hz\r\n- [ ] 다음\r\n";
	const seen = {
		line: 1,
		raw: "전처리 #실험 ⏫ 🔁 every week 📅 2026-10-01 🆔 rpm-12",
		description: ["- 필터", "  - 0.5 Hz"],
	};
	const change = { title: "EEG 전처리 #실험", due: "2027-01-02", priority: undefined, description: seen.description };

	it("changes one task, keeping its status, number, repeat rule and nested description", () => {
		assert.equal(
			editTask(text, seen, change),
			"# 할 일\r\n- [/] EEG 전처리 #실험 📅 2027-01-02 🔁 every week 🆔 rpm-12\r\n  - 필터\r\n    - 0.5 Hz\r\n- [ ] 다음\r\n",
		);
		const next = { line: 4, raw: "다음", description: [] };
		assert.match(
			editTask(text, next, { ...change, title: "다음", due: undefined, description: ["하나", "", "둘"] }) ?? "",
			/- \[ \] 다음\r\n {4}하나\r\n {4}둘\r\n$/,
		);
	});

	it("refuses values that would read back as something else, and tasks that changed meanwhile", () => {
		for (const bad of [{ title: " " }, { title: "x 🆔 y" }, { title: "x 📅 2027-03-01" }, { due: "2027-02-30" }])
			assert.equal(editTask(text, seen, { ...change, ...bad }), undefined, JSON.stringify(bad));
		assert.equal(editTask(text, { ...seen, description: ["- 필터"] }, change), undefined);
		assert.equal(removeTask(text, { ...seen, raw: "전처리" }), undefined);
	});

	it("removes a task with its description", () => {
		assert.equal(removeTask(text, seen), "# 할 일\r\n- [ ] 다음\r\n");
	});
});
