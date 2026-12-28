// 타겟 학회·저널: 40_Venues/<이름>.md의 앞머리(종류, 공식 주소, 날짜들). 형식은 Research PM과 같다 (docs/record.md 2장).
// 프로젝트는 _project.md 앞머리의 target:에 파일 이름을 적어 묶는다. 날짜는 앞머리가 원본이고 본문의 표는 거기서 만든다.

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { say } from "../language.ts";
import type { CalendarEvent } from "./calendar.ts";
import { isDate } from "./calendar-edit.ts";
import { frontmatterEnd, keyLine } from "./frontmatter-list.ts";
import { isNewProjectName } from "./new-project.ts";
import { VENUES_DIR } from "./paths.ts";
import { readOptional } from "./project.ts";

export type VenueKind = "conference" | "journal";

/** 학회의 날짜 하나 (초록 마감, 논문 마감, 학회 기간 등). */
export interface VenueDate {
	name: string;
	date: string;
	/** 기간이면 끝나는 날 */
	end: string | undefined;
	note: string | undefined;
}

/** 학회나 저널 하나. */
export interface Venue {
	/** 파일 이름 (.md 없이). 프로젝트의 target:이 가리키는 이름 */
	name: string;
	kind: VenueKind;
	/** 공식 주소. http(s)가 아니면 없는 것으로 본다 */
	url: string | undefined;
	/** 공식 사이트에서 날짜를 확인한 날 */
	checked: string | undefined;
	/** 이른 날부터 */
	dates: VenueDate[];
}

/** 학회 파일의 경로. */
export function venuePath(vaultRoot: string, name: string): string {
	return join(vaultRoot, VENUES_DIR, `${name}.md`);
}

/** 볼트의 학회·저널을 이름 순으로. */
export async function listVenues(vaultRoot: string): Promise<Venue[]> {
	let files: string[];
	try {
		files = await readdir(join(vaultRoot, VENUES_DIR));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const names = files.filter((file) => /^[^._].*\.md$/.test(file)).map((file) => file.slice(0, -".md".length));
	const venues = await Promise.all(
		names.map(async (name) => parseVenue(name, (await readOptional(venuePath(vaultRoot, name))) ?? "")),
	);
	return venues.sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

/** 파일 글에서 학회를 읽는다. 연구원님이 손으로 쓴 값이라 알아볼 수 있는 것만 받는다. */
export function parseVenue(name: string, text: string): Venue {
	const values = frontmatterOf(text) ?? {};
	return {
		name,
		kind: values.kind === "journal" ? "journal" : "conference",
		url: typeof values.url === "string" && isWebAddress(values.url) ? values.url : undefined,
		checked: dateText(values.checked),
		dates: rawDates(values)
			.flatMap((value) => parseDate(value) ?? [])
			.sort((a, b) => a.date.localeCompare(b.date)),
	};
}

export function isWebAddress(text: string): boolean {
	return /^https?:\/\/[^\s"<>]+$/.test(text) && URL.canParse(text);
}

function frontmatterOf(text: string): Record<string, unknown> | undefined {
	try {
		return parseFrontmatter(text).frontmatter;
	} catch {
		return undefined;
	}
}

function rawDates(values: Record<string, unknown>): unknown[] {
	return Array.isArray(values.deadlines) ? values.deadlines : [];
}

function parseDate(value: unknown): VenueDate | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { name, date, end, note } = value as Record<string, unknown>;
	const start = dateText(date);
	if (start === undefined) return undefined;
	const last = dateText(end);
	return {
		name: typeof name === "string" && name.trim() !== "" ? name.trim() : "날짜",
		date: start,
		end: last !== undefined && last > start ? last : undefined,
		note: typeof note === "string" && note.trim() !== "" ? note.trim() : undefined,
	};
}

// YAML은 따옴표 없는 날짜를 Date로 읽기도 한다
function dateText(value: unknown): string | undefined {
	const text = value instanceof Date ? value.toISOString().slice(0, 10) : value;
	return typeof text === "string" && isDate(text) ? text : undefined;
}

/** 학회 날짜들을 달력의 일정으로. 여러 프로젝트가 같은 학회를 노려도 한 번만 넣게 부르는 쪽에서 고른다. */
export function venueEvents(venues: Venue[]): CalendarEvent[] {
	return venues.flatMap((venue) =>
		venue.dates.map(({ name, date, end }) => ({
			kind: "once" as const,
			start: date,
			end: end ?? date,
			time: undefined,
			title: `${venue.name} · ${say(name)}`,
			tags: [],
			raw: `${venue.name}/${name}/${date}`,
			venue: venue.name,
		})),
	);
}

/** 새 학회 파일의 글. 이름이나 주소가 맞지 않으면 undefined. */
export function newVenue(venue: { name: string; kind: VenueKind; url: string }): string | undefined {
	const { name, kind, url } = venue;
	if (!isNewProjectName(name) || (url !== "" && !isWebAddress(url))) return undefined;
	const head = `---\ntype: venue\nname: ${JSON.stringify(name)}\nkind: ${kind}\nurl: ${url === "" ? "" : JSON.stringify(url)}\ndeadlines: []\n---\n`;
	return withTable(name, `${head}# ${name}\n\n${TABLE_START}\n${TABLE_END}\n\n## 메모\n- \n`);
}

/** 공식 페이지에서 확인한 날짜들을 더하고 확인한 날(checked:)을 적은 글. 더할 것이 없거나 안전하게 못 더하면 undefined. */
export function addCheckedDates(name: string, text: string, dates: VenueDate[], checked: string): string | undefined {
	const lines = text.split("\n");
	const end = frontmatterEnd(lines);
	if (end === undefined || dates.length === 0) return undefined;
	const at = keyLine(lines, "checked", end);
	lines.splice(at < 0 ? end : at, at < 0 ? 0 : 1, `checked: ${checked}`);
	return dates.reduce<string | undefined>(
		(current, date) => (current === undefined ? undefined : addVenueDate(name, current, date)),
		lines.join("\n"),
	);
}

/** 날짜 하나를 더한 글. 날짜가 맞지 않거나 안전하게 더할 수 없으면 undefined. */
export function addVenueDate(name: string, text: string, added: VenueDate): string | undefined {
	const { date, end, note } = added;
	const title = added.name.replace(/\s+/g, " ").trim();
	if (title === "" || !isDate(date) || (end !== undefined && (!isDate(end) || end < date))) return undefined;
	const lines = [
		`- name: ${JSON.stringify(title)}`,
		`  date: ${date}`,
		...(end === undefined || end === date ? [] : [`  end: ${end}`]),
		...(note === undefined || note.trim() === ""
			? []
			: [`  note: ${JSON.stringify(note.replace(/\s+/g, " ").trim())}`]),
	];
	return editDates(name, text, (items) => [...items, lines.map((line) => `  ${line}`)]);
}

/** 화면이 본 그 날짜를 뺀 글. 그사이 바뀌어 없으면 undefined. */
export function removeVenueDate(name: string, text: string, removed: VenueDate): string | undefined {
	const wanted = JSON.stringify(removed);
	const at = rawDates(frontmatterOf(text) ?? {}).findIndex((value) => JSON.stringify(parseDate(value)) === wanted);
	return at < 0 ? undefined : editDates(name, text, (items) => items.toSpliced(at, 1));
}

/** deadlines: 칸의 항목들(항목마다 줄들)만 바꾼다. 다시 읽은 개수가 맞을 때만 돌려준다. */
function editDates(name: string, text: string, change: (items: string[][]) => string[][]): string | undefined {
	const lines = text.split("\n");
	const end = frontmatterEnd(lines);
	const values = frontmatterOf(text);
	if (end === undefined || values === undefined) return undefined;
	const at = keyLine(lines, "deadlines", end);
	let last = at + 1;
	// 다음 이름(들여 쓰지 않은 "- "가 아닌 줄)이 나올 때까지가 이 칸이다
	while (at >= 0 && last < end && /^(?:\s|-\s|$)/.test(lines[last])) last++;
	const block = at < 0 ? [] : lines.slice(at + 1, last);
	const indent = /^\s*(?=-\s)/.exec(block[0] ?? "")?.[0] ?? "";
	const items: string[][] = [];
	for (const line of block) {
		if (line.startsWith(`${indent}- `)) items.push([line]);
		else items.at(-1)?.push(line);
	}
	if (items.length !== rawDates(values).length) return undefined;
	const next = change(items);
	const written = next.length === 0 ? ["deadlines: []"] : ["deadlines:", ...next.flat().map((line) => line)];
	const result = (at < 0 ? lines.toSpliced(end, 0, ...written) : lines.toSpliced(at, last - at, ...written)).join(
		"\n",
	);
	return rawDates(frontmatterOf(result) ?? {}).length === next.length ? withTable(name, result) : undefined;
}

// Research PM이 만든 표의 앞뒤. 같은 표시를 써서 전에 만든 파일의 표도 이어서 고친다
const TABLE_START =
	"<!-- rpm:venue:start — 이 표는 앞머리(deadlines)에서 자동으로 만들어져요. 날짜는 앞머리를 고치세요 -->";
const TABLE_END = "<!-- rpm:venue:end -->";

/** 본문의 표를 앞머리에 맞춰 다시 쓴다. 표시가 없으면(연구원님이 지움) 그대로. */
function withTable(name: string, text: string): string {
	const start = text.indexOf("<!-- rpm:venue:start");
	const end = text.indexOf(TABLE_END, start);
	if (start < 0 || end < 0) return text;
	const venue = parseVenue(name, text);
	const summary = [
		venue.kind === "journal" ? "**저널**" : "**학회**",
		...(venue.url === undefined ? [] : [`[공식 사이트](${venue.url})`]),
		...(venue.checked === undefined ? [] : [`${venue.checked} 확인`]),
	];
	const cell = (value: string) => value.replaceAll("|", "\\|");
	const rows = venue.dates.map(
		({ name: title, date, end: until, note }) =>
			`| ${until === undefined ? date : `${date} ~ ${until}`} | ${cell(title)} | ${cell(note ?? "")} |`,
	);
	const table = rows.length === 0 ? [] : ["", "| 날짜 | 일정 | 비고 |", "| --- | --- | --- |", ...rows];
	return `${text.slice(0, start)}${[TABLE_START, summary.join(" · "), ...table].join("\n")}\n${text.slice(end)}`;
}
