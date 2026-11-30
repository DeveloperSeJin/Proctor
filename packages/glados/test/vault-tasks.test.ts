// tasks.md 읽기 시험. 예시는 docs/record.md 2장의 Obsidian Tasks 형식.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isOpen, parseTasks } from "../src/vault/tasks.ts";

const TASKS = `# 할 일

- [/] EEG 전처리 #실험 ⏫ 📅 2026-10-01 🆔 rpm-12
    필터는 0.5–40 Hz
    채널 3개 제외
- [ ] 논문 초안 #글 📅 2026-12-10
- [r] 리뷰 받기 🔽
- [x] 데이터 받기 ✅ 2026-09-20
- [-] 취소한 일
  - [ ] 들여쓴 체크박스는 설명
- [?] 모르는 상태
본문 줄
    이 줄은 할 일 설명이 아님
`;

describe("parseTasks", () => {
	const tasks = parseTasks(TASKS);

	it("reads status, title, markers and description", () => {
		assert.equal(tasks.length, 6);
		assert.deepEqual(tasks[0], {
			line: 2,
			status: "doing",
			mark: "/",
			title: "EEG 전처리",
			raw: "EEG 전처리 #실험 ⏫ 📅 2026-10-01 🆔 rpm-12",
			id: "rpm-12",
			due: "2026-10-01",
			priority: "high",
			tags: ["실험"],
			description: ["필터는 0.5–40 Hz", "채널 3개 제외"],
		});
	});

	it("maps every status mark", () => {
		assert.deepEqual(
			tasks.map((task) => task.status),
			["doing", "todo", "review", "done", "cancelled", "other"],
		);
	});

	it("removes done dates and priorities from titles", () => {
		assert.equal(tasks[2].title, "리뷰 받기");
		assert.equal(tasks[2].priority, "low");
		assert.equal(tasks[3].title, "데이터 받기");
	});

	it("keeps indented checkboxes as description and ignores loose indented lines", () => {
		assert.deepEqual(tasks[4].description, ["- [ ] 들여쓴 체크박스는 설명"]);
		assert.deepEqual(tasks[5].description, []);
	});

	it("treats done and cancelled as closed", () => {
		assert.deepEqual(
			tasks.filter(isOpen).map((task) => task.title),
			["EEG 전처리", "논문 초안", "리뷰 받기", "모르는 상태"],
		);
	});
});
