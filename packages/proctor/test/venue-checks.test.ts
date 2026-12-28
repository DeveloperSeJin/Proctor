// 학회 공식 페이지에서 날짜 읽기, 파일에 맞추는 규칙, 확인 한 바퀴의 시험. 페이지는 진짜 사이트들의 모양을 본뜬 것이다.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readVenuePage } from "../src/vault/venue-page.ts";
import { type OfficialDates, updateVenue } from "../src/vault/venue-update.ts";
import { parseVenue } from "../src/vault/venues.ts";
import { VenueChecks } from "../src/web/venue-checks.ts";

const read = (html: string) =>
	readVenuePage(html).map(({ kind, date, end }) => `${kind} ${date}${end === undefined ? "" : `~${end}`}`);

describe("readVenuePage", () => {
	it("reads dates above, beside and inside sentences", () => {
		assert.deepEqual(
			read(`<p>XCONF 2027 will take place in Kyoto from <b>August 17–22, 2027</b>.</p>
				<div>ARR submission deadline</div><div>January 4, 2027</div>
				<table><tr><td>Notification of acceptance</td><td>May 7th, 2027</td></tr></table>
				<p>Main Conference</p><p>August 20–22, 2027</p>`),
			["paper 2027-01-04", "notification 2027-05-07", "conference 2027-08-17~2027-08-22"],
		);
		assert.deepEqual(
			read("<p>Abstracts are due on Monday 1 March 2027 and full papers on Sunday 7 March 2027 (AoE).</p>"),
			["abstract 2027-03-01", "paper 2027-03-07"],
		);
	});

	it("leaves out other tracks, crossed-out dates, dates without a year and anything unclear", () => {
		for (const html of [
			"<div>News</div><div>July 3, 2027</div>",
			"<h3>Posters</h3><p>Jan. 21, 2027 Submission Due</p>",
			"<p>January 14, 2027 : TAPS submission deadline (final paper source)</p>",
			"<p>Workshop proposal submission deadline: January 14, 2027</p>",
			"<div>Paper submission deadline</div><div><del>January 4, 2027</del></div>",
			"<p>Paper submission deadline: January 4</p>",
			"<p>Paper submission deadline: February 30, 2027</p>",
			"<p>Paper deadline: May 1, 2027</p><p>Paper deadline: June 1, 2027</p>",
			"<table><tr><td colspan='2'>Workshops</td></tr><tr><td>Camera Ready</td><td>Apr 23 '27</td></tr></table>",
		])
			assert.deepEqual(read(html), [], html);
	});
});

const file = (deadlines: string) =>
	`---\nname: XCONF2027\nkind: conference\nurl: https://x.org/\n${deadlines}\n---\n# X\n`;
const PAPER = "deadlines:\n  - name: 논문 마감\n    date: 2027-01-04\n    note: 내 메모";
const page = (date: string) => readVenuePage(`<p>Paper submission deadline: ${date}</p>`);

describe("updateVenue", () => {
	const update = (text: string, date: string, known: OfficialDates, asked = false) =>
		updateVenue("XCONF2027", text, page(date), known, { today: "2026-12-28", asked });
	const dates = (text: string | undefined) => parseVenue("XCONF2027", text ?? "").dates.map((date) => date.date);

	it("moves a date Proctor wrote, and leaves one the researcher wrote", () => {
		const ours = update(file(PAPER), "January 11, 2027", { paper: { date: "2027-01-04", end: undefined } });
		assert.deepEqual(dates(ours.text), ["2027-01-11"]);
		assert.match(ours.text ?? "", /내 메모/);
		assert.equal(ours.changes[0]?.from?.date, "2027-01-04");
		const theirs = update(file(PAPER), "January 11, 2027", {});
		assert.equal(theirs.text, undefined);
		assert.equal(theirs.differs[0]?.to.date, "2027-01-11");
	});

	it("adds what is missing, but not what the researcher deleted unless asked", () => {
		const empty = file("deadlines: []");
		assert.deepEqual(dates(update(empty, "January 11, 2027", {}).text), ["2027-01-11"]);
		const known = { paper: { date: "2027-01-11", end: undefined } };
		assert.equal(update(empty, "January 11, 2027", known).text, undefined);
		assert.deepEqual(dates(update(empty, "January 11, 2027", known, true).text), ["2027-01-11"]);
		assert.equal(update(empty, "January 11, 2026", {}).text, undefined);
	});
});

describe("VenueChecks", () => {
	it("reads the site and its dates page once a day, and never opens addresses inside the network", async () => {
		const root = await mkdtemp(join(tmpdir(), "proctor-venue-checks-"));
		try {
			const venues = join(root, "40_Venues");
			await mkdir(venues);
			const path = join(venues, "XCONF2027.md");
			await writeFile(path, file("deadlines: []"));
			await writeFile(
				join(venues, "OLD2027.md"),
				file("deadlines: []").replace("https://x.org/", "https://old.org/"),
			);
			await writeFile(join(venues, "IN2027.md"), file("deadlines: []").replace("https://x.org/", "https://in.org/"));
			const opened: string[] = [];
			const pages: Record<string, string> = {
				"https://x.org/":
					"<title>XCONF 2027</title><a href='/dates'>Important Dates</a><a href='https://y.org/'>Dates</a>",
				"https://x.org/dates": "<title>XCONF 2027</title><p>Paper submission deadline: January 11, 2099</p>",
				// 지난해 페이지
				"https://old.org/": "<title>OLD 2026</title><p>Paper submission deadline: January 11, 2099</p>",
			};
			const checks = new VenueChecks({
				vaultRoot: root,
				ledgerPath: join(root, "ledger.json"),
				statePath: join(root, "state", "checks.json"),
				fetch: async (input) => {
					opened.push(String(input));
					if (String(input) === "https://in.org/")
						return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:8787/" } });
					return new Response(pages[String(input)] ?? "", { status: String(input) in pages ? 200 : 404 });
				},
			});
			await checks.checkDue(new Date());
			assert.deepEqual(opened.sort(), [
				"https://in.org/",
				"https://old.org/",
				"https://x.org/",
				"https://x.org/dates",
			]);
			assert.match(await readFile(path, "utf8"), /date: 2099-01-11/);
			const view = await checks.view();
			assert.deepEqual(
				[view.XCONF2027?.status, view.OLD2027?.status, view.IN2027?.status],
				["ok", "nothing", "failed"],
			);
			await checks.checkDue(new Date());
			assert.equal(opened.length, 4);
			assert.equal((await checks.check("XCONF2027"))?.status, "ok");
			assert.equal(await checks.check("없는 학회"), undefined);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});
