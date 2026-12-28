// calendar.md 일정을 읽고, 기간 안의 날짜별 일정으로 편다. 형식은 Research PM과 같다 (docs/record.md 2장).
//   - 2026-09-29 14:00 중간발표 #발표          (한 번)
//   - 2026-10-01 ~ 2026-10-03 학회 #학회        (기간)
//   - 매주 화 14:00 랩미팅 #랩미팅 ~until 2026-12-31   (매주, 끝나는 날은 선택)
// "~until"의 정확한 원래 표기는 Research PM 코드에서 확인 전이다 (README "알아 둘 것").

/** 일정 하나. raw는 그 줄 그대로 (지울 때 그 줄을 가리킨다). */
export type CalendarEvent = {
	raw: string;
	/** 학회 날짜면 그 학회 (venues.ts). calendar.md의 줄이 아니라 여기서 지우지 못한다 */
	venue?: string;
} & (
	| { kind: "once"; start: string; end: string; time: string | undefined; title: string; tags: string[] }
	| {
			kind: "weekly";
			/** 0 = 일요일 … 6 = 토요일 */
			weekday: number;
			time: string | undefined;
			title: string;
			tags: string[];
			until: string | undefined;
	  }
);

/** 날짜 하나에 놓인 일정. */
export interface Occurrence {
	date: string;
	time: string | undefined;
	title: string;
	tags: string[];
	/** 기간 일정이면 끝나는 날 */
	end: string | undefined;
	weekly: boolean;
	/** calendar.md의 그 줄 */
	raw: string;
	venue?: string;
}

/** 읽은 일정과, 일정 줄처럼 보이지만 알아보지 못한 줄. */
export interface ParsedCalendar {
	events: CalendarEvent[];
	unparsed: string[];
}

/** calendar.md 글에서 일정을 뽑는다. "- "로 시작하지 않는 줄(제목·빈 줄)은 본문으로 보고 넘긴다. */
export function parseCalendar(text: string): ParsedCalendar {
	const parsed: ParsedCalendar = { events: [], unparsed: [] };
	for (const line of text.split(/\r?\n/)) {
		const body = /^[-*]\s+(.+)$/.exec(line.trim())?.[1];
		if (body === undefined) continue;
		const event = parseEvent(body);
		if (event === undefined) parsed.unparsed.push(line.trim());
		else parsed.events.push({ ...event, raw: line.trim() });
	}
	return parsed;
}

const DATE = String.raw`\d{4}-\d{2}-\d{2}`;
const TIME = String.raw`\d{1,2}:\d{2}`;
/** 요일 글자, 일요일부터 (weekdayOf의 번호 순). */
export const WEEKDAYS = "일월화수목금토";
const ONCE = new RegExp(String.raw`^(${DATE})(?:\s*~\s*(${DATE}))?(?:\s+(${TIME}))?\s+(.+)$`);
const WEEKLY = new RegExp(String.raw`^매주\s+([${WEEKDAYS}])(?:요일)?(?:\s+(${TIME}))?\s+(.+)$`);

function parseEvent(body: string) {
	const until = new RegExp(String.raw`\s*~until\s+(${DATE})`).exec(body);
	const rest = until === null ? body : body.replace(until[0], "");
	const once = ONCE.exec(rest);
	if (once !== null) {
		const { title, tags } = splitTags(once[4]);
		return { kind: "once" as const, start: once[1], end: once[2] ?? once[1], time: once[3], title, tags };
	}
	const weekly = WEEKLY.exec(rest);
	if (weekly === null) return undefined;
	const { title, tags } = splitTags(weekly[3]);
	return {
		kind: "weekly" as const,
		weekday: WEEKDAYS.indexOf(weekly[1]),
		time: weekly[2],
		title,
		tags,
		until: until?.[1],
	};
}

function splitTags(text: string): { title: string; tags: string[] } {
	const tags = [...text.matchAll(/(?:^|\s)#([^\s#]+)/gu)].map((tag) => tag[1]);
	return {
		title: text
			.replace(/(?:^|\s)#[^\s#]+/gu, " ")
			.replace(/\s+/g, " ")
			.trim(),
		tags,
	};
}

/** from~to(둘 다 포함, YYYY-MM-DD) 안의 일정을 날짜·시각 순으로. 기간 일정은 기간과 겹치면 첫 날 하나로 놓는다. */
export function occurrencesBetween(events: CalendarEvent[], from: string, to: string): Occurrence[] {
	const occurrences = events.flatMap((event) => occurrencesOf(event, from, to));
	return occurrences.sort((a, b) => `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`));
}

function occurrencesOf(event: CalendarEvent, from: string, to: string): Occurrence[] {
	const { time, title, tags, raw, venue } = event;
	if (event.kind === "once") {
		if (event.end < from || event.start > to) return [];
		const date = event.start < from ? from : event.start;
		const end = event.end === event.start ? undefined : event.end;
		return [{ date, time, title, tags, end, weekly: false, raw, venue }];
	}
	const last = event.until !== undefined && event.until < to ? event.until : to;
	return datesBetween(from, last)
		.filter((date) => weekdayOf(date) === event.weekday)
		.map((date) => ({ date, time, title, tags, end: undefined, weekly: true, raw }));
}

/** from~to 날짜 목록 (둘 다 포함). */
function datesBetween(from: string, to: string): string[] {
	const dates: string[] = [];
	for (let day = new Date(`${from}T00:00:00Z`); toDate(day) <= to; day.setUTCDate(day.getUTCDate() + 1))
		dates.push(toDate(day));
	return dates;
}

/** 요일 번호. 0 = 일요일. */
export function weekdayOf(date: string): number {
	return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Date를 YYYY-MM-DD로 (UTC 기준, 날짜만 다루므로 시간대 영향 없음). */
export function toDate(day: Date): string {
	return day.toISOString().slice(0, 10);
}

/** YYYY-MM-DD에 days일을 더한다. */
export function addDays(date: string, days: number): string {
	const day = new Date(`${date}T00:00:00Z`);
	day.setUTCDate(day.getUTCDate() + days);
	return toDate(day);
}
