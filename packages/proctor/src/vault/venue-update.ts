// 공식 페이지에서 읽은 날짜를 학회 파일에 맞추는 규칙 (순수 함수). Proctor가 적은 날짜만 바꾸고, 연구원님이 적거나 고친 날짜는
// 그대로 두고 다르다고만 알린다. 연구원님이 지운 날짜는 저절로 되살리지 않는다.
import { type DateKind, kindOfName, type PageDate } from "./venue-page.ts";
import { missingDates, presetFor } from "./venue-presets.ts";
import { addCheckedDates, parseVenue, removeVenueDate, type VenueDate } from "./venues.ts";

type Span = Pick<VenueDate, "date" | "end">;

/** 종류마다 Proctor가 마지막으로 파일에서 본 공식 날짜. 이 값 그대로면 연구원님이 고치지 않은 것이다. */
export type OfficialDates = Partial<Record<DateKind, Span>>;

/** 날짜 하나가 새로 들어갔거나(from 없음) 바뀌었다. */
export interface DateChange {
	name: string;
	from: Span | undefined;
	to: Span;
}

export interface VenueUpdate {
	/** 고친 글. 바꿀 것이 없으면 undefined */
	text: string | undefined;
	changes: DateChange[];
	/** 연구원님이 적은 날짜와 공식 날짜가 다른 것. from = 파일의 날짜 */
	differs: DateChange[];
	official: OfficialDates;
}

/**
 * 읽은 날짜로 파일의 글을 고친다. asked = 연구원님이 [공식 사이트에서 확인]을 눌렀다: 지웠던 날짜와,
 * 페이지에서 못 읽었지만 목록(venue-presets.ts)에 있는 날짜도 넣는다.
 */
export function updateVenue(
	name: string,
	text: string,
	page: PageDate[],
	known: OfficialDates,
	options: { today: string; asked: boolean },
): VenueUpdate {
	const { today, asked } = options;
	const official: OfficialDates = { ...known };
	const changes: DateChange[] = [];
	const differs: DateChange[] = [];
	let current = text;
	const add = (date: VenueDate, old: VenueDate | undefined) => {
		const base = old === undefined ? current : removeVenueDate(name, current, old);
		const next = base === undefined ? undefined : addCheckedDates(name, base, [date], today);
		if (next === undefined) return false;
		current = next;
		changes.push({ name: date.name, from: old, to: date });
		return true;
	};
	for (const { kind, ...date } of page) {
		if (lastDay(date) < today) continue;
		const { dates } = parseVenue(name, current);
		const old = dates.find((candidate) => kindOfName(candidate.name) === kind);
		if (old === undefined) {
			// 다른 이름으로 적은 같은 날이 있거나, 전에 있었는데 연구원님이 지웠다
			if (dates.some((candidate) => isSame(candidate, date)) || (known[kind] !== undefined && !asked)) continue;
			if (add(date, undefined)) official[kind] = span(date);
		} else if (isSame(old, date) || (kind === "conference" && overlaps(old, date))) official[kind] = span(old);
		else if (isOurs(name, old, known[kind])) {
			// 바뀌어도 이름과 비고는 파일의 것을 지킨다
			if (add({ ...old, date: date.date, end: date.end }, old)) official[kind] = span(date);
		} else differs.push({ name: old.name, from: old, to: date });
	}
	if (asked) {
		const venue = parseVenue(name, current);
		for (const date of missingDates(venue, today)) {
			const kind = kindOfName(date.name);
			if (kind !== undefined && venue.dates.some((candidate) => kindOfName(candidate.name) === kind)) continue;
			if (add(date, undefined) && kind !== undefined) official[kind] = span(date);
		}
	}
	return { text: current === text ? undefined : current, changes, differs, official };
}

/** Proctor가 적은 그대로인가: 지난번에 본 공식 날짜거나 목록에서 넣은 날짜. */
function isOurs(venue: string, date: VenueDate, known: Span | undefined): boolean {
	return (
		(known !== undefined && isSame(date, known)) ||
		(presetFor(venue)?.dates.some((preset) => preset.name === date.name && isSame(preset, date)) ?? false)
	);
}

function span({ date, end }: Span): Span {
	return { date, end };
}

function lastDay({ date, end }: Span): string {
	return end ?? date;
}

function isSame(a: Span, b: Span): boolean {
	return a.date === b.date && a.end === b.end;
}

// 학회 기간은 페이지마다 "본 학회만"과 "워크숍까지"로 다르게 적는다. 겹치면 같은 기간으로 본다
function overlaps(a: Span, b: Span): boolean {
	return a.date <= lastDay(b) && b.date <= lastDay(a);
}
