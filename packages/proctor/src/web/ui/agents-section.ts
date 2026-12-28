/// <reference lib="dom" />
// 에이전트 칸: 연구원님이 켜 둔 AI 에이전트마다 한 줄 (연구원님 차례가 먼저). 누르면 시킨 일과 마지막 답을 모두 보이고, 말을 보낼 수 있다.

import { createElement as h, type ReactNode, useCallback, useEffect, useState } from "react";
import { say, t } from "../../language.ts";
import type { TurnView } from "../../work/agent-turn.ts";
import type { AgentList, AgentState, AgentStatus, Doing } from "../../work/agents.ts";
import { AgentPicker, type Picked, PickedAgent } from "./agent-picker.ts";
import { OpenCommand, SendForm, SessionId, TurnStatus } from "./agent-turn.ts";
import { fetchAgents, fetchTurns } from "./api.ts";
import { renderFirstLine, renderInline, renderMarkdown } from "./markdown.ts";
import { Unfold } from "./unfold.ts";

const REFRESH_MS = 10_000;
// 보낸 일이 도는 동안은 답과 허락 요청이 곧 보이게
const TURN_REFRESH_MS = 1500;

export const STATE_LABEL: Record<AgentState, string> = {
	asking: "연구원님 차례",
	working: "도는 중",
	idle: "답함",
	closed: "꺼짐",
};

/** project를 주면 그 프로젝트의 에이전트만, 아니면 모두. 10초마다 다시 읽는다. */
export function AgentsSection(props: {
	project: string | undefined;
	projects: { name: string; title: string }[];
}): ReactNode {
	const [list, setList] = useState<AgentList | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	useEffect(() => {
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		// 앞 요청이 끝난 뒤에 다음을 잡아, 느린 폴더에서 요청이 쌓이지 않게
		const load = async () => {
			try {
				const next = await fetchAgents();
				if (stopped) return;
				setList(next);
				setError(undefined);
			} catch (reason) {
				if (!stopped) setError(String(reason));
			}
			if (!stopped) timer = setTimeout(load, REFRESH_MS);
		};
		void load();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	}, []);

	const [turns, setTurns] = useState<TurnView[]>([]);
	const loadTurns = useCallback(() => {
		fetchTurns().then(setTurns, () => {});
	}, []);
	const running = turns.filter((turn) => turn.state === "running").length;
	useEffect(() => {
		loadTurns();
		// 도는 일이 끝나면 새 답이 있는 목록도 바로 다시 읽는다
		fetchAgents().then(setList, () => {});
		const timer = setInterval(loadTurns, running > 0 ? TURN_REFRESH_MS : REFRESH_MS);
		return () => clearInterval(timer);
	}, [loadTurns, running]);

	const [picked, setPicked] = useState<Picked | undefined>(undefined);
	const pickedKey =
		picked === undefined
			? ""
			: picked.kind === "session"
				? picked.agent.id
				: `${picked.place} ${picked.folder.tool} ${picked.folder.cwd}`;
	// 방금 켠 세션이나 오래전 세션은 아직 목록에 없다
	const unlisted = turns.filter(
		({ agentId, target, state }) =>
			list !== undefined &&
			state !== "done" &&
			!list.agents.some((agent) => agent.id === agentId) &&
			(props.project === undefined || target.project === props.project),
	);
	const agents = (list?.agents ?? []).filter(
		(agent) => props.project === undefined || agent.project === props.project,
	);
	return h(
		Unfold,
		{ as: "section", className: "section", state: pickedKey },
		h(
			"div",
			{ className: "agents-head" },
			h("h2", null, t`에이전트`),
			h(AgentPicker, { project: props.project, projects: props.projects, onPick: setPicked }),
		),
		picked === undefined
			? null
			: h(PickedAgent, {
					key: pickedKey,
					picked,
					onClose: () => setPicked(undefined),
					onSent: () => {
						setPicked(undefined);
						loadTurns();
					},
				}),
		...unlisted.map((turn) =>
			h(
				"div",
				{ key: turn.agentId, className: "agent" },
				h(
					"p",
					{ className: "faint small" },
					...renderInline(
						[turn.target.isNew === true ? t`새 세션` : undefined, ...placeParts(turn.target)]
							.filter((part) => part !== undefined)
							.join(" · "),
					),
				),
				turn.target.isNew === true && turn.target.tool === "Codex" ? null : h(SessionId, { id: turn.agentId }),
				h(TurnStatus, { turn, onChanged: loadTurns }),
			),
		),
		error === undefined ? null : h("p", { className: "notice error" }, t`에이전트를 읽지 못했습니다: ${error}`),
		list !== undefined && agents.length === 0
			? h(
					"p",
					{ className: "faint" },
					t`켜 둔 에이전트가 없습니다. 작업 폴더에서 Claude Code나 Codex를 켜면 여기에 보입니다.`,
				)
			: null,
		...agents.map((agent) =>
			h(AgentLine, {
				key: agent.id,
				agent,
				turn: turnOf(agent, turns),
				onChanged: loadTurns,
				// 프로젝트 화면에서는 이름을 되풀이하지 않는다
				project:
					props.project !== undefined
						? undefined
						: (props.projects.find((project) => project.name === agent.project)?.title ?? t`프로젝트 없음`),
			}),
		),
		...(list?.servers ?? []).map(({ alias, checked }) =>
			h(
				"p",
				{ key: alias, className: "faint small" },
				t`${alias} 서버: ${checked === undefined ? t`아직 확인하지 못함` : t`${ago(checked)} 확인`}`,
			),
		),
		...(list?.unreachable ?? []).map((root) =>
			h("p", { key: root, className: "faint small" }, t`읽지 못해 빠졌을 수 있습니다: ${root}`),
		),
	);
}

/** 이 줄에 보일 보낸 말. 켜져 있는 세션에 넣은 말은 "최근에 시킨 일"에 나타나면 거기서만 보인다. */
function turnOf(agent: AgentStatus, turns: TurnView[]): TurnView | undefined {
	return turns.find(
		({ agentId, delivered, request }) => agentId === agent.id && !(delivered && agent.requests.includes(request)),
	);
}

function AgentLine(props: {
	agent: AgentStatus;
	project: string | undefined;
	turn: TurnView | undefined;
	onChanged: () => void;
}): ReactNode {
	const { agent, turn, onChanged } = props;
	const isRunning = turn?.state === "running";
	const state: AgentState = !isRunning ? agent.state : turn.asks.length > 0 ? "asking" : "working";
	const place = [
		props.project,
		...placeParts(agent),
		agent.branch,
		ago(agent.at),
		// 서버는 보고 있을 때 1분마다 본다. 그사이 바뀌었을 수 있다
		agent.server === undefined ? undefined : t`${ago(agent.server.checked)} 확인`,
	];
	const details = h(
		"details",
		null,
		h(
			"summary",
			null,
			h(
				"span",
				{ className: "row" },
				h("span", { className: "title clip" }, ...renderFirstLine(agent.title)),
				h("span", { className: state === "asking" ? "pill turn" : "faint small" }, say(STATE_LABEL[state])),
				h("span", { className: "grow" }),
				h(
					"span",
					{ className: "faint small" },
					...renderInline(place.filter((part) => part !== undefined).join(" · ")),
				),
			),
			h("div", { className: "preview" }, ...renderFirstLine(agent.answer ?? noAnswer(agent.state))),
			agent.doing === undefined
				? null
				: h("div", { className: "preview doing" }, `${doingLabel(agent.doing)} · ${agent.doing.text}`),
		),
		h(
			"div",
			{ className: "agent-talk" },
			h(SessionId, { id: agent.id }),
			h("p", { className: "faint small" }, t`최근에 시킨 일`),
			...agent.requests.map((request, index) =>
				h("div", { key: index, className: "md" }, ...renderMarkdown(request)),
			),
			h("p", { className: "faint small" }, agent.state === "asking" ? t`물어본 것` : t`마지막 답`),
			h("div", { className: "md" }, ...renderMarkdown(agent.answer ?? noAnswer(agent.state))),
			agent.doing === undefined
				? null
				: h(
						"div",
						null,
						h("p", { className: "faint small" }, t`${doingLabel(agent.doing)}. 끝나야 새로 보낸 말을 읽습니다`),
						h("pre", { className: "doing-command small" }, agent.doing.text),
					),
			isRunning ? null : h(OpenCommand, { agent }),
			isRunning ? null : h(SendForm, { agent, to: { id: agent.id }, onSent: onChanged }),
		),
	);
	return h("div", { className: "agent" }, details, turn === undefined ? null : h(TurnStatus, { turn, onChanged }));
}

/** "명령 도는 중 · 6분째". 명령이 아니면 도구 이름. */
function doingLabel({ tool, since }: Doing): string {
	const minutes = Math.floor((Date.now() - Date.parse(since)) / 60_000);
	const time =
		minutes < 1
			? t`방금 시작`
			: minutes < 60
				? t`${minutes}분째`
				: t`${Math.floor(minutes / 60)}시간 ${minutes % 60}분째`;
	return t`${tool === "Bash" || tool === "PowerShell" ? t`명령` : tool} 도는 중 · ${time}`;
}

/** 답이 없을 때의 글. 도는 중이면 보낸 말은 하던 명령이 끝난 뒤에야 읽힌다. */
export function noAnswer(state: AgentState): string {
	return state === "working"
		? t`아직 답이 없습니다. 도는 중이라, 하던 명령이 끝난 뒤에 답할 수 있습니다`
		: t`아직 답이 없습니다`;
}

/** 프로그램, 도는 곳, 폴더 이름. */
export function placeParts(agent: Pick<AgentStatus, "tool" | "server" | "place" | "cwd">): string[] {
	const where = agent.server?.alias ?? (agent.place === undefined ? t`이 컴퓨터` : "WSL");
	return [agent.tool, where, agent.cwd.split(/[\\/]/).findLast((part) => part !== "") ?? agent.cwd];
}

export function ago(at: string): string {
	const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 60_000));
	if (minutes < 1) return t`방금`;
	if (minutes < 60) return t`${minutes}분 전`;
	return minutes < 24 * 60 ? t`${Math.floor(minutes / 60)}시간 전` : t`${Math.floor(minutes / (24 * 60))}일 전`;
}
