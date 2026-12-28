/// <reference lib="dom" />
// 작업 폴더를 프로젝트에 묶는 한 줄: 폴더와 프로젝트를 골라 _project.md 앞머리의 code:에 더한다. 돌고 있는 실험과 작업 기록 칸이 같이 쓴다.

import { createElement as h, type ReactNode, useState } from "react";
import { t } from "../../language.ts";
import { addCodeFolder } from "./api.ts";

type Change = { target: { value: string } };

/** folders의 첫째가 처음에 골라져 있다. 하나뿐이면 글로만 보인다. */
export function LinkFolder(props: {
	folders: string[];
	/** 폴더 옆에 적을 말 */
	note?: string;
	projects: { name: string; title: string }[];
	onLinked: () => void;
}): ReactNode {
	const { folders, projects } = props;
	const [folder, setFolder] = useState(folders[0] ?? "");
	const [project, setProject] = useState(projects[0]?.name ?? "");
	const [message, setMessage] = useState<string | undefined>(undefined);
	const link = () =>
		addCodeFolder(project, folder)
			.then((result) => {
				if (result.kind === "changed")
					return setMessage(t`_project.md의 code:에 더하지 못했습니다. Obsidian에서 폴더를 적어 주세요.`);
				props.onLinked();
			})
			.catch((reason: unknown) => setMessage(String(reason)));
	return h(
		"div",
		{ className: "row link-folder" },
		folders.length > 1
			? h(
					"select",
					{
						className: "mono small",
						value: folder,
						"aria-label": t`묶을 폴더`,
						onChange: (event: Change) => setFolder(event.target.value),
					},
					...folders.map((option) => h("option", { key: option, value: option }, option)),
				)
			: h("span", { className: "mono small" }, folder),
		props.note === undefined ? null : h("span", { className: "faint small" }, props.note),
		h("span", { className: "grow" }),
		h(
			"select",
			{
				value: project,
				"aria-label": t`묶을 프로젝트`,
				onChange: (event: Change) => setProject(event.target.value),
			},
			...projects.map((option) => h("option", { key: option.name, value: option.name }, option.title)),
		),
		h("button", { type: "button", className: "secondary", disabled: project === "", onClick: link }, t`묶기`),
		message === undefined ? null : h("p", { className: "notice warning" }, message),
	);
}
