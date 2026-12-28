/// <reference lib="dom" />
// 프로젝트 개요의 "GitHub" 칸: 저장소마다 열린 PR과 최근 커밋, [지금 읽기]. 볼트의 github:에 저장소가 없으면 보이지 않는다.

import { createElement as h, type ReactNode, useEffect, useState } from "react";
import { t } from "../../language.ts";
import type { GitHubView, RepoView } from "../github-routes.ts";
import { fetchGitHub } from "./api.ts";
import { renderInline } from "./markdown.ts";

/** GitHub 칸. */
export function GitHubSection(props: { project: string }): ReactNode {
	const [view, setView] = useState<GitHubView | undefined>(undefined);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const load = (refresh: boolean) => {
		setBusy(refresh);
		fetchGitHub(props.project, refresh)
			.then((next) => {
				setView(next);
				setError(undefined);
			})
			.catch((reason: unknown) => setError(String(reason)))
			.finally(() => setBusy(false));
	};
	useEffect(() => load(false), [props.project]);
	if (error === undefined && (view === undefined || view.repos.length === 0)) return null;
	return h(
		"section",
		{ className: "section" },
		h("h2", null, "GitHub"),
		...(view?.repos ?? []).map((repo) => h(RepoLines, { key: repo.repo, repo })),
		view?.on === false
			? h(
					"p",
					{ className: "faint small" },
					t`꺼져 있어 새로 읽지 않습니다. 켜려면 환경 변수 PROCTOR_GITHUB_TOKEN에 읽기 전용 토큰을 넣고 Proctor를 다시 켭니다.`,
				)
			: h(
					"button",
					{ type: "button", className: "secondary", disabled: busy, onClick: () => load(true) },
					busy ? t`읽는 중` : t`지금 읽기`,
				),
		...(view?.problems ?? []).map((problem) => h("p", { key: problem, className: "notice warning" }, problem)),
		error === undefined ? null : h("p", { className: "notice error" }, t`GitHub 칸을 읽지 못했습니다: ${error}`),
	);
}

function RepoLines(props: { repo: RepoView }): ReactNode {
	const { repo, fetchedAt, open, commits } = props.repo;
	const url = `https://github.com/${repo}`;
	const summary =
		fetchedAt === undefined ? t`아직 읽지 않음` : t`열린 PR ${open.length}개 · ${when(fetchedAt)}에 읽음`;
	return h(
		"div",
		null,
		h(Line, { url, title: repo, detail: summary }),
		...open.map((pull) =>
			h(Line, {
				key: pull.number,
				url: `${url}/pull/${pull.number}`,
				title: `PR ${pull.number} ${pull.title}`,
				detail: `${pull.draft ? t`초안 · ` : ""}${pull.head} → ${pull.base}`,
			}),
		),
		...commits.map((commit) =>
			h(Line, {
				key: commit.sha,
				url: `${url}/commit/${commit.sha}`,
				title: commit.subject,
				detail: `${commit.branch} · ${when(commit.time)}`,
			}),
		),
	);
}

function Line(props: { url: string; title: string; detail: string }): ReactNode {
	return h(
		"a",
		{ className: "row link-row", href: props.url, target: "_blank", rel: "noreferrer" },
		h("span", { className: "title" }, ...renderInline(props.title)),
		h("span", { className: "grow" }),
		h("span", { className: "faint small" }, props.detail),
	);
}

function when(iso: string): string {
	return new Date(iso).toLocaleString("ko-KR", {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}
