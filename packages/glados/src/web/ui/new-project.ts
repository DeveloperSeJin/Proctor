/// <reference lib="dom" />
// 새 프로젝트 화면: 이름만 있으면 만들고, 작업 폴더와 GitHub 저장소는 나중에 _project.md에 적어도 된다.

import { createElement as h, type ReactNode, useState } from "react";
import { t } from "../../language.ts";
import { createProject } from "./api.ts";
import { routeHash } from "./route.ts";

type Change = { target: { value: string } };

/** 새 프로젝트 화면. 만들면 그 프로젝트로 간다. */
export function NewProjectScreen(props: { onCreated: () => void }): ReactNode {
	const [name, setName] = useState("");
	const [folders, setFolders] = useState("");
	const [github, setGithub] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const create = () => {
		setBusy(true);
		setError(undefined);
		const code = folders
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line !== "");
		createProject({ name: name.trim(), code, github: github.trim() })
			.then((created) => {
				props.onCreated();
				window.location.hash = routeHash({ kind: "project", name: created, tab: "overview" });
			})
			.catch((reason: unknown) => {
				setError(reason instanceof Error ? reason.message : String(reason));
				setBusy(false);
			});
	};
	return h(
		"div",
		null,
		h("h1", null, t`새 프로젝트`),
		h("p", { className: "summary" }, t`볼트의 10_Projects에 폴더와 _project.md를 만듭니다.`),
		h(
			"form",
			{
				className: "new-project",
				onSubmit: (event: { preventDefault: () => void }) => {
					event.preventDefault();
					if (!busy && name.trim() !== "") create();
				},
			},
			h(
				"label",
				null,
				t`이름`,
				h("input", { value: name, autoFocus: true, onChange: (event: Change) => setName(event.target.value) }),
			),
			h(
				"label",
				null,
				t`작업 폴더 (한 줄에 하나, 없어도 됨)`,
				h("textarea", {
					className: "mono",
					rows: 3,
					value: folders,
					placeholder: t`~/code/내폴더\nD:/code/내폴더\n서버별칭:~/code/내폴더`,
					onChange: (event: Change) => setFolders(event.target.value),
				}),
				h("span", { className: "faint small" }, t`이 폴더에서 한 AI 작업, 실험, 커밋이 이 프로젝트에 모입니다.`),
			),
			h(
				"label",
				null,
				t`GitHub 저장소 (없어도 됨)`,
				h("input", {
					className: "mono",
					value: github,
					placeholder: t`계정/저장소`,
					onChange: (event: Change) => setGithub(event.target.value),
				}),
			),
			error === undefined ? null : h("p", { className: "notice error" }, error),
			h("button", { type: "submit", className: "secondary", disabled: busy || name.trim() === "" }, t`만들기`),
		),
	);
}
