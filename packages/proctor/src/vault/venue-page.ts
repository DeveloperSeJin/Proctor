// 학회 공식 페이지(HTML)에서 본 논문의 날짜를 뽑는 순수 함수. 모델을 쓰지 않는다: 페이지에 연도까지 적힌 날짜만 나온다
// (docs/lessons.md: 지어낸 날짜 방지). 무슨 날인지 분명하지 않으면 버린다 — 틀린 날짜보다 빈 칸이 낫다.
import type { VenueDate } from "./venues.ts";

/** 읽을 수 있는 날짜의 종류. 이름은 볼트에 적는 이름이다. */
export type DateKind = "abstract" | "paper" | "response" | "commitment" | "notification" | "camera" | "conference";

/** 페이지에서 찾은 날짜 하나. */
export interface PageDate extends VenueDate {
	kind: DateKind;
}

const NAMES: Record<DateKind, string> = {
	abstract: "초록 마감",
	paper: "논문 마감",
	response: "저자 답변",
	commitment: "Commitment 마감",
	notification: "결과 발표",
	camera: "Camera-ready 마감",
	conference: "학회 기간",
};

/** 볼트에 적힌 이름이 어느 종류인가 ("논문 마감 (ARR)" → paper). 연구원님이 지은 다른 이름이면 undefined. */
export function kindOfName(name: string): DateKind | undefined {
	const bare = name.replace(/\s*\(ARR\)$/, "");
	return (Object.keys(NAMES) as DateKind[]).find((kind) => NAMES[kind] === bare);
}

/** 페이지의 날짜들, 종류마다 하나. 한 종류에 다른 날짜가 여럿이면 어느 것인지 모르므로 뺀다. */
export function readVenuePage(html: string): PageDate[] {
	const found = datesIn(linesOf(html));
	return (Object.keys(NAMES) as DateKind[]).flatMap((kind) => {
		const dates = found.filter((date) => date.kind === kind);
		if (dates.length === 0) return [];
		// 학회 기간은 "본 학회"와 "워크숍까지"가 함께 적히곤 한다: 나머지를 다 품는 가장 긴 것
		const pick =
			kind === "conference"
				? dates.find((date) => dates.every((other) => contains(date, other)))
				: dates.every((other) => contains(dates[0], other) && contains(other, dates[0]))
					? dates[0]
					: undefined;
		return pick === undefined ? [] : [pick];
	});
}

function contains(outer: PageDate, inner: PageDate): boolean {
	return outer.date <= inner.date && (outer.end ?? outer.date) >= (inner.end ?? inner.date);
}

interface Line {
	text: string;
	heading: boolean;
}

/** HTML을 화면에 보이는 줄들로. 표의 한 줄은 한 줄로 두고, 줄 그은 글(미뤄진 옛 날짜)은 뺀다. */
function linesOf(html: string): Line[] {
	return (
		html
			.replace(/<!--[\s\S]*?-->/g, "")
			.replace(/<(script|style|noscript|svg|del|s|strike)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
			.replace(/<(\w+)[^>]*line-through[^>]*>[\s\S]*?<\/\1>/gi, " ")
			// 표에서 칸을 합친 한 칸짜리 줄은 그 아래의 제목이다
			.replace(/<tr\b[^>]*>\s*<t[dh]\b[^>]*colspan[^>]*>([^<]*)<\/t[dh]>\s*<\/tr>/gi, "<h4>$1</h4>")
			.replace(/<\/(?:td|th|dt)>/gi, " : ")
			.replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, (_all, inner: string) => {
				return `\n#${inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")}\n`;
			})
			.replace(/<\/?(?:td|th|dt|dd|a|b|strong|i|em|u|sup|sub|span|small|font|time|code|mark|abbr)\b[^>]*>/gi, " ")
			.replace(/<[^>]+>/g, "\n")
			.replace(/&(?:nbsp|#160|#xa0);/gi, " ")
			.replace(/&(?:ndash|mdash|#821[12]|#x201[34]);/gi, "-")
			.replace(/&(?:rsquo|apos|#39|#x27|#8217);/gi, "'")
			.replace(/&amp;/gi, "&")
			.split("\n")
			.map((line) => line.replace(/[–—−]/g, "-").replace(/’/g, "'").replace(/\s+/g, " ").trim())
			.filter((line) => line !== "" && line !== "#")
			.map((line) =>
				line.startsWith("#") ? { text: line.slice(1).trim(), heading: true } : { text: line, heading: false },
			)
	);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?";
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(?:,?\\s*(20\\d\\d)|,?\\s*'(\\d\\d))(?!\\d)";
const TO = "\\s*(?:-|to|through|until)\\s*";
// 달이 먼저 (August 17-22, 2027 / Jan 14 '27), 날이 먼저 (1 to 4 September 2027), 숫자 (2027-01-04)
const DATE = new RegExp(
	[
		`\\b${MONTH}\\s+${DAY}(?:${TO}(?:${MONTH}\\s+)?${DAY})?${YEAR}`,
		`\\b${DAY}(?:\\s+${MONTH})?(?:${TO}${DAY})?\\s+${MONTH}${YEAR}`,
		"\\b(20\\d\\d)[-/](\\d\\d)[-/](\\d\\d)\\b",
	].join("|"),
	"gi",
);

interface Found {
	at: number;
	length: number;
	date: string;
	end: string | undefined;
}

function datesOf(text: string): Found[] {
	return [...text.matchAll(DATE)].flatMap((match) => {
		const [all, m1, d1, m2, d2, y1, y1s, d3, m3, d4, m4, y2, y2s, y, m, d] = match;
		let start: string;
		let end: string | undefined;
		if (m1 !== undefined) {
			const year = y1 ?? `20${y1s}`;
			start = iso(year, m1, d1);
			end = d2 === undefined ? undefined : iso(year, m2 ?? m1, d2);
		} else if (d3 !== undefined) {
			const year = y2 ?? `20${y2s}`;
			start = iso(year, m3 ?? m4, d3);
			end = d4 === undefined ? undefined : iso(year, m4, d4);
		} else start = `${y}-${m}-${d}`;
		if (!isRealDate(start) || (end !== undefined && (!isRealDate(end) || end < start))) return [];
		return [{ at: match.index, length: all.length, date: start, end: end === start ? undefined : end }];
	});
}

function iso(year: string, month: string, day: string): string {
	const number = MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1;
	return `${year}-${String(number).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function isRealDate(date: string): boolean {
	const time = Date.parse(`${date}T00:00:00Z`);
	return !Number.isNaN(time) && new Date(time).toISOString().startsWith(date);
}

function datesIn(lines: Line[]): PageDate[] {
	const all = lines.map((line) => datesOf(line.text));
	const wholePage = lines.some(({ text }) => AOE.test(text) && /\ball\b/i.test(text));
	const result: PageDate[] = [];
	let section = "";
	lines.forEach((line, index) => {
		all[index].forEach((found, order) => {
			const previous = all[index][order - 1];
			const next = all[index][order + 1];
			const before = line.text.slice(previous === undefined ? 0 : previous.at + previous.length, found.at);
			const after = line.text.slice(found.at + found.length, next?.at);
			let label = [lastSentence(before), firstSentence(after)];
			let aoe = AOE.test(after);
			let where = section;
			if (label.every((text) => bare(text) === "")) {
				// 날짜만 있는 줄: 이름은 바로 윗줄. 윗줄도 날짜면 아랫줄
				const above = index > 0 && all[index - 1].length === 0 ? lines[index - 1] : undefined;
				const below = all[index + 1]?.length === 0 ? lines[index + 1] : undefined;
				label = [above?.text ?? below?.text ?? ""];
				aoe ||= AOE.test(below?.text ?? "") && bare(below?.text ?? "") === "";
				if (above?.heading) where = "";
			}
			const kind = label.map((text) => kindOfLabel(text, line.text, found)).find((found) => found !== undefined);
			if (kind === undefined || (kind !== "conference" && OTHER_TRACK.test(where))) return;
			const isDeadline = kind === "abstract" || kind === "paper" || kind === "commitment" || kind === "camera";
			result.push({
				kind,
				name: kind === "paper" && label.some((text) => /\bARR\b/.test(text)) ? `${NAMES.paper} (ARR)` : NAMES[kind],
				date: found.date,
				end: found.end,
				note: isDeadline && (aoe || wholePage) ? "AoE" : undefined,
			});
		});
		if (line.heading && all[index].length === 0) section = line.text;
	});
	return result;
}

const AOE = /anywhere on earth|\bAoE\b/i;

function lastSentence(text: string): string {
	return text.split(/[.;!?]\s+(?=[A-Z])/).at(-1) ?? "";
}

function firstSentence(text: string): string {
	return text.split(/[.;!?](?:\s|$)/)[0];
}

/** 요일·시각·시간대를 뺀 나머지. 빈 글이면 이름이 없는 날짜다. */
function bare(text: string): string {
	return text
		.replace(/anywhere on earth/gi, "")
		.replace(
			/\b(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|AoE|UTC|GMT|P[SD]T|[AP]M|by|on|from)\b/gi,
			"",
		)
		.replace(/[^\p{L}]/gu, "");
}

// 본 논문이 아닌 모집과 심사하는 사람들의 날짜
const OTHER_TRACK =
	/workshop|tutorial|poster|\bdemo|doctoral|consortium|industry|student|proposal|review|volunteer|registration|visa|subsid|grant|panel|course|journal|challenge|sponsor|award|\bart\b|position paper|supplement|materials|video|special track|satellite|chairs?\b/i;

function kindOfLabel(label: string, line: string, { date, end }: Found): DateKind | undefined {
	const days = (Date.parse(end ?? date) - Date.parse(date)) / (24 * 60 * 60 * 1000);
	// 모이는 날이 여럿이고 2주를 넘지 않는 기간만 학회 기간이다
	if (days >= 1 && days <= 14 && /\bconference\b|\b(?:held|take place|taking place)\b/i.test(label))
		return OTHER_TRACK.test(label) ? undefined : "conference";
	if (OTHER_TRACK.test(label)) return undefined;
	if (/author (?:response|feedback)|rebuttal/i.test(label)) return "response";
	if (/\bcommit(?:ment|ting)?\b/i.test(label)) return "commitment";
	if (/camera.?ready/i.test(label)) return "camera";
	if (
		/\bnotif|\bacceptance\b|\bfinal decisions?\b/i.test(label) &&
		!/reject|first.stage/i.test(label.replace(/acceptance.*reject\w*/i, ""))
	)
		return "notification";
	if (
		!/\bdue\b|deadline|submission/i.test(`${label} ${line}`) ||
		/\bopens?\b|\bre-?submission|\bfinal\b|\baccepted\b|\bupload/i.test(label)
	)
		return undefined;
	if (/abstract/i.test(label)) return "abstract";
	// 그냥 "… submission deadline"은 다른 제출(TAPS 등)일 수 있어, 앞말이 본 논문을 뜻할 때만
	if (/\bpapers?\b|^\W*(?:(?:main|full|ARR)\s+)*submissions? (?:deadline|due)/i.test(label)) return "paper";
	return undefined;
}
