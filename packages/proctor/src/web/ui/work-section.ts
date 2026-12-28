/// <reference lib="dom" />
// 오늘 화면의 "작업 기록" 칸: [오늘 한 일 모으기]와 결과(프로젝트마다 세션·커밋 수, 쓴 파일),
// 어느 프로젝트에도 묶이지 않은 작업 폴더는 프로젝트를 골라 [묶기] (docs/plan.md 4장 13번).

import { createElement as h, type ReactNode, useState } from "react";
import { say, t } from "../../language.ts";
import type { CollectResult, ProjectCollect } from "../../work/collect.ts";
import { addCodeFolder, collectWork } from "./api.ts";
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
				folder: folder.cwd,
				sessions: folder.sessions,
				projects: props.projects,
				onLinked: props.onLinked,
			}),
		),
	);
}

/** 묶이지 않은 폴더 한 줄: 프로젝트를 골라 _project.md의 code:에 더한다. */
function LinkFolder(props: {
	folder: string;
	sessions: number;
	projects: { name: string; title: string }[];
	onLinked: () => void;
}): ReactNode {
	const [project, setProject] = useState(props.projects[0]?.name ?? "");
	const [message, setMessage] = useState<string | undefined>(undefined);
	const link = () =>
		addCodeFolder(project, props.folder)
			.then((result) => {
				if (result.kind === "changed")
					return setMessage(t`_project.md의 code:에 더하지 못했습니다. Obsidian에서 폴더를 적어 주세요.`);
				props.onLinked();
			})
			.catch((reason: unknown) => setMessage(String(reason)));
	return h(
		"div",
		{ className: "row link-folder" },
		h("span", { className: "mono small" }, props.folder),
		h("span", { className: "faint small" }, t`세션 ${props.sessions} · 프로젝트 없음`),
		h("span", { className: "grow" }),
		h(
			"select",
			{
				value: project,
				"aria-label": t`묶을 프로젝트`,
				onChange: (event: { target: { value: string } }) => setProject(event.target.value),
			},
			...props.projects.map((option) => h("option", { key: option.name, value: option.name }, option.title)),
		),
		h("button", { type: "button", className: "secondary", disabled: project === "", onClick: link }, t`묶기`),
		message === undefined ? null : h("p", { className: "notice warning" }, message),
	);
}
