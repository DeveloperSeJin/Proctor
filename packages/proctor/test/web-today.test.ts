// 오늘 화면 데이터 시험: 임시 볼트에 프로젝트 둘을 만들고 할 일·일정이 순서대로 모이는지.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { projectFromFrontmatter } from "../src/vault/project.ts";
import { buildToday } from "../src/vault/today.ts";
import type { StreamEvent } from "../src/web/ui/api.ts";
import { applyEvent, EMPTY_CHAT } from "../src/web/ui/chat.ts";

describe("buildToday", () => {
	let vault = "";

	before(async () => {
		vault = await mkdtemp(join(tmpdir(), "proctor-today-"));
		const eeg = join(vault, "10_Projects", "EEG");
		const nlp = join(vault, "10_Projects", "NLP");
		await mkdir(eeg, { recursive: true });
		await mkdir(nlp, { recursive: true });
		await writeFile(join(eeg, "_project.md"), "---\ntitle: EEG 감정 인식\ncode: ~/workspace/code/eeg\n---\n");
		await writeFile(
			join(eeg, "tasks.md"),
			"- [ ] 늦은 일 📅 2026-11-28\n- [x] 끝난 일 📅 2026-11-01\n- [/] 마감 없음\n",
		);
		await writeFile(join(nlp, "_project.md"), "---\ntitle: [깨진 yaml\n---\n");
		await writeFile(join(nlp, "tasks.md"), "- [ ] 급한 일 ⏫ 📅 2026-12-03\n- [ ] 보통 일 📅 2026-12-03\n");
		await writeFile(join(nlp, "calendar.md"), "- 매주 수 10:00 랩미팅\n- 알 수 없는 줄\n");
		await writeFile(join(vault, "00_Calendar.md"), "- 2026-12-25 휴일\n");
	});

	after(async () => {
		await rm(vault, { recursive: true, force: true });
	});

	it("collects open tasks by due date and priority, and events for two weeks", async () => {
		const today = await buildToday(vault, "2026-12-01");
		assert.deepEqual(today.projects, [
			{ name: "EEG", title: "EEG 감정 인식" },
			{ name: "NLP", title: "NLP" },
		]);
		assert.deepEqual(
			today.tasks.map((task) => `${task.title}${task.overdue ? " (지남)" : ""}`),
			["늦은 일 (지남)", "급한 일", "보통 일", "마감 없음"],
		);
		assert.deepEqual(
			today.events.map((event) => `${event.date} ${event.title} ${event.project ?? "볼트"}`),
			["2026-12-02 랩미팅 NLP", "2026-12-09 랩미팅 NLP"],
		);
		assert.deepEqual(today.warnings, ["NLP 일정에서 알아보지 못한 줄: - 알 수 없는 줄"]);
	});
});

describe("chat state", () => {
	it("joins text deltas, finishes tools and keeps asks until answered", () => {
		const events: StreamEvent[] = [
			{ type: "user", text: "hi" },
			{ type: "text", delta: "Hel" },
			{ type: "text", delta: "lo" },
			{ type: "tool", name: "bash", summary: "ls" },
			{ type: "tool_end", name: "bash", isError: true, summary: "boom" },
			{ type: "ask", id: "a1", title: "실행할까요?", options: ["실행하지 않음", "실행"] },
			{ type: "ask", id: "a1", title: "실행할까요?", options: ["실행하지 않음", "실행"] },
		];
		const state = events.reduce((current, event) => applyEvent(current, event, 5), EMPTY_CHAT);
		assert.deepEqual(state.entries, [
			{ kind: "researcher", text: "hi" },
			{ kind: "proctor", text: "Hello" },
			{ kind: "tool", name: "bash", summary: "ls", result: "error", resultSummary: "boom" },
		]);
		assert.deepEqual(state.asks, [
			{ id: "a1", title: "실행할까요?", options: ["실행하지 않음", "실행"], shownAt: 5 },
		]);
	});
});

describe("projectFromFrontmatter", () => {
	it("splits folders and repositories joined by commas, but not a comma inside a name", () => {
		const read = (code: string) => projectFromFrontmatter("P", { code, github: "a/b, c/d" });
		assert.deepEqual(read("~/a, gpu1:~/b, D:/c").code, ["~/a", "gpu1:~/b", "D:/c"]);
		assert.deepEqual(read("~/a, b/c").code, ["~/a, b/c"]);
		assert.deepEqual(read("~/a").github, ["a/b", "c/d"]);
	});

	it("takes the title from title or Research PM's name", () => {
		assert.equal(projectFromFrontmatter("BET", { name: "BET-JEPA" }).title, "BET-JEPA");
		assert.equal(projectFromFrontmatter("BET", { title: "제목", name: "이름" }).title, "제목");
		assert.equal(projectFromFrontmatter("BET", { name: "  " }).title, "BET");
	});
});
