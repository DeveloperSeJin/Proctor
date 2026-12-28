// calendar.md 읽기와 날짜별로 펴기 시험. 예시는 docs/record.md 2장.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays, occurrencesBetween, parseCalendar } from "../src/vault/calendar.ts";
import { appendEvent, eventLine, removeEvent } from "../src/vault/calendar-edit.ts";

const CALENDAR = `# 일정

- 2026-12-02 14:00 중간발표 #발표
- 2026-11-30 ~ 2026-12-03 학회 #학회
- 매주 화 14:00 랩미팅 #랩미팅 ~until 2026-12-09
- 매주 금요일 금요 회고
- 언젠가 할 일
`;

describe("parseCalendar", () => {
	const parsed = parseCalendar(CALENDAR);

	it("reads one-off, ranged and weekly events", () => {
		assert.deepEqual(
			parsed.events.map(({ raw: _raw, ...event }) => event),
			[
				{ kind: "once", start: "2026-12-02", end: "2026-12-02", time: "14:00", title: "중간발표", tags: ["발표"] },
				{ kind: "once", start: "2026-11-30", end: "2026-12-03", time: undefined, title: "학회", tags: ["학회"] },
				{ kind: "weekly", weekday: 2, time: "14:00", title: "랩미팅", tags: ["랩미팅"], until: "2026-12-09" },
				{ kind: "weekly", weekday: 5, time: undefined, title: "금요 회고", tags: [], until: undefined },
			],
		);
	});

	it("reports bullet lines it cannot read", () => {
		assert.deepEqual(parsed.unparsed, ["- 언젠가 할 일"]);
	});
});

describe("occurrencesBetween", () => {
	it("expands weekly events until their end and clips ranges to the window", () => {
		const { events } = parseCalendar(CALENDAR);
		const lines = occurrencesBetween(events, "2026-12-01", "2026-12-16").map(
			(occurrence) => `${occurrence.date} ${occurrence.title}${occurrence.end ? ` ~${occurrence.end}` : ""}`,
		);
		assert.deepEqual(lines, [
			"2026-12-01 학회 ~2026-12-03",
			"2026-12-01 랩미팅",
			"2026-12-02 중간발표",
			"2026-12-04 금요 회고",
			"2026-12-08 랩미팅",
			"2026-12-11 금요 회고",
		]);
	});
});

describe("editing calendar.md", () => {
	const event = { title: "회의 #팀", date: "2026-12-29", end: undefined, time: undefined, weekly: false };

	it("writes lines it can read back", () => {
		assert.equal(eventLine({ ...event, time: "14:00" }), "- 2026-12-29 14:00 회의 #팀");
		assert.equal(eventLine({ ...event, end: "2026-12-31" }), "- 2026-12-29 ~ 2026-12-31 회의 #팀");
		assert.equal(
			eventLine({ ...event, weekly: true, time: "09:30", end: "2027-03-31" }),
			"- 매주 화 09:30 회의 #팀 ~until 2027-03-31",
		);
	});

	it("refuses events it could not show", () => {
		for (const bad of [
			{ title: " " },
			{ title: "#팀" },
			{ date: "2026-02-30" },
			{ end: "2026-12-01" },
			{ time: "25:00" },
		])
			assert.equal(eventLine({ ...event, ...bad }), undefined);
	});

	it("removes only the line the screen read", () => {
		const line = "- 2026-12-02 14:00 중간발표 #발표";
		assert.equal(removeEvent(CALENDAR, line), CALENDAR.replace(`${line}\n`, ""));
		assert.equal(removeEvent(CALENDAR, "- 2026-12-02 15:00 중간발표 #발표"), undefined);
		assert.equal(removeEvent(CALENDAR, "# 일정"), undefined);
		assert.equal(appendEvent("메모", line), `메모\n${line}\n`);
	});
});

describe("addDays", () => {
	it("crosses month and year ends", () => {
		assert.equal(addDays("2026-12-31", 1), "2027-01-01");
		assert.equal(addDays("2026-03-01", -1), "2026-02-28");
	});
});
