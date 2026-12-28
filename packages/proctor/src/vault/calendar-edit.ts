// calendar.md 글을 고치는 순수 함수: 일정 한 줄 붙이기와 지우기. 다른 줄은 한 글자도 건드리지 않는다.
import { type CalendarEvent, parseCalendar, toDate, WEEKDAYS, weekdayOf } from "./calendar.ts";

/** 새 일정. weekly면 date의 요일마다이고, end는 그 반복이 끝나는 날이다. */
export interface NewEvent {
	title: string;
	date: string;
	end: string | undefined;
	time: string | undefined;
	weekly: boolean;
}

/** 새 일정을 calendar.md의 한 줄로. 다시 읽었을 때 그 일정이 되지 않으면(제목 없음, 없는 날짜 등) undefined. */
export function eventLine(event: NewEvent): string | undefined {
	const { date, end, time, weekly } = event;
	if (!isDate(date) || (end !== undefined && (!isDate(end) || end < date))) return undefined;
	if (time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return undefined;
	const parts = [
		weekly ? `매주 ${WEEKDAYS[weekdayOf(date)]}` : date,
		...(weekly || end === undefined || end === date ? [] : [`~ ${end}`]),
		...(time === undefined ? [] : [time]),
		event.title.replace(/\s+/g, " ").trim(),
		...(weekly && end !== undefined ? [`~until ${end}`] : []),
	];
	const line = `- ${parts.join(" ")}`;
	const [read]: (CalendarEvent | undefined)[] = parseCalendar(line).events;
	return read === undefined || read.title === "" ? undefined : line;
}

/** 글 끝에 일정 한 줄을 붙인다. */
export function appendEvent(text: string, line: string): string {
	return `${text === "" || text.endsWith("\n") ? text : `${text}\n`}${line}\n`;
}

/** 화면이 본 그 일정 줄(raw)을 지운다. 그사이 고쳐져 없으면 undefined. */
export function removeEvent(text: string, raw: string): string | undefined {
	const lines = text.split("\n");
	const at = lines.findIndex((line) => line.trim() === raw);
	if (at < 0 || parseCalendar(raw).events.length === 0) return undefined;
	return lines.toSpliced(at, 1).join("\n");
}

/** 달력에 있는 날짜(YYYY-MM-DD)인가. */
export function isDate(text: string): boolean {
	const day = new Date(`${text}T00:00:00Z`);
	return !Number.isNaN(day.getTime()) && toDate(day) === text;
}
