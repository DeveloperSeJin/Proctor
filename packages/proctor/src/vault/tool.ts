// 모델이 쓰는 볼트 도구: 오늘 날짜, 모든 프로젝트의 열린 할 일(마감 지남은 코드가 계산), 앞으로 2주 일정을 글로 준다.
// 12-01 웹 시험: 모델이 tasks.md를 직접 읽고 날짜를 비교하다 "마감 지난 할 일 없음"이라고 틀렸다. 날짜 계산은 코드가 한다.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { vaultRootFromEnv } from "./paths.ts";
import { buildToday, localDate, type TodayData } from "./today.ts";

/** research_today 도구를 등록한다. 볼트 위치는 PROCTOR_VAULT. */
export function registerVaultTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "research_today",
		label: "Research today",
		description:
			"Read the Researcher's research vault: today's date, open tasks of every project (due dates, overdue marked), and events for the next 14 days. Use it for questions about tasks, deadlines or schedule.",
		parameters: Type.Object({}),
		async execute() {
			const vaultRoot = vaultRootFromEnv(process.env);
			const text =
				vaultRoot === undefined
					? "The vault location is unknown: PROCTOR_VAULT is not set."
					: describeToday(await buildToday(vaultRoot, localDate(new Date())));
			return { content: [{ type: "text", text }], details: {} };
		},
	});
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** 오늘 요약을 모델이 읽을 짧은 영어 글로. 할 일·일정 제목은 연구원님 글 그대로. */
export function describeToday(today: TodayData): string {
	const weekday = WEEKDAYS[new Date(`${today.date}T00:00:00Z`).getUTCDay()];
	const tasks = today.tasks.map((task) =>
		[
			task.overdue ? `OVERDUE (due ${task.due})` : task.due === undefined ? "no due date" : `due ${task.due}`,
			task.title,
			`project: ${task.projectTitle}`,
			`status: ${task.status}`,
			...(task.priority === undefined ? [] : [`priority: ${task.priority}`]),
		].join(" | "),
	);
	const events = today.events.map((event) =>
		[
			`${event.date}${event.time === undefined ? "" : ` ${event.time}`}${event.end === undefined ? "" : ` to ${event.end}`}`,
			event.title,
			`project: ${event.project ?? "vault"}`,
		].join(" | "),
	);
	return [
		`Today: ${today.date} (${weekday})`,
		`Open tasks (${tasks.length}):`,
		...(tasks.length === 0 ? ["- none"] : tasks.map((line) => `- ${line}`)),
		`Events, next 14 days (${events.length}):`,
		...(events.length === 0 ? ["- none"] : events.map((line) => `- ${line}`)),
		...(today.warnings.length === 0
			? []
			: ["Vault lines Proctor could not read:", ...today.warnings.map((line) => `- ${line}`)]),
	].join("\n");
}
