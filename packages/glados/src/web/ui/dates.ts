// 화면에서 쓰는 날짜 도구 (브라우저 시간대 기준 YYYY-MM-DD). 서버 쪽은 vault/today.ts의 localDate.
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

/** "12월 1일 화요일". */
export function dateTitle(date: string): string {
	const [, month, day] = date.split("-").map(Number);
	return `${month}월 ${day}일 ${weekdayName(date)}요일`;
}

/** from부터 to까지 며칠. */
export function daysUntil(from: string, to: string): number {
	return Math.round((Date.parse(to) - Date.parse(from)) / (24 * 60 * 60 * 1000));
}

/** "화". */
export function weekdayName(date: string): string {
	return WEEKDAYS[weekdayOf(date)];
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
