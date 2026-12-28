/// <reference lib="dom" />
// "돌고 있는 것" 칸: 감시 기록에서 끝나지 않은 실험들. 오늘 화면(모든 프로젝트)과 프로젝트의 에이전트 탭(그 프로젝트 것만)이 같이 쓴다.

import { createElement as h, type ReactNode, useState } from "react";
import { t } from "../../language.ts";
import type { RunningRun } from "../../work/running.ts";
import { LinkFolder } from "./link-folder.ts";
import { STATUS_ICON } from "./task-display.ts";
import { Unfold } from "./unfold.ts";

/** 오늘 화면의 숫자를 누르면 내려갈 칸 */
export const RUNNING_ID = "today-running";

interface RunningProps {
	/** 실험에 적을 프로젝트 이름과, 묶을 때 고를 목록. 없으면(프로젝트 화면) 프로젝트 대신 폴더를 적는다 */
	projects?: { name: string; title: string }[];
	onLinked: () => void;
}

/** 돌고 있는 실험들. 없으면 칸도 없다. */
export function RunningSection(props: RunningProps & { running: RunningRun[] }): ReactNode {
	const { running, ...rest } = props;
	if (running.length === 0) return null;
	return h(
		"section",
		{ className: "section", id: RUNNING_ID, tabIndex: -1 },
		h("h2", null, t`돌고 있는 것`),
		...running.map((run) => h(RunningRow, { key: run.run, run, ...rest })),
	);
}

/** 실험 한 줄. 프로젝트가 없으면 [프로젝트 지정]으로 그 폴더를 프로젝트에 묶는다. */
function RunningRow(props: RunningProps & { run: RunningRun }): ReactNode {
	const { run, projects } = props;
	const [open, setOpen] = useState(false);
	const loose = run.folders.length > 0 && projects !== undefined && projects.length > 0;
	const where =
		projects === undefined
			? [run.folder]
			: [run.server, projects.find((project) => project.name === run.project)?.title ?? t`프로젝트 없음`];
	return h(
		Unfold,
		{ className: "running-run", state: open && loose },
		h(
			"div",
			{ className: "row" },
			h("span", { className: "status doing" }, STATUS_ICON.doing),
			h("span", { className: "title mono small" }, run.command),
			h("span", { className: "grow" }),
			h(
				"span",
				{ className: "faint small" },
				[...where, elapsed(run.start)].filter((part) => part !== undefined).join(" · "),
			),
			loose
				? h(
						"button",
						{ type: "button", className: "link small", "aria-expanded": open, onClick: () => setOpen(!open) },
						open ? t`닫기` : t`프로젝트 지정`,
					)
				: null,
		),
		open && loose ? h(LinkFolder, { folders: run.folders, projects, onLinked: props.onLinked }) : null,
	);
}

function elapsed(start: string): string {
	const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(start)) / 60_000));
	return minutes < 60 ? t`${minutes}분째` : t`${Math.floor(minutes / 60)}시간 ${minutes % 60}분째`;
}
