// 학회 파일과 프로젝트의 target: 고치기 시험. 파일 모양은 Research PM이 만든 진짜 파일과 같다.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { addTarget, removeTarget } from "../src/vault/project.ts";
import { buildProjectView } from "../src/vault/project-view.ts";
import { buildToday } from "../src/vault/today.ts";
import { missingDates, presetFor, VENUE_PRESETS } from "../src/vault/venue-presets.ts";
import { addCheckedDates, addVenueDate, newVenue, parseVenue, removeVenueDate } from "../src/vault/venues.ts";
import { localHosts } from "../src/web/security.ts";
import { startServer } from "../src/web/server.ts";

const FILE = `---
type: venue
name: ACL2027
kind: conference
url: https://2027.aclweb.org/
checked: 2026-09-26
deadlines:
  - name: News
    date: 2026-07-03
  # 연구원님 메모
  - name: 학회 기간
    date: 2027-08-17
    end: 2027-08-22
    note: Kyoto · AoE
---
# ACL2027

<!-- rpm:venue:start — 이 표는 앞머리(deadlines)에서 자동으로 만들어져요. 날짜는 앞머리를 고치세요 -->
옛 표
<!-- rpm:venue:end -->

## 메모
- 내 메모
`;
const PAPER = { name: "논문 마감: 본문", date: "2027-01-05", end: undefined, note: "AoE" };

describe("venue files", () => {
	it("adds and removes one date, leaving everything else but the table as it was", () => {
		const added = addVenueDate("ACL2027", FILE, PAPER) ?? "";
		assert.deepEqual(
			parseVenue("ACL2027", added).dates.map((date) => date.date),
			["2026-07-03", "2027-01-05", "2027-08-17"],
		);
		assert.match(added, /# 연구원님 메모/);
		assert.match(added, /- 내 메모/);
		assert.match(added, /\*\*학회\*\* · \[공식 사이트\]\(https:\/\/2027\.aclweb\.org\/\) · 2026-09-26 확인/);
		assert.match(added, /\| 2027-01-05 \| 논문 마감: 본문 \| AoE \|/);
		const removed = removeVenueDate("ACL2027", added, PAPER) ?? "";
		assert.deepEqual(parseVenue("ACL2027", removed), parseVenue("ACL2027", FILE));
		assert.equal(removeVenueDate("ACL2027", removed, PAPER), undefined);
	});

	it("refuses dates and addresses that are not real", () => {
		for (const bad of [{ name: " " }, { date: "2027-02-30" }, { end: "2026-01-01" }])
			assert.equal(addVenueDate("ACL2027", FILE, { ...PAPER, ...bad }), undefined);
		assert.equal(newVenue({ name: "../x", kind: "conference", url: "" }), undefined);
		assert.equal(newVenue({ name: "ICLR", kind: "conference", url: "javascript:alert(1)" }), undefined);
	});

	it("fills an empty new file", () => {
		const text = newVenue({ name: "ICLR 2028", kind: "conference", url: "" }) ?? "";
		const added = addVenueDate("ICLR 2028", text, PAPER) ?? "";
		assert.deepEqual(parseVenue("ICLR 2028", added).dates, [PAPER]);
		assert.deepEqual(parseVenue("ICLR 2028", removeVenueDate("ICLR 2028", added, PAPER) ?? "x").dates, []);
	});
});

describe("venue presets", () => {
	it("holds only well-formed dates", () => {
		for (const preset of VENUE_PRESETS) {
			const empty = newVenue(preset) ?? "";
			assert.notEqual(empty, "", preset.name);
			if (preset.checked === undefined) continue;
			const text = addCheckedDates(preset.name, empty, preset.dates, preset.checked) ?? "";
			const { field: _field, ...venue } = preset;
			assert.deepEqual(parseVenue(preset.name, text), venue);
		}
	});

	it("fills only the coming dates that are missing", () => {
		const venue = parseVenue("ACL2027", FILE);
		const missing = missingDates(venue, "2027-02-20");
		assert.deepEqual(
			missing.map((date) => date.date),
			["2027-03-15", "2027-05-07", "2027-05-21"],
		);
		const filled = parseVenue("ACL2027", addCheckedDates("ACL2027", FILE, missing, "2027-02-20") ?? "");
		assert.equal(filled.checked, "2027-02-20");
		assert.equal(filled.dates.length, venue.dates.length + 3);
		assert.deepEqual(missingDates(filled, "2027-02-20"), []);
		// 연도 없이 넣은 학회도 채운다. 다른 해나 다른 학회는 아니다
		assert.equal(presetFor("ACL")?.name, "ACL2027");
		assert.equal(presetFor("ACL2026"), undefined);
		assert.equal(presetFor("NAACL")?.name, "NAACL2027");
	});
});

describe("project targets", () => {
	it("edits every shape of the list and keeps the other lines", () => {
		for (const [before, after] of [
			["target:\n  - ACL2027", "target:\n  - ACL2027\n  - ICLR2028"],
			["target: []", "target: [ICLR2028]"],
			["target: [ACL2027]", "target: [ACL2027, ICLR2028]"],
			["target:", "target: ICLR2028"],
		]) {
			const text = (target: string) => `---\nname: x # 이름\n${target}\nstatus: active\n---\n글\n`;
			assert.equal(addTarget(text(before), "ICLR2028"), text(after));
			const removed = removeTarget(text(after), "ICLR2028");
			assert.equal(removed, text(before === "target:" ? "target: []" : before));
		}
		assert.equal(removeTarget("---\ntarget: [ACL2027]\n---\n", "ICLR2028"), undefined);
	});
});

describe("venues on the web", () => {
	it("creates a venue, binds it to a project and shows its dates in the project and today", async () => {
		const vault = await mkdtemp(join(tmpdir(), "proctor-venues-"));
		const port = 18796;
		const base = `http://127.0.0.1:${port}`;
		const project = join(vault, "10_Projects", "EEG");
		await mkdir(project, { recursive: true });
		await writeFile(join(project, "_project.md"), "---\nname: EEG\ntarget: []\n---\n");
		const server = await startServer({
			port,
			vaultRoot: vault,
			ledgerPath: join(vault, "ledger.json"),
			access: { token: "t", allowedHosts: localHosts(port) },
			engine: undefined,
			work: undefined,
			venueCheck: { auto: false, statePath: "unused-venue-checks.json" },
		});
		try {
			const call = async (method: string, path: string, body: object) =>
				(
					await fetch(`${base}/api/venues${path}`, {
						method,
						headers: { cookie: "proctor_token=t", origin: base, "content-type": "application/json" },
						body: JSON.stringify(body),
					})
				).status;
			assert.equal(await call("POST", "", { name: "ACL2027", kind: "conference", url: "" }), 201);
			assert.equal(await call("POST", "", { name: "ACL2027", kind: "conference", url: "" }), 409);
			assert.equal(await call("POST", "/ACL2027/dates", PAPER), 200);
			assert.equal(await call("POST", "/ACL2027/dates", { ...PAPER, date: "언젠가" }), 400);
			assert.equal(await call("POST", "/..%2F..%2Fx/dates", PAPER), 400);
			assert.equal(await call("POST", "/ACL2027/projects", { project: "EEG" }), 200);
			const view = await buildProjectView(vault, "EEG", "2027-01-01");
			assert.deepEqual(
				view?.events.map((event) => [event.title, event.venue]),
				[["ACL2027 · 논문 마감: 본문", "ACL2027"]],
			);
			assert.equal((await buildToday(vault, "2027-01-01")).events[0]?.date, "2027-01-05");
			assert.equal(await call("DELETE", "/ACL2027/projects", { project: "EEG" }), 200);
			assert.equal((await buildToday(vault, "2027-01-01")).events.length, 0);
			// 지우면 묶은 프로젝트에서도 빠진다
			assert.equal(await call("POST", "/ACL2027/projects", { project: "EEG" }), 200);
			assert.equal(await call("DELETE", "/ACL2027", {}), 200);
			assert.match(await readFile(join(project, "_project.md"), "utf8"), /target: \[\]/);
			assert.match(await readFile(join(vault, ".trash", "ACL2027.md"), "utf8"), /논문 마감/);
		} finally {
			await server.close();
			await rm(vault, { recursive: true, force: true });
		}
	});
});
