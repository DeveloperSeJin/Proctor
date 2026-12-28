/// <reference lib="dom" />
// 에이전트 칸: 연구원님이 켜 둔 AI 에이전트마다 한 줄 (연구원님 차례가 먼저). 누르면 시킨 일과 마지막 답을 모두 보이고, Claude 세션이면 말을 보낼 수 있다.
import { createElement as h, type ReactNode, useCallback, useEffect, useState } from "react";
import type { AgentList, AgentState, AgentStatus } from "../../work/agents.ts";
import type { TurnView } from "../../work/claude-turns.ts";
import { OpenCommand, SendForm, TurnStatus } from "./agent-turn.ts";
import { fetchAgents, fetchTurns } from "./api.ts";
import { renderFirstLine, renderInline, renderMarkdown } from "./markdown.ts";

const REFRESH_MS = 10_000;
// 보낸 일이 도는 동안은 답과 허락 요청이 곧 보이게
const TURN_REFRESH_MS = 1500;

const STATE_LABEL: Record<AgentState, string> = {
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

	const agents = (list?.agents ?? []).filter(
		(agent) => props.project === undefined || agent.project === props.project,
	);
	return h(
		"section",
		{ className: "section" },
		h("h2", null, "에이전트"),
		error === undefined ? null : h("p", { className: "notice error" }, `에이전트를 읽지 못했습니다: ${error}`),
		list !== undefined && agents.length === 0
			? h(
					"p",
					{ className: "faint" },
					"켜 둔 에이전트가 없습니다. 작업 폴더에서 Claude Code나 Codex를 켜면 여기에 보입니다.",
				)
			: null,
		...agents.map((agent) =>
			h(AgentLine, {
				key: agent.id,
				agent,
				turn: turnOf(agent, turns, list?.agents ?? []),
				onChanged: loadTurns,
				// 프로젝트 화면에서는 이름을 되풀이하지 않는다
				project:
					props.project !== undefined
						? undefined
						: (props.projects.find((project) => project.name === agent.project)?.title ?? "프로젝트 없음"),
			}),
		),
		...(list?.servers ?? []).map(({ alias, checked }) =>
			h(
				"p",
				{ key: alias, className: "faint small" },
				`${alias} 서버: ${checked === undefined ? "아직 확인하지 못함" : `${ago(checked)} 확인`}`,
			),
		),
		...(list?.unreachable ?? []).map((root) =>
			h("p", { key: root, className: "faint small" }, `읽지 못해 빠졌을 수 있습니다: ${root}`),
		),
	);
}

/** 이 줄에 보일 보낸 말. 이어받은 새 세션이 목록에 나타나면 그쪽 줄에만 보인다. */
function turnOf(agent: AgentStatus, turns: TurnView[], agents: AgentStatus[]): TurnView | undefined {
	return turns.find(({ sessionId, agentId }) =>
		agents.some((other) => other.id === sessionId) ? sessionId === agent.id : agentId === agent.id,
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
		agent.tool,
		agent.server?.alias ?? (agent.place === undefined ? "이 컴퓨터" : "WSL"),
		agent.cwd.split(/[\\/]/).findLast((part) => part !== ""),
		agent.branch,
		ago(agent.at),
		// 서버는 보고 있을 때 1분마다 본다. 그사이 바뀌었을 수 있다
		agent.server === undefined ? undefined : `${ago(agent.server.checked)} 확인`,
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
				h("span", { className: state === "asking" ? "pill turn" : "faint small" }, STATE_LABEL[state]),
				h("span", { className: "grow" }),
				h(
					"span",
					{ className: "faint small" },
					...renderInline(place.filter((part) => part !== undefined).join(" · ")),
				),
			),
			h("div", { className: "preview" }, ...renderFirstLine(agent.answer ?? "아직 답이 없습니다")),
		),
		h(
			"div",
			{ className: "agent-talk" },
			h("p", { className: "faint small" }, "최근에 시킨 일"),
			...agent.requests.map((request, index) =>
				h("div", { key: index, className: "md" }, ...renderMarkdown(request)),
			),
			h("p", { className: "faint small" }, agent.state === "asking" ? "물어본 것" : "마지막 답"),
			h("div", { className: "md" }, ...renderMarkdown(agent.answer ?? "아직 답이 없습니다")),
			isRunning ? null : h(OpenCommand, { agent }),
			isRunning ? null : h(SendForm, { agent, onSent: onChanged }),
		),
	);
	return h("div", { className: "agent" }, details, turn === undefined ? null : h(TurnStatus, { turn, onChanged }));
}

export function ago(at: string): string {
	const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 60_000));
	if (minutes < 1) return "방금";
	if (minutes < 60) return `${minutes}분 전`;
	return minutes < 24 * 60 ? `${Math.floor(minutes / 60)}시간 전` : `${Math.floor(minutes / (24 * 60))}일 전`;
}
