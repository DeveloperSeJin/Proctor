// 볼트 정리 시험: 묻는 일과 묻지 않는 일, 앞 글 남기기, 링크, 볼트 밖, 작업 기록 지키기, Pi의 edit·write 막기.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	addToNote,
	editNote,
	insertText,
	insideVault,
	linkChanger,
	listNotes,
	moveNote,
	type Organizer,
	readVaultNote,
	trashVaultNote,
} from "../src/vault/organize.ts";
import { registerOrganizeTools } from "../src/vault/organize-tools.ts";
import { onlyReads } from "../src/vault/shell.ts";
import { asksToSee, findToShow } from "../src/vault/show.ts";
import { contentHash, createFile, recordedHash } from "../src/vault/tracked-write.ts";

const LOG = "10_Projects/A/log";

describe("organizing the vault", () => {
	let root = "";
	let vault = "";
	let answer = true;
	let asked: string[] = [];
	let organizer: Organizer;
	const put = async (path: string, text: string) => {
		await mkdir(dirname(join(vault, path)), { recursive: true });
		await writeFile(join(vault, path), text);
	};
	const get = (path: string) => readFile(join(vault, path), "utf8");
	const trash = async () => (await readdir(join(vault, ".trash")).catch(() => [])).sort();

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "proctor-organize-"));
		vault = join(root, "vault");
		answer = true;
		asked = [];
		organizer = {
			vaultRoot: vault,
			ledgerPath: join(root, "ledger.json"),
			kept: new Set(),
			approve: async (title) => {
				asked.push(title);
				return answer;
			},
		};
		await put(`${LOG}/2026-12-01 첫 실험.md`, "---\ndate: 2026-12-01\n---\n결과는 0.7\n- 다음: \n");
		await put("10_Projects/A/_project.md", "---\nstatus: active\n---\n[[2026-12-01 첫 실험]]을 본다\n");
	});
	afterEach(() => rm(root, { recursive: true, force: true }));

	it("asks before changing text, keeps the old version once, and changes nothing when refused", async () => {
		const path = `${LOG}/2026-12-01 첫 실험.md`;
		const before = await get(path);
		answer = false;
		await assert.rejects(editNote(organizer, path, "0.7", "0.8"), /did not approve/);
		assert.equal(await get(path), before);
		assert.deepEqual(await trash(), []);
		answer = true;
		await editNote(organizer, path, "0.7", "0.8");
		await editNote(organizer, join(vault, path), "0.8", "0.9");
		assert.equal(await get(path), before.replace("0.7", "0.9"));
		assert.match(asked[0], /0\.7[\s\S]*0\.8/);
		assert.deepEqual(await trash(), ["2026-12-01 첫 실험 (고치기 전).md"]);
		assert.equal(await get(".trash/2026-12-01 첫 실험 (고치기 전).md"), before);
	});

	it("fills blanks and adds text without asking, but asks for a new note", async () => {
		const path = `${LOG}/2026-12-01 첫 실험.md`;
		await editNote(organizer, path, "- 다음: ", "- 다음: 반복 3회");
		await addToNote(organizer, path, "- 끝", undefined);
		assert.match(await get(path), /- 다음: 반복 3회\n- 끝\n$/);
		await addToNote(organizer, "10_Projects/A/notes/new.md", "새 글", "요약");
		assert.equal(await get("10_Projects/A/notes/new.md"), "## 요약\n\n새 글\n");
		assert.equal(asked.length, 1);
		await assert.rejects(
			addToNote(organizer, "10_Projects/Wrong/a.md", "x", undefined),
			/no project "Wrong". Projects: A/,
		);
	});

	it("tells a request to see something from other requests", async () => {
		const answer = (reply: string) => () => Promise.resolve(reply);
		assert.equal(await asksToSee("서론 보여줘", answer('{"asks": "show"}')), true);
		assert.equal(await asksToSee("서론 써줘", answer('{"asks": "change"}')), false);
		assert.equal(await asksToSee("?", answer("show or answer")), false);
	});

	it("lets the model pick a note or heading by number, and shows nothing when none fits", async () => {
		await put("10_Projects/A/drafts/paper.md", "# Paper\n\n## 1. Introduction\n글\n");
		await put("10_Projects/A/experiments/2026-12-01 작업 기록.md", "## 세션 제목\n");
		let prompt = "";
		const pick = (reply: (number: (line: string) => string) => string) => (asked: string) => {
			prompt = asked;
			const number = (line: string) => new RegExp(`(\\d+)\\. (?:# )?${line}`).exec(asked)?.[1] ?? "none";
			return Promise.resolve(reply(number));
		};
		const intro = pick((number) => `{"best": ${number("1. Introduction")}, "also": [${number(LOG)}, 999]}`);
		assert.deepEqual(await findToShow(vault, "서론 보여줘", "2026-12-28", intro), {
			path: "10_Projects/A/drafts/paper.md",
			heading: "1. Introduction",
			text: "## 1. Introduction\n글\n",
			also: [`${LOG}/2026-12-01 첫 실험.md`],
		});
		assert.match(prompt, /서론 보여줘/);
		assert.doesNotMatch(prompt, /세션 제목/);
		for (const reply of ['{"best": 0, "also": [1]}', "모르겠습니다", '{"best": 999}'])
			assert.equal(
				await findToShow(
					vault,
					"zebra",
					"2026-12-28",
					pick(() => reply),
				),
				undefined,
			);
	});

	it("refuses text it cannot place, and edits that break the properties", async () => {
		const path = `${LOG}/2026-12-01 첫 실험.md`;
		await assert.rejects(editNote(organizer, path, "없는 글", "x"), /is not in/);
		await assert.rejects(editNote(organizer, path, "2026", "2027\n2026: ["), /properties/);
		await put("two.md", "a\na\n");
		await assert.rejects(editNote(organizer, "two.md", "a", "b"), /2 times/);
		await assert.rejects(addToNote(organizer, path, "x", "없는 제목"), /no heading/);
		assert.deepEqual(asked, []);
	});

	it("keeps Windows line ends", async () => {
		await put("win.md", "하나\r\n둘\r\n");
		await editNote(organizer, "win.md", "하나\n둘", "하나\n셋");
		await addToNote(organizer, "win.md", "넷", undefined);
		assert.equal(await get("win.md"), "하나\r\n셋\r\n\r\n넷\r\n");
	});

	it("moves a note with its links, and never over another note", async () => {
		const path = `${LOG}/2026-12-01 첫 실험.md`;
		await put(`${LOG}/taken.md`, "x");
		await assert.rejects(moveNote(organizer, path, `${LOG}/taken.md`), /already exists/);
		await moveNote(organizer, path, `${LOG}/2026-12-01 Baseline.md`);
		assert.match(await get("10_Projects/A/_project.md"), /\[\[2026-12-01 Baseline\]\]을/);
		assert.match(await listNotes(vault, "10_Projects/A/log"), /^2 notes:\n.*Baseline\.md\n.*taken\.md$/);
		assert.match(asked[0], /_project\.md/);
	});

	it("reads a note by name, cuts long ones, and names the folders when one is wrong", async () => {
		assert.match(await readVaultNote(vault, "2026-12-01 첫 실험"), /^10_Projects.*\.md\n\n---\n[\s\S]*결과는 0\.7/);
		await put("long.md", "가".repeat(12_005));
		assert.match(await readVaultNote(vault, "long.md"), /\[5 more characters/);
		assert.match(await listNotes(vault, "10_Projects/a-b"), /No notes[\s\S]*10_Projects\/A\/log/);
	});

	it("finds a note by its name alone, but does not choose between two or create at the top", async () => {
		await editNote(organizer, "2026-12-01 첫 실험", "0.7", "0.8");
		await moveNote(organizer, "2026-12-01 첫 실험.md", "2026-12-01 Baseline");
		assert.match(await get(`${LOG}/2026-12-01 Baseline.md`), /0\.8/);
		await put("10_Projects/B/_project.md", "x");
		await assert.rejects(editNote(organizer, "_project", "x", "y"), /Several notes/);
		await assert.rejects(addToNote(organizer, "없는 노트", "x", undefined), /give its folder/);
	});

	it("puts deleted notes in .trash and leaves the files Proctor needs in place", async () => {
		await trashVaultNote(organizer, `${LOG}/2026-12-01 첫 실험.md`);
		assert.deepEqual(await trash(), ["2026-12-01 첫 실험.md"]);
		await put("10_Projects/A/experiments/2026-12-01 작업 기록.md", "x");
		for (const path of ["_project.md", "experiments/2026-12-01 작업 기록.md"]) {
			await assert.rejects(trashVaultNote(organizer, `10_Projects/A/${path}`), /not moved or deleted/);
			await assert.rejects(moveNote(organizer, `10_Projects/A/${path}`, "x.md"), /not moved or deleted/);
		}
	});

	it("stays inside the vault", async () => {
		await writeFile(join(root, "out.md"), "밖");
		await mkdir(join(root, "outside"));
		await symlink(join(root, "outside"), join(vault, "link"), "junction");
		for (const path of ["../out.md", join(root, "out.md"), ".obsidian/a.md", "a.txt", "link/a.md", "a:b.md", ""])
			await assert.rejects(
				addToNote(organizer, path, "x", undefined),
				/not a note path|outside the vault|There is no note/,
				path,
			);
		assert.deepEqual(await readdir(join(root, "outside")), []);
		assert.equal(insideVault(vault, "..note.md"), "..note.md");
	});

	it("treats a log edited on request as the Researcher's, so collecting does not write over it", async () => {
		const path = "10_Projects/A/experiments/2026-12-01 작업 기록.md";
		await createFile(join(vault, path), "기록\n", organizer.ledgerPath);
		assert.equal(await recordedHash(join(vault, path), organizer.ledgerPath), contentHash("기록\n"));
		await addToNote(organizer, path, "덧붙임", undefined);
		assert.equal(await recordedHash(join(vault, path), organizer.ledgerPath), undefined);
	});

	it("blocks Pi's edit and write in the vault only", async () => {
		const handlers: ((event: unknown, ctx: unknown) => Promise<{ block?: boolean } | undefined>)[] = [];
		const pi = {
			on: (name: string, handler: (typeof handlers)[number]) => name === "tool_call" && handlers.push(handler),
			registerTool: () => {},
		};
		registerOrganizeTools(pi as unknown as ExtensionAPI);
		const known = process.env.PROCTOR_VAULT;
		process.env.PROCTOR_VAULT = vault;
		try {
			const blocked = async (toolName: string, path: string, cwd: string) =>
				(await handlers[0]({ type: "tool_call", toolName, input: { path } }, { cwd }))?.block === true;
			assert.equal(await blocked("write", "a.md", vault), true);
			assert.equal(await blocked("edit", join(vault, "a.md"), root), true);
			assert.equal(await blocked("edit", "vault/a.md", root), true);
			assert.equal(await blocked("write", "a.md", root), false);
			assert.equal(await blocked("write", join(root, "a.md"), vault), false);
			assert.equal(await blocked("read", "a.md", vault), false);
			const shell = async (command: string, cwd: string) =>
				(await handlers[1]({ type: "tool_call", toolName: "bash", input: { command } }, { cwd, hasUI: false }))
					?.block === true;
			assert.equal(await shell("sed -i s/a/b/ a.md", vault), true);
			assert.equal(await shell(`touch "${vault}/a.md"`, root), true);
			assert.equal(await shell("touch a.md", root), false);
			assert.equal(await shell("cat a.md", vault), false);
		} finally {
			if (known === undefined) delete process.env.PROCTOR_VAULT;
			else process.env.PROCTOR_VAULT = known;
		}
	});
});

describe("onlyReads", () => {
	it("lets reading through and nothing else", () => {
		for (const command of [
			"ls -la '10_Projects/A > B' | head -5",
			'cd 10_Projects && cat "a b.md" 2>/dev/null',
			"find . -name '*.md' | xargs grep -l intro 2>&1",
		])
			assert.equal(onlyReads(command), true, command);
		for (const command of [
			"sed -i 's/1/2/' a.md",
			"echo x > a.md",
			"cat a.md; mv a.md b.md",
			"find . -exec rm {} +",
			"echo $(tee a.md)",
			'echo \\"; mv a b; echo \\"',
			"python fix.py",
			"ls | xargs mv -t x",
		])
			assert.equal(onlyReads(command), false, command);
	});
});

describe("insertText", () => {
	it("adds at the end of a section, joining lists and skipping code", () => {
		const note = "# A\n\n## 할 것\n- 하나\n\n### 작은\n글\n\n```\n## 할 것\n```\n\n## 끝\n글\n";
		assert.equal(insertText("## B\n- 하나\n\n## C\n", "- 둘", "B"), "## B\n- 하나\n- 둘\n\n## C\n");
		assert.equal(insertText(note, "새 글", "## 할 것"), note.replace("```\n\n## 끝", "```\n\n새 글\n\n## 끝"));
		assert.equal(insertText("글", "더", undefined), "글\n\n더\n");
	});
});

describe("linkChanger", () => {
	it("changes names, aliases, headings, embeds and paths, and leaves other links", () => {
		const change = linkChanger("p/Old.md", "q/New.md", ["p/Old.md", "x.md"]);
		assert.equal(
			change("[[Old]] ![[old|별명]] [[Old#제목]] [[p/Old.md]] | [[Old\\|표]] | [[Older]] [[z/Old]]"),
			"[[New]] ![[New|별명]] [[New#제목]] [[q/New]] | [[New\\|표]] | [[Older]] [[z/Old]]",
		);
	});

	it("does not guess between notes with the same name", () => {
		assert.equal(linkChanger("p/A.md", "q/B.md", ["p/A.md", "r/A.md"])("[[A]] [[p/A]]"), "[[A]] [[q/B]]");
		assert.equal(linkChanger("p/A.md", "q/B.md", ["p/A.md", "r/B.md"])("[[A]]"), "[[q/B]]");
	});
});
