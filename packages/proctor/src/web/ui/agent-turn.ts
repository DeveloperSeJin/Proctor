/// <reference lib="dom" />
// 에이전트에게 말 보내기: 입력 칸, 도는 모습, 허락 카드, 멈춤.

import { createElement as h, type ReactNode, useState } from "react";
import { t } from "../../language.ts";
import type { TurnAsk, TurnView } from "../../work/agent-turn.ts";
import type { AgentStatus } from "../../work/agents.ts";
import { answerAgent, type SendTo, sendToAgent, stopAgent } from "./api.ts";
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
		running: turn.asks.length > 0 ? t`허락을 기다리는 중` : t`일하는 중`,
		done: turn.delivered
			? t`켜져 있는 세션에 보냈습니다. 답은 위에 나타납니다. 오래 나타나지 않으면 그 세션의 창에서 허락을 기다리는 것일 수 있습니다`
			: t`끝났습니다. 서버에서 다시 가져오지 못해 여기에만 보입니다`,
		stopped: t`멈췄습니다`,
		failed: t`끝내지 못했습니다: ${turn.error ?? ""}`,
	}[turn.state];
	return h(
		"div",
		{ className: "agent-turn" },
		h("div", { className: "who faint" }, t`보낸 말`),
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
						t`멈추기`,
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

/** 터미널에서 이 세션을 여는 명령. 켜져 있는 세션에는 없다. Codex는 켜져 있는지 몰라 도는 중만 뺀다. */
export function OpenCommand(props: { agent: AgentStatus }): ReactNode {
	const { id, tool, state, server, place, cwd } = props.agent;
	const [copied, setCopied] = useState(false);
	const isWindows = place === undefined && server === undefined && /^[A-Za-z]:/.test(cwd);
	const isCodex = tool === "Codex";
	// Windows에서는 Codex를 보통 앱으로 써서 codex 명령이 없다
	if (isCodex ? isWindows || state === "working" : state !== "closed") return null;
	const folder = `'${cwd.replaceAll("'", isWindows ? "''" : "'\\''")}'`;
	const command = `cd ${folder}${isWindows ? ";" : " &&"} ${isCodex ? "codex resume" : "claude --resume"} ${id}`;
	const where =
		server !== undefined ? t`서버 ${server.alias} 터미널` : place === undefined ? t`터미널` : t`WSL(${place}) 터미널`;
	return h(
		"div",
		{ className: "open-command small" },
		h("span", { className: "faint" }, t`${where}에서 이 대화 열기`),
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
			copied ? t`복사함` : t`복사`,
		),
	);
}

/** 세션 ID와 복사. */
export function SessionId(props: { id: string }): ReactNode {
	const [copied, setCopied] = useState(false);
	return h(
		"div",
		{ className: "open-command small" },
		h("span", { className: "faint" }, t`세션 ID`),
		h("code", { className: "path" }, props.id),
		h(
			"button",
			{
				type: "button",
				className: "link",
				onClick: () =>
					void navigator.clipboard.writeText(props.id).then(
						() => setCopied(true),
						() => {},
					),
			},
			copied ? t`복사함` : t`복사`,
		),
	);
}

/** 말 보내는 칸. to가 새 세션이면 state는 closed. autoFocus면 바로 적을 수 있게. */
export function SendForm(props: {
	agent: Pick<AgentStatus, "tool" | "state" | "server">;
	to: SendTo;
	autoFocus?: boolean;
	onSent: () => void;
}): ReactNode {
	const { agent, to } = props;
	const isNew = !("id" in to);
	const [text, setText] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>(undefined);
	const name = agent.tool === "Codex" ? "Codex" : "Claude";
	const submit = () => {
		if (text.trim() === "" || busy) return;
		setBusy(true);
		sendToAgent(to, text.trim())
			.then(
				() => {
					setText("");
					setError(undefined);
					props.onSent();
				},
				(reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
			)
			.finally(() => {
				setBusy(false);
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
			autoFocus: props.autoFocus,
			"aria-label": t`${name}에게 보낼 말`,
			placeholder: t`${isNew ? t`새 ${name} 세션에 시킬 일` : t`이 ${name} 세션에 보낼 말`} (Enter 보내기, Shift+Enter 줄 바꿈)`,
			value: text,
			onChange: (event: { target: { value: string } }) => setText(event.target.value),
			onKeyDown: (event: {
				key: string;
				shiftKey: boolean;
				nativeEvent: { isComposing: boolean };
				preventDefault: () => void;
			}) => {
				// 한글 조합 중의 Enter는 보내지 않는다
				if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
					event.preventDefault();
					submit();
				}
			},
		}),
		agent.tool === "Codex" || agent.state === "closed"
			? null
			: h(
					"p",
					{ className: "faint small" },
					t`켜져 있는 이 세션에 바로 보냅니다. Claude에게는 "다른 세션이 보낸 말"로 보이고, 허락은 그 세션의 창에서 해야 합니다.`,
				),
		agent.tool === "Codex" && !isNew
			? h(
					"p",
					{ className: "faint small" },
					t`이 세션이 다른 창(Codex 앱, 터미널)에 열려 있으면 그 창의 대기 줄에 넣습니다. 그때는 허락을 그 창에서 해야 합니다.`,
				)
			: null,
		agent.server === undefined || (agent.tool !== "Codex" && agent.state !== "closed")
			? null
			: h(
					"p",
					{ className: "faint small" },
					t`공유 서버의 세션입니다. 보내기 전과, 읽기가 아닌 명령마다 승인을 묻습니다. 긴 실험은 tmux로 돌리라고 적어 주세요.`,
				),
		error === undefined ? null : h("p", { className: "notice error" }, error),
		h(
			"div",
			{ className: "buttons" },
			h("button", { type: "submit", className: "secondary", disabled: busy || text.trim() === "" }, t`보내기`),
		),
	);
}
