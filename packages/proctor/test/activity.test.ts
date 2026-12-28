import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { buildActivity, countWork } from "../src/vault/activity.ts";
import { levelOf } from "../src/web/ui/activity-section.ts";
import { renderWorkLog, workLogFile } from "../src/work/work-log.ts";

const DAY = "2026-12-26";
const session = {
	tool: "Codex" as const,
	file: "/s.jsonl",
	cwd: "/x",
	branch: undefined,
	title: "a · b",
	prompts: ["run it"],
	lastAnswer: "- not a run",
	files: [],
	commands: ["ls"],
	start: `${DAY}T10:00:00Z`,
	end: `${DAY}T11:00:00Z`,
};
const commit = { hash: "abc1234", time: `${DAY}T10:00:00Z`, subject: "## Fix", files: ["a"] };
const log = renderWorkLog("EEG", DAY, [session, session], [], [commit], []);

describe("activity", () => {
	let vault = "";
	before(async () => {
		vault = await mkdtemp(join(tmpdir(), "proctor-activity-"));
		const eeg = join(vault, "10_Projects", "EEG");
		for (const folder of ["log", "experiments"]) await mkdir(join(eeg, folder), { recursive: true });
		await writeFile(join(eeg, "tasks.md"), `- [x] done ✅ ${DAY}\n- [x] no date\n- [ ] open ✅ ${DAY}\n`);
		await writeFile(join(eeg, "log", `${DAY} Note.md`), `---\ndate: ${DAY}\n---\ntext\n`);
		await writeFile(join(eeg, "log", "2025-01-01 Old.md"), "---\ndate: 2025-01-01\n---\ntext\n");
		await writeFile(join(eeg, "log", "2027-01-01 Later.md"), "---\ndate: 2027-01-01\n---\ntext\n");
		await writeFile(join(eeg, "experiments", workLogFile(DAY)), log);
	});
	after(() => rm(vault, { recursive: true, force: true }));

	it("counts what a work log lists, and nothing inside its answers", () => {
		assert.deepEqual(countWork(log), { sessions: 2, runs: 0, commits: 1, pulls: 0 });
	});

	it("adds notes, finished tasks and work logs per day, for the last 53 weeks", async () => {
		const activity = await buildActivity(vault, "2026-12-28");
		assert.equal(activity.from, "2025-12-28");
		assert.deepEqual(
			activity.days.map(({ date, total }) => ({ date, total })),
			[{ date: DAY, total: 5 }],
		);
		const [day] = activity.days[0].projects;
		assert.deepEqual(day.notes, [{ title: "Note", path: `10_Projects/EEG/log/${DAY} Note.md` }]);
		assert.equal(day.log, `10_Projects/EEG/experiments/${workLogFile(DAY)}`);
	});

	it("has five shades", () => {
		assert.deepEqual([0, 1, 2, 3, 6, 10, 99].map(levelOf), [0, 1, 1, 2, 3, 4, 4]);
	});
});
