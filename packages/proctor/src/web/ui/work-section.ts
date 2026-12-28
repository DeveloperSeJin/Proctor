/// <reference lib="dom" />
// 오늘 화면의 "작업 기록" 칸: [오늘 한 일 모으기]와 결과(프로젝트마다 세션·커밋 수, 쓴 파일),
// 어느 프로젝트에도 묶이지 않은 작업 폴더는 프로젝트를 골라 [묶기] (docs/plan.md 4장 13번).

import { createElement as h, type ReactNode, useState } from "react";
import { say, t } from "../../language.ts";
import type { CollectResult, ProjectCollect } from "../../work/collect.ts";
import { collectWork } from "./api.ts";
import { LinkFolder } from "./link-folder.ts";
import { renderInline } from "./markdown.ts";
import { routeHash } from "./route.ts";

const OUTCOME: Record<ProjectCollect["outcome"], string> = {
	written: "기록을 썼습니다",
	updated: "기록을 새로 썼습니다",
	same: "바뀐 것 없음",
	kept: "연구원님이 고친 기록이라 그대로 두었습니다",
	preserved: "원본 세션이 지워져 앞 기록을 그대로 두었습니다",
	nothing: "작업 없음",
};

/** 작업 기록 칸. projects는 묶을 때 고를 프로젝트 목록. */
export function WorkSection(props: { projects: { name: string; title: string }[] }): ReactNode {
	const [result, setResult] = useState<CollectResult | undefined>(undefined);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const run = () => {
		setBusy(true);
		collectWork()
			.then((collected) => {
				setResult(collected);
				setError(undefined);
			})
			.catch((reason: unknown) => setError(String(reason)))
			.finally(() => setBusy(false));
	};
	return h(
		"section",
		{ className: "section" },
		h("h2", null, t`작업 기록`),
		h(
			"p",
			{ className: "faint small" },
			t`Claude Code·Proctor 세션, 실험 실행, git 커밋을 프로젝트의 experiments/<날짜> 작업 기록.md에 모읍니다. 매일 23:50에도 모으고, 켤 때 지난 30일을 따라잡습니다.`,
		),
		h(
			"button",
			{ type: "button", className: "secondary", disabled: busy, onClick: run },
			busy ? t`모으는 중` : t`오늘 한 일 모으기`,
		),
		error === undefined ? null : h("p", { className: "notice error" }, t`모으지 못했습니다: ${error}`),
		result === undefined ? null : h(CollectView, { result, projects: props.projects, onLinked: run }),
	);
}

function CollectView(props: {
	result: CollectResult;
	projects: { name: string; title: string }[];
	onLinked: () => void;
}): ReactNode {
	return h(
		"div",
		{ className: "work-result" },
		...props.result.projects.map((project) =>
			h(
				"a",
				{
					key: project.project,
					className: "row link-row",
					href: routeHash(
						project.file === undefined
							? { kind: "project", name: project.project, tab: "overview" }
							: { kind: "document", path: project.file },
					),
				},
				h("span", { className: "title" }, ...renderInline(project.title)),
				h(
					"span",
					{ className: "faint small" },
					t`세션 ${project.sessions} · 실행 ${project.runs} · 커밋 ${project.commits}${project.pulls === 0 ? "" : ` · PR ${project.pulls}`}`,
				),
				h("span", { className: "grow" }),
				h(
					"span",
					{ className: project.outcome === "kept" ? "small" : "faint small" },
					say(OUTCOME[project.outcome]),
				),
			),
		),
		...props.result.unreachable.map((root) =>
			h("p", { key: root, className: "notice warning" }, t`읽지 못해 빠진 작업이 있을 수 있습니다: ${root}`),
		),
		...props.result.unmatched.map((folder) =>
			h(LinkFolder, {
				key: folder.cwd,
				folders: [folder.cwd],
				note: t`세션 ${folder.sessions} · 프로젝트 없음`,
				projects: props.projects,
				onLinked: props.onLinked,
			}),
		),
	);
}
