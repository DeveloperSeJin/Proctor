/// <reference lib="dom" />
// 볼트의 글 하나를 읽는 화면: 모은 작업 기록과 검색에서 찾은 파일. 고치기는 Obsidian이나 연구노트 탭에서 한다.

import { createElement as h, type ReactNode, useEffect, useState } from "react";
import { t } from "../../language.ts";
import type { VaultDocument } from "../../search/vault-files.ts";
import { fetchDocument, imageUrl } from "./api.ts";
import { renderInline, renderMarkdown } from "./markdown.ts";
import { goBack } from "./route.ts";

/** 읽기 화면. refreshKey가 바뀌면 다시 읽는다. */
export function DocumentScreen(props: { path: string; refreshKey: number }): ReactNode {
	const [document, setDocument] = useState<VaultDocument | "missing" | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	useEffect(() => {
		let current = true;
		fetchDocument(props.path)
			.then((loaded) => {
				if (!current) return;
				setDocument(loaded ?? "missing");
				setError(undefined);
			})
			.catch((reason: unknown) => {
				if (current) setError(String(reason));
			});
		return () => {
			current = false;
		};
	}, [props.path, props.refreshKey]);

	if (error !== undefined) return h("p", { className: "notice error" }, t`글을 읽지 못했습니다: ${error}`);
	if (document === undefined) return h("p", { className: "faint" }, t`읽는 중`);
	if (document === "missing") return h("p", { className: "notice" }, t`볼트에 이 글이 없습니다: ${props.path}`);
	// 이미지는 그 글이 든 프로젝트의 attachments/에 있다
	const project = /^10_Projects\/([^/]+)\//.exec(document.path)?.[1];
	return h(
		"article",
		null,
		h("button", { type: "button", className: "link", onClick: () => goBack({ kind: "today" }) }, t`‹ 돌아가기`),
		h("h1", null, ...renderInline(document.title)),
		h("p", { className: "faint small mono" }, document.path),
		h(
			"div",
			{ className: "md" },
			...renderMarkdown(document.body, project === undefined ? undefined : (file) => imageUrl(project, file)),
		),
	);
}
