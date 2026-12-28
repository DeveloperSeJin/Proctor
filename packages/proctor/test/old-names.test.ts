import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { continueOldSetup, continueOldVariables, dataFolder } from "../src/old-names.ts";
import { nextTaskId } from "../src/vault/task-edit.ts";
import { parseTasks } from "../src/vault/tasks.ts";
import { contentHash } from "../src/vault/tracked-write.ts";
import { replaceSection } from "../src/work/findings.ts";
import { workHome } from "../src/work/homes.ts";
import { readRuns } from "../src/work/runs.ts";
import { humanPrompt, withoutMark } from "../src/work/sessions.ts";

describe("what was saved under the old name GLaDOS", () => {
	let home: string;
	before(async () => {
		home = await mkdtemp(join(tmpdir(), "proctor-old-"));
	});
	after(() => rm(home, { recursive: true, force: true }));

	it("keeps the old data folder while it exists", async () => {
		assert.equal(dataFolder(home), join(home, ".proctor"));
		await mkdir(join(home, ".glados"));
		assert.equal(dataFolder(home), join(home, ".glados"));
		const env: NodeJS.ProcessEnv = { GLADOS_VAULT: "/old" };
		continueOldSetup(env, home);
		assert.equal(env.PROCTOR_VAULT, "/old");
		assert.equal(env.PROCTOR_CODING_AGENT_DIR, join(home, ".glados", "agent"));
	});

	it("takes old variables only where the new one is missing", () => {
		const env: NodeJS.ProcessEnv = { GLADOS_VAULT: "/old", PROCTOR_VAULT: "/new", GLADOS_SHARED_SERVERS: "gpu1" };
		continueOldVariables(env);
		assert.equal(env.PROCTOR_VAULT, "/new");
		assert.equal(env.PROCTOR_SHARED_SERVERS, "gpu1");
	});

	it("reads runs from both watcher folders", async () => {
		for (const [folder, run] of [
			[".glados-agent", "old"],
			[".proctor-agent", "new"],
		]) {
			await mkdir(join(home, folder, "events"), { recursive: true });
			const event = { event: "start", run, at: "2026-12-28T10:00:00+09:00", command: "python train.py", cwd: "/x" };
			await writeFile(join(home, folder, "events", "2026-12-28.jsonl"), `${JSON.stringify(event)}\n`);
		}
		assert.deepEqual((await readRuns(workHome(home))).map((run) => run.run).sort(), ["new", "old"]);
	});

	it("replaces the old section in the findings note and marks it with the new name", () => {
		const hash = contentHash("before").slice(0, 12);
		const next = replaceSection(`mine\n%% glados:start ${hash} %%\nbefore\n%% glados:end %%\nmine too\n`, "after");
		assert.match(next ?? "", /^mine\n%% proctor:start \w{12} %%\nafter[\s\S]*%% proctor:end %%\nmine too\n$/);
	});

	it("continues the task numbers", () => {
		const tasks = parseTasks("- [ ] a 🆔 glados-4\n- [ ] b 🆔 proctor-2\n");
		assert.equal(nextTaskId(tasks), "proctor-5");
	});

	it("recognizes messages sent before the name changed", () => {
		assert.equal(withoutMark("[GLaDOS에서 보냄]\nhello"), "hello");
		const prompt = "x\n[GLaDOS에서 보냄]\nrun it\n\n(GLaDOS 웹 화면이 이 대화를 읽습니다.)";
		const origin = { kind: "peer" };
		assert.equal(
			humanPrompt({ type: "attachment", attachment: { type: "queued_command", origin, prompt } }),
			"run it",
		);
	});
});
