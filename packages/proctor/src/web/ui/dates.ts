// 화면에서 쓰는 날짜 도구 (브라우저 시간대 기준 YYYY-MM-DD). 서버 쪽은 vault/today.ts의 localDate.
import { language, say } from "../../language.ts";
import { WEEKDAYS, weekdayOf } from "../../vault/calendar.ts";

/** 브라우저 시간대의 오늘. */
export function todayLocal(): string {
	return dayOf(new Date());
}

/** 그 시각의 날짜 (브라우저 시간대). */
export function dayOf(time: Date): string {
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`;
}

/** "12월 1일 화요일", 영어면 "Tuesday, December 1". */
export function dateTitle(date: string): string {
	if (language() === "en") return english(date, { weekday: "long", month: "long", day: "numeric" });
	const [, month, day] = date.split("-").map(Number);
	return `${month}월 ${day}일 ${weekdayName(date)}요일`;
}

/** YYYY-MM을 "2026년 12월", 영어면 "December 2026". */
export function monthTitle(month: string): string {
	if (language() === "en") return english(`${month}-01`, { month: "long", year: "numeric" });
	return `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`;
}

function english(date: string, parts: Intl.DateTimeFormatOptions): string {
	return new Intl.DateTimeFormat("en-US", { ...parts, timeZone: "UTC" }).format(Date.parse(date));
}

/** 달 이름만: "12월", 영어면 "Dec". */
export function monthName(date: string): string {
	const locale = language() === "en" ? "en-US" : "ko-KR";
	return new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(Date.parse(date));
}

/** from부터 to까지 며칠. */
export function daysUntil(from: string, to: string): number {
	return Math.round((Date.parse(to) - Date.parse(from)) / (24 * 60 * 60 * 1000));
}

/** "화", 영어면 "Tue". */
export function weekdayName(date: string): string {
	return say(WEEKDAYS[weekdayOf(date)]);
}

/** 일요일부터의 요일 이름. */
export function weekdayNames(): string[] {
	return [...WEEKDAYS].map((day) => say(day));
}

/** 그 달(YYYY-MM)의 달력 칸: 일요일부터, 앞뒤 빈칸은 undefined. */
export function monthCells(month: string): (string | undefined)[] {
	const [year, monthNumber] = month.split("-").map(Number);
	const first = new Date(Date.UTC(year, monthNumber - 1, 1));
	const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
	const cells: (string | undefined)[] = Array.from({ length: first.getUTCDay() }, () => undefined);
	for (let day = 1; day <= days; day++) cells.push(`${month}-${String(day).padStart(2, "0")}`);
	while (cells.length % 7 !== 0) cells.push(undefined);
	return cells;
}

/** YYYY-MM에 달 수를 더한다. */
export function addMonths(month: string, count: number): string {
	const [year, monthNumber] = month.split("-").map(Number);
	const date = new Date(Date.UTC(year, monthNumber - 1 + count, 1));
	return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
