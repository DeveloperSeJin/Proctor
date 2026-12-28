// 에이전트 결과 한 장의 시험: 조각 나누기, 턴 읽기, 모델이 고른 번호, 연구원님이 고친 칸 지키기.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { tidy } from "../src/web/findings-routes.ts";
import { splitBlocks } from "../src/work/blocks.ts";
import { type AskModel, collectFindings, parsePicks, pickResults, replaceSection } from "../src/work/findings.ts";
import { workHome } from "../src/work/homes.ts";
import {
	noteSources,
	parseProgress,
	progressSources,
	readProgress,
	recentNotes,
	updateProgress,
} from "../src/work/progress.ts";
import { parseTurns } from "../src/work/turns.ts";

const ANSWER = `정리했습니다.

## 점수

| | BLEU-1 |
|---|---|
| ours | 17.7 |

**남은 순서**
- 하나
  - 딸린 줄
- 둘`;

const entry = (type: string, at: string, content: unknown, more: object = {}) =>
	JSON.stringify({ type, timestamp: at, cwd: "/home/r/eeg", message: { content }, ...more });
const user = (at: string, text: string, kind = "human") => entry("user", at, text, { origin: { kind } });
const say = (at: string, text: string) => entry("assistant", at, [{ type: "text", text }]);

describe("splitBlocks", () => {
	it("keeps tables and nested items whole and remembers their heading", () => {
		assert.deepEqual(
			splitBlocks(ANSWER).map((block) => [block.heading, block.text.split("\n").length]),
			[
				[undefined, 1],
				["점수", 3],
				["점수 · 남은 순서", 2],
				["점수 · 남은 순서", 1],
			],
		);
	});
});

describe("parseTurns", () => {
	it("keeps the answer given before a background job reported back", () => {
		const turns = parseTurns(
			[
				user("t1", "돌려"),
				say("t2", "첫 결과 17.7"),
				user("t3", "끝남", "task-notification"),
				say("t4", "둘째 결과 18.1"),
			].join("\n"),
			"s",
		);
		assert.deepEqual(
			turns.map((turn) => [turn.request, turn.answer]),
			[
				["돌려", "첫 결과 17.7"],
				["돌려", "둘째 결과 18.1"],
			],
		);
	});
});

describe("parsePicks", () => {
	it("accepts only existing numbers and tells no answer from no results", () => {
		assert.deepEqual(parsePicks('{"results": [3, 1, 1, 9]}', 4), [1, 3]);
		assert.deepEqual(parsePicks('{"results": []}', 4), []);
		assert.deepEqual(parsePicks('{"results": [[1], ["#3"]]}', 4), [1, 3]);
		assert.deepEqual(parsePicks("[]", 4), []);
		assert.equal(parsePicks("잘 모르겠습니다", 4), undefined);
	});
});

describe("pickResults", () => {
	it("keeps measured numbers the model left out", async () => {
		const turn = { request: "점수", answer: "계획입니다.\n\nBLEU는 17.7입니다.\n\n결론: 나아졌습니다." };
		const picked = await pickResults(turn, async () => '{"results": [3]}');
		assert.deepEqual(
			picked?.map((block) => block.text),
			["BLEU는 17.7입니다.", "결론: 나아졌습니다."],
		);
	});
});

describe("replaceSection", () => {
	it("refuses a page without the Proctor section", () => {
		assert.equal(replaceSection("# 연구원님 글\n", "새 글"), undefined);
	});
});

describe("collectFindings", () => {
	it("copies picked blocks verbatim, reads each answer once and leaves the Researcher's edits alone", async () => {
		const root = await mkdtemp(join(tmpdir(), "proctor-findings-"));
		try {
			const vaultRoot = join(root, "vault");
			const dir = join(vaultRoot, "10_Projects", "EEG");
			const code = join(root, "eeg");
			const sessions = join(root, "home", ".claude", "projects", "eeg");
			await mkdir(dir, { recursive: true });
			await mkdir(code);
			await mkdir(sessions, { recursive: true });
			await writeFile(join(dir, "_project.md"), `---\ncode: [${JSON.stringify(code)}]\n---\n`);
			const log = join(sessions, "abcdef12-0000.jsonl");
			const now = new Date();
			const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
			const here = (line: string) => JSON.stringify({ ...JSON.parse(line), cwd: code });
			await writeFile(log, [user(at(9), "점수 줘"), say(at(8), ANSWER)].map(here).join("\n"));
			let asked = 0;
			const run = (ask: AskModel) =>
				collectFindings({
					vaultRoot,
					project: "EEG",
					homes: [workHome(join(root, "home"))],
					servers: [],
					ledgerPath: join(root, "ledger.json"),
					now,
					ask: (prompt) => {
						asked++;
						return ask(prompt);
					},
				});
			const page = join(dir, "에이전트 결과.md");

			const down = await run(() => Promise.reject(new Error("connection refused")));
			assert.deepEqual([down.outcome, down.failed, down.modelError], ["nothing", 1, "connection refused"]);

			assert.equal((await run(async () => '{"results": [2]}')).outcome, "written");
			const first = await readFile(page, "utf8");
			assert.match(first, /\| ours \| 17\.7 \|/);
			assert.doesNotMatch(first, /딸린 줄/);

			asked = 0;
			assert.deepEqual([(await run(async () => "")).outcome, asked], ["same", 0]);

			// 표시 밖에 쓴 글은 남고 칸만 새로 쓴다
			await writeFile(page, `${first}\n내 메모\n`);
			const more = [user(at(5), "하나 더"), say(at(4), "새 점수 18.1")].map(here).join("\n");
			await writeFile(log, `${await readFile(log, "utf8")}\n${more}`);
			assert.equal((await run(async () => '{"results": [1]}')).outcome, "written");
			const second = await readFile(page, "utf8");
			assert.match(second, /새 점수 18\.1[\s\S]*17\.7[\s\S]*내 메모/);

			// 칸 안을 고쳤으면 그대로 둔다
			const edited = second.replace("새 점수 18.1", "새 점수 18.1 (다시 확인)");
			await writeFile(page, edited);
			await writeFile(
				log,
				`${await readFile(log, "utf8")}\n${[user(at(3), "또"), say(at(2), "19.0")].map(here).join("\n")}`,
			);
			assert.equal((await run(async () => '{"results": [1]}')).outcome, "kept");
			assert.equal(await readFile(page, "utf8"), edited);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	it("carries over days the new section no longer has", () => {
		const page = (section: string) => replaceSection(section, "## 2026-12-27\n\n새 글");
		const wrapped = replaceSection(EMPTY, "## 2026-12-20\n\n옛 글") ?? "";
		assert.match(page(wrapped) ?? "", /2026-12-27\n\n새 글\n\n## 2026-12-20\n\n옛 글/);
	});
});

// 빈 칸 (해시는 빈 글의 것)
const EMPTY = "%% proctor:start e3b0c44298fc %%\n\n%% proctor:end %%\n";

describe("tidy", () => {
	it("does not send session text to a remote model on its own", async () => {
		const engine = { ask: async () => "", isLocal: () => false };
		const context = {
			vaultRoot: "없음",
			homes: [],
			ledgerPath: "없음",
			servers: [],
			github: undefined,
			githubDir: "없음",
		};
		const jobs = { start: () => assert.fail("시작하면 안 된다") };
		assert.equal(await tidy(context, jobs, engine), false);
		assert.equal(await tidy(context, jobs, undefined), false);
	});
});

describe("progress", () => {
	const finding = (at: string, text: string) => ({
		id: at,
		session: "s",
		at,
		request: "점수 줘",
		cwd: "/home/r/eeg",
		branch: undefined,
		place: undefined,
		blocks: [{ heading: undefined, text }],
		answerHash: "",
	});
	const findings = [
		finding("2026-12-26T01:00:00.000Z", "BLEU-1은 17.7입니다."),
		finding("2026-12-27T01:00:00.000Z", "문장은 1,234개입니다."),
	];
	const reply = (...items: object[]) => `\`\`\`json\n${JSON.stringify({ items })}\n\`\`\``;

	it("drops sentences whose numbers are not in the answer they cite", () => {
		const items = parseProgress(
			reply(
				{ source: 1, text: "문장은 1234개입니다." },
				{ source: 1, text: "BLEU-1은 17.7입니다." },
				{ source: 2, text: "BLEU-1이 18.7로 올랐습니다." },
				{ source: 9, text: "근거가 없습니다." },
			),
			progressSources(findings),
		);
		assert.deepEqual(
			items.map((item) => item.text),
			["문장은 1234개입니다."],
		);
		assert.deepEqual(parseProgress("잘 모르겠습니다", progressSources(findings)), []);
	});

	it("summarizes recent notes apart from the agents' answers", async () => {
		const root = await mkdtemp(join(tmpdir(), "proctor-progress-"));
		try {
			const log = join(root, "10_Projects", "EEG", "log");
			await mkdir(log, { recursive: true });
			await writeFile(
				join(log, "새 가설.md"),
				"---\ndate: 2026-12-27\n---\n# 새 가설\n\n- \n- 마스크 비율 0.3이 낫다\n",
			);
			await writeFile(join(log, "옛 노트.md"), "---\ndate: 2026-11-01\n---\n오래된 이야기입니다\n");
			const notes = await recentNotes(root, "EEG", "2026-12-28");
			assert.deepEqual(
				noteSources(notes).map((source) => [source.note, source.at]),
				[["새 가설.md", "2026-12-27"]],
			);
			const ledgerPath = join(root, "ledger.json");
			const ask = async (prompt: string) =>
				prompt.includes("own notes")
					? reply({ source: 1, text: "마스크 비율 0.3이 낫습니다." })
					: reply({ source: 2, text: "BLEU-1은 17.7입니다." });
			await updateProgress({ project: "EEG", findings, notes, ledgerPath, now: new Date(), ask });
			const items = (await readProgress(ledgerPath, "EEG"))?.items ?? [];
			assert.deepEqual(items.map((item) => item.note).sort(), ["새 가설.md", undefined]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	it("asks the model only when there is something new, and keeps the last summary when the model fails", async () => {
		const root = await mkdtemp(join(tmpdir(), "proctor-progress-"));
		try {
			const ledgerPath = join(root, "ledger.json");
			let asked = 0;
			const run = (given: typeof findings, answer: string) =>
				updateProgress({
					project: "EEG",
					findings: given,
					notes: [],
					ledgerPath,
					now: new Date(),
					ask: async () => {
						asked++;
						return answer;
					},
				});
			await run(findings, reply({ source: 2, text: "BLEU-1은 17.7입니다." }));
			await run(findings, "");
			assert.equal(asked, 1);
			await assert.rejects(run([...findings, finding("2026-12-28T01:00:00.000Z", "새 결과입니다.")], ""));
			assert.equal((await readProgress(ledgerPath, "EEG"))?.items[0]?.text, "BLEU-1은 17.7입니다.");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});
