// 할 일을 화면에 보일 때 같이 쓰는 것: 상태 아이콘(docs/design.md 7장)과 마감 순 정렬.
import type { ProjectTask } from "../../vault/project-view.ts";

/** 할 일 상태 아이콘. */
export const STATUS_ICON: Record<ProjectTask["status"], string> = {
	todo: "○",
	doing: "◐",
	review: "◌",
	done: "✓",
	cancelled: "✕",
	other: "·",
};

/** 마감이 있는 것을 먼저 마감 순으로, 같으면 파일 순서. */
export function byDue(a: ProjectTask, b: ProjectTask): number {
	return (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99") || a.line - b.line;
}
