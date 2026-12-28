/// <reference lib="dom" />
// 검색 화면 (docs/design.md 8-2): 검색 상자 + 범위. [찾기]는 볼트 낱말 검색, [Proctor에게 묻기]는 같은 글을 대화로 보낸다.
// 검색어는 주소에 둔다 (뒤로 가면 결과가 그대로).

import { createElement as h, type ReactNode, useEffect, useState } from "react";
import { t } from "../../language.ts";
import type { SearchHit, SearchResult } from "../../search/search.ts";
import { fetchSearch } from "./api.ts";
import { renderInline } from "./markdown.ts";
import { routeHash } from "./route.ts";

interface SearchProps {
	query: string;
	project: string | undefined;
	projects: { name: string; title: string }[];
	/** 엔진이 꺼져 있으면 undefined */
	onAsk: ((text: string) => void) | undefined;
}

/** 검색 화면. */
export function SearchScreen(props: SearchProps): ReactNode {
	const { query, project, onAsk } = props;
	const [text, setText] = useState(query);
	const [scope, setScope] = useState(project);
	const [result, setResult] = useState<SearchResult | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	useEffect(() => {
		setText(query);
		setScope(project);
		setResult(undefined);
		setError(undefined);
		if (query === "") return;
		// 늦게 온 앞 검색의 결과가 새 결과를 덮지 않게
		let current = true;
		fetchSearch(query, project)
			.then((found) => {
				if (current) setResult(found);
			})
			.catch((reason: unknown) => {
				if (current) setError(String(reason));
			});
		return () => {
			current = false;
		};
	}, [query, project]);
	const search = (within: string | undefined) => {
		window.location.hash = routeHash({ kind: "search", query: text.trim(), project: within });
	};
	return h(
		"div",
		null,
		h("h1", null, t`검색`),
		h(
			"form",
			{
				className: "search-form",
				onSubmit: (event: { preventDefault: () => void }) => {
					event.preventDefault();
					search(scope);
				},
			},
			h("input", {
				type: "search",
				autoFocus: true,
				placeholder: t`볼트에서 찾을 낱말, 또는 물어볼 말`,
				"aria-label": t`검색어`,
				value: text,
				onChange: (event: { target: { value: string } }) => setText(event.target.value),
			}),
			h(
				"select",
				{
					"aria-label": t`찾을 범위`,
					value: scope ?? "",
					onChange: (event: { target: { value: string } }) => {
						const within = event.target.value === "" ? undefined : event.target.value;
						setScope(within);
						if (query !== "") search(within);
					},
				},
				h("option", { value: "" }, t`모든 프로젝트`),
				...props.projects.map((option) => h("option", { key: option.name, value: option.name }, option.title)),
			),
			h("button", { type: "submit", className: "primary" }, t`찾기`),
			h(
				"button",
				{
					type: "button",
					className: "secondary",
					disabled: onAsk === undefined || text.trim() === "",
					onClick: () => onAsk?.(text.trim()),
				},
				t`Proctor에게 묻기`,
			),
		),
		error === undefined ? null : h("p", { className: "notice error" }, t`찾지 못했습니다: ${error}`),
		query !== "" && result === undefined && error === undefined ? h("p", { className: "faint" }, t`찾는 중`) : null,
		result === undefined ? null : h(Results, { result }),
	);
}

function Results(props: { result: SearchResult }): ReactNode {
	const { hits, total, missing } = props.result;
	if (total === 0) return h("p", { className: "faint" }, t`볼트에 없는 말입니다.`);
	return h(
		"section",
		{ className: "section" },
		h("h2", null, t`찾은 글 ${total}개${total > hits.length ? t` 중 ${hits.length}개` : ""}`),
		missing.length === 0 ? null : h("p", { className: "notice" }, t`이 글들에 없는 낱말: ${missing.join(", ")}`),
		...hits.map((hit) => h(HitView, { key: hit.path, hit })),
	);
}

function HitView(props: { hit: SearchHit }): ReactNode {
	const { hit } = props;
	return h(
		"a",
		{ className: "hit", href: routeHash({ kind: "document", path: hit.path }) },
		h("div", { className: "title" }, ...renderInline(hit.title)),
		h("div", { className: "faint small mono" }, hit.path),
		...hit.lines.map((line) =>
			h(
				"div",
				{ key: line.line, className: "small" },
				...(isCutCode(line.text) ? [line.text] : renderInline(line.text)),
			),
		),
	);
}

/** 긴 줄을 잘라 ` 짝이 깨진 명령이면 $변수가 수식으로 보이지 않게 그대로 둔다. */
function isCutCode(text: string): boolean {
	return (text.match(/`/g)?.length ?? 0) % 2 === 1;
}
