/// <reference lib="dom" />
// 에이전트 옆의 +: 서버 » 프로그램 » 세션(또는 새 세션 » 폴더)을 옆으로 차례로 열어 고르고, 고른 세션에 말을 보낸다.

import { createElement as h, type ReactNode, useEffect, useRef, useState } from "react";
import { say, t } from "../../language.ts";
import type { AgentChoices, AgentPlace, AgentStatus, NewSession } from "../../work/agents.ts";
import { SendForm, SessionId } from "./agent-turn.ts";
import { ago, noAnswer, placeParts, STATE_LABEL } from "./agents-section.ts";
import { fetchAgentChoices, fetchAgentPlaces } from "./api.ts";
import { renderFirstLine, renderInline } from "./markdown.ts";
import { Unfold } from "./unfold.ts";

/** 고른 것: 있는 세션, 또는 새 세션을 켤 폴더. */
export type Picked = { kind: "session"; agent: AgentStatus } | { kind: "new"; place: string; folder: NewSession };

const TOOLS: AgentStatus["tool"][] = ["Claude Code", "Codex"];

/** + 단추와 옆으로 열리는 메뉴. project를 주면 그 프로젝트의 것을 앞에 둔다. */
export function AgentPicker(props: {
	project: string | undefined;
	projects: { name: string; title: string }[];
	onPick: (picked: Picked) => void;
}): ReactNode {
	const [isOpen, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!isOpen) return;
		const onDown = (event: MouseEvent) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [isOpen]);
	return h(
		"div",
		{ className: "picker", ref: root },
		h(
			Unfold,
			{ state: isOpen },
			h(
				"button",
				{
					type: "button",
					className: "plus",
					"aria-label": t`세션을 골라 말 보내기`,
					title: t`세션을 골라 말 보내기`,
					"aria-expanded": isOpen,
					onClick: () => setOpen(!isOpen),
				},
				h("svg", { viewBox: "0 0 24 24", "aria-hidden": true }, h("path", { d: "M12 5.5v13M5.5 12h13" })),
			),
			isOpen
				? h(PickerMenu, {
						...props,
						onPick: (picked: Picked) => {
							setOpen(false);
							props.onPick(picked);
						},
					})
				: null,
		),
	);
}

function PickerMenu(props: {
	project: string | undefined;
	projects: { name: string; title: string }[];
	onPick: (picked: Picked) => void;
}): ReactNode {
	const [places, setPlaces] = useState<AgentPlace[] | undefined>(undefined);
	const [place, setPlace] = useState<string | undefined>(undefined);
	const [tool, setTool] = useState<AgentStatus["tool"] | undefined>(undefined);
	const [choices, setChoices] = useState<AgentChoices | undefined>(undefined);
	const [isNew, setNew] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	useEffect(() => {
		fetchAgentPlaces().then(setPlaces, (reason: unknown) => setError(String(reason)));
	}, []);
	useEffect(() => {
		setChoices(undefined);
		setNew(false);
		setError(undefined);
		if (place === undefined || tool === undefined) return;
		let isCurrent = true;
		fetchAgentChoices(place, tool).then(
			(found) => {
				if (isCurrent) setChoices(found);
			},
			(reason: unknown) => {
				if (isCurrent) setError(String(reason));
			},
		);
		return () => {
			isCurrent = false;
		};
	}, [place, tool]);

	// 이 프로젝트의 것이 먼저, 그 안의 순서는 그대로
	const ownFirst = <T extends { project: string | undefined }>(items: T[]): T[] =>
		props.project === undefined
			? items
			: [
					...items.filter((item) => item.project === props.project),
					...items.filter((item) => item.project !== props.project),
				];
	const titleOf = (name: string | undefined) => props.projects.find((project) => project.name === name)?.title ?? name;
	return h(
		"div",
		{ className: "picker-menu" },
		h(
			"div",
			{ className: "picker-column" },
			h("div", { className: "menu-label" }, t`서버`),
			...(places ?? []).map(({ key, label }) =>
				h(Item, { key, isChosen: place === key, opens: true, onClick: () => setPlace(key) }, label),
			),
		),
		place === undefined
			? null
			: h(
					"div",
					{ className: "picker-column" },
					h("div", { className: "menu-label" }, t`프로그램`),
					...TOOLS.map((name) =>
						h(Item, { key: name, isChosen: tool === name, opens: true, onClick: () => setTool(name) }, name),
					),
				),
		place === undefined || tool === undefined
			? null
			: h(
					"div",
					{ className: "picker-column wide" },
					h("div", { className: "menu-label" }, t`세션`),
					choices === undefined && error === undefined ? h("p", { className: "faint small" }, t`읽는 중`) : null,
					choices === undefined
						? null
						: h(Item, { isChosen: isNew, opens: true, onClick: () => setNew(!isNew) }, t`+ 새 세션`),
					...ownFirst(choices?.sessions ?? []).map((agent) =>
						h(
							Item,
							{
								key: agent.id,
								isChosen: false,
								opens: false,
								onClick: () => props.onPick({ kind: "session", agent }),
							},
							h("span", { className: "clip" }, ...renderFirstLine(agent.title)),
							h(
								"span",
								{ className: "faint small" },
								[titleOf(agent.project), say(STATE_LABEL[agent.state]), ago(agent.at)]
									.filter((part) => part !== undefined)
									.join(" · "),
							),
							h("code", { className: "faint id" }, agent.id),
						),
					),
					choices?.sessions.length === 0
						? h("p", { className: "faint small" }, t`한 달 안에 쓴 세션이 없습니다.`)
						: null,
				),
		isNew && choices !== undefined && place !== undefined && tool !== undefined
			? h(
					"div",
					{ className: "picker-column wide" },
					h("div", { className: "menu-label" }, t`폴더`),
					h(FolderInput, {
						onEnter: (cwd: string) => props.onPick({ kind: "new", place, folder: folderAt(place, tool, cwd) }),
					}),
					...ownFirst(choices.folders).map((folder) =>
						h(
							Item,
							{
								key: folder.cwd,
								isChosen: false,
								opens: false,
								onClick: () => props.onPick({ kind: "new", place, folder }),
							},
							h("span", { className: "path", title: folder.cwd }, shortFolder(folder.cwd)),
							folder.project === undefined
								? null
								: h("span", { className: "faint small" }, titleOf(folder.project)),
						),
					),
					choices.folders.length === 0
						? h("p", { className: "faint small" }, t`이곳에서 일한 폴더가 없습니다. 위에 경로를 적어 주세요.`)
						: null,
				)
			: null,
		error === undefined ? null : h("p", { className: "notice error" }, t`읽지 못했습니다: ${error}`),
	);
}

/** 폴더를 직접 적는 칸. Enter로 고른다. */
function FolderInput(props: { onEnter: (cwd: string) => void }): ReactNode {
	const [path, setPath] = useState("");
	return h(
		"form",
		{
			className: "picker-path",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				if (path.trim() !== "") props.onEnter(path.trim());
			},
		},
		h("input", {
			type: "text",
			autoFocus: true,
			spellCheck: false,
			"aria-label": t`새 세션의 폴더 경로`,
			placeholder: t`경로 적고 Enter`,
			value: path,
			onChange: (event: { target: { value: string } }) => setPath(event.target.value),
		}),
	);
}

/** 적은 폴더. 맞는 경로인지는 보낼 때 서버가 본다. */
function folderAt(place: string, tool: AgentStatus["tool"], cwd: string): NewSession {
	const name = place.slice(place.indexOf(":") + 1);
	return {
		tool,
		place: place.startsWith("wsl:") ? name : undefined,
		server: place.startsWith("server:") ? { alias: name, checked: "", homeDir: "" } : undefined,
		cwd,
		project: undefined,
	};
}

/** 홈 폴더는 ~로 줄인다. 온전한 경로는 고른 뒤에 보인다. */
function shortFolder(cwd: string): string {
	return cwd.replace(/^(?:\/home\/|\/Users\/|[A-Za-z]:[\\/]Users[\\/])[^\\/]+/, "~");
}

function Item(props: { isChosen: boolean; opens: boolean; onClick: () => void; children?: ReactNode }): ReactNode {
	return h(
		"button",
		{
			type: "button",
			className: props.isChosen ? "picker-item chosen" : "picker-item",
			"aria-expanded": props.opens ? props.isChosen : undefined,
			onClick: props.onClick,
		},
		h("span", { className: "picker-text" }, props.children),
		props.opens ? h("span", { className: "faint", "aria-hidden": true }, "»") : null,
	);
}

/** 고른 세션과 말 보내는 칸. */
export function PickedAgent(props: { picked: Picked; onClose: () => void; onSent: () => void }): ReactNode {
	const { picked, onClose, onSent } = props;
	const agent = picked.kind === "session" ? picked.agent : { ...picked.folder, state: "closed" as const };
	const to =
		picked.kind === "session"
			? { id: picked.agent.id }
			: { place: picked.place, tool: picked.folder.tool, cwd: picked.folder.cwd };
	return h(
		"div",
		{ className: "card picked" },
		h(
			"div",
			{ className: "picked-head" },
			h(
				"span",
				{ className: "title clip" },
				...(picked.kind === "session" ? renderFirstLine(picked.agent.title) : [t`새 세션`]),
			),
			h("button", { type: "button", className: "link", onClick: onClose }, t`닫기`),
		),
		h("p", { className: "faint small" }, ...renderInline(placeParts(agent).join(" · "))),
		picked.kind === "session"
			? h(SessionId, { id: picked.agent.id })
			: h("p", { className: "small path" }, agent.cwd),
		picked.kind === "session"
			? h("div", { className: "preview" }, ...renderFirstLine(picked.agent.answer ?? noAnswer(picked.agent.state)))
			: null,
		h(SendForm, { agent, to, autoFocus: true, onSent }),
	);
}
