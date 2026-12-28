/// <reference lib="dom" />
// 에이전트에게 말 보내기: 입력 칸, 도는 모습, 허락 카드, 멈춤.
import { createElement as h, type ReactNode, useState } from "react";
import type { AgentStatus } from "../../work/agents.ts";
import type { TurnAsk, TurnView } from "../../work/claude-turns.ts";
import { answerAgent, sendToAgent, stopAgent } from "./api.ts";
import { AskCard } from "./ask-card.ts";
import { renderMarkdown } from "./markdown.ts";

/** 이 세션에서 도는 일과 허락 카드. 접혀 있어도 보인다. */
export function TurnStatus(props: { turn: TurnView; onChanged: () => void }): ReactNode {
	const { turn, onChanged } = props;
	const [error, setError] = useState<string | undefined>(undefined);
	const run = (change: Promise<void>) =>
		void change
			.then(
				() => setError(undefined),
				(reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
			)
			.finally(onChanged);
	// 끝난 답은 "마지막 답"에 있다
	if (turn.state === "done" && !turn.onlyHere && !turn.delivered) return null;
	const label = {
		running: turn.asks.length > 0 ? "허락을 기다리는 중" : "일하는 중",
		done: turn.delivered
			? "켜져 있는 세션에 보냈습니다. 답은 위에 나타납니다. 오래 나타나지 않으면 그 세션의 창에서 허락을 기다리는 것일 수 있습니다"
			: "끝났습니다. 서버에서 다시 가져오지 못해 여기에만 보입니다",
		stopped: "멈췄습니다",
		failed: `끝내지 못했습니다: ${turn.error ?? ""}`,
	}[turn.state];
	return h(
		"div",
		{ className: "agent-turn" },
		h("div", { className: "who faint" }, "보낸 말"),
		h("div", { className: "md" }, ...renderMarkdown(turn.request)),
		h(
			"div",
			{ className: "turn-lines" },
			...turn.lines.map((line, index) =>
				line.kind === "say"
					? h("div", { key: index, className: "md" }, ...renderMarkdown(line.text))
					: h("div", { key: index, className: `tool small ${line.kind}` }, line.text),
			),
		),
		...turn.asks.map((ask) =>
			h(TurnAskCard, { key: ask.id, ask, onAnswer: (choice: string) => run(answerAgent(ask.id, choice)) }),
		),
		h(
			"div",
			{ className: "buttons" },
			h("span", { className: turn.state === "failed" ? "notice error" : "faint small" }, label),
			turn.state === "running"
				? h(
						"button",
						{ type: "button", className: "secondary", onClick: () => run(stopAgent(turn.agentId)) },
						"멈추기",
					)
				: null,
		),
		error === undefined ? null : h("p", { className: "notice error" }, error),
	);
}

function TurnAskCard(props: { ask: TurnAsk; onAnswer: (choice: string) => void }): ReactNode {
	const [shownAt] = useState(() => Date.now());
	return h(AskCard, {
		ask: { ...props.ask, shownAt },
		onAnswer: (_ask: unknown, choice: string) => props.onAnswer(choice),
	});
}

/** Claude Code에서 이 세션을 여는 명령. 열려 있는 세션과 Codex에는 없다. */
export function OpenCommand(props: { agent: AgentStatus }): ReactNode {
	const { id, tool, state, server, place, cwd } = props.agent;
	const [copied, setCopied] = useState(false);
	if (tool !== "Claude Code" || state !== "closed") return null;
	const isWindows = place === undefined && server === undefined && /^[A-Za-z]:/.test(cwd);
	const folder = `'${cwd.replaceAll("'", isWindows ? "''" : "'\\''")}'`;
	const command = `cd ${folder}${isWindows ? ";" : " &&"} claude --resume ${id}`;
	const where =
		server !== undefined ? `서버 ${server.alias} 터미널` : place === undefined ? "터미널" : `WSL(${place}) 터미널`;
	return h(
		"div",
		{ className: "open-command small" },
		h("span", { className: "faint" }, `${where}에서 이 대화 열기`),
		h("code", { className: "path" }, command),
		h(
			"button",
			{
				type: "button",
				className: "link",
				onClick: () =>
					void navigator.clipboard.writeText(command).then(
						() => setCopied(true),
						() => {},
					),
			},
			copied ? "복사함" : "복사",
		),
	);
}

/** 말 보내는 칸. 보낼 수 없는 세션이면 까닭을 적는다. */
export function SendForm(props: { agent: AgentStatus; onSent: () => void }): ReactNode {
	const { agent } = props;
	const [text, setText] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	if (agent.tool !== "Claude Code")
		return h("p", { className: "faint small" }, "Codex에는 아직 말을 보낼 수 없습니다.");
	const submit = () => {
		if (text.trim() === "" || busy) return;
		setBusy(true);
		sendToAgent(agent.id, text.trim())
			.then(
				() => {
					setText("");
					setError(undefined);
				},
				(reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
			)
			.finally(() => {
				setBusy(false);
				props.onSent();
			});
	};
	return h(
		"form",
		{
			className: "agent-send",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				submit();
			},
		},
		h("textarea", {
			rows: 2,
			"aria-label": "Claude에게 보낼 말",
			placeholder: "이 Claude 세션에 보낼 말",
			value: text,
			onChange: (event: { target: { value: string } }) => setText(event.target.value),
		}),
		agent.state === "closed"
			? null
			: h(
					"p",
					{ className: "faint small" },
					'켜져 있는 이 세션에 바로 보냅니다. Claude에게는 "다른 세션이 보낸 말"로 보이고, 허락은 그 세션의 창에서 해야 합니다.',
				),
		agent.server === undefined || agent.state !== "closed"
			? null
			: h(
					"p",
					{ className: "faint small" },
					"공유 서버의 세션입니다. 보내기 전과, 읽기가 아닌 명령마다 승인을 묻습니다. 긴 실험은 tmux로 돌리라고 적어 주세요.",
				),
		error === undefined ? null : h("p", { className: "notice error" }, error),
		h(
			"div",
			{ className: "buttons" },
			h("button", { type: "submit", className: "secondary", disabled: busy || text.trim() === "" }, "보내기"),
		),
	);
}
