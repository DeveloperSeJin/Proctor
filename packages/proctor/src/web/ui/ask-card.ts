/// <reference lib="dom" />
// 허락 카드 (코발트 테두리): Proctor와의 대화와 에이전트 칸이 같이 쓴다.
import { createElement as h, type ReactNode } from "react";
import { say } from "../../language.ts";
import type { PendingAsk } from "./chat.ts";

// 카드가 뜬 직후 잘못 누르지 않게 누름을 받지 않는 시간 (docs/design.md 7장)
const ASK_GUARD_MS = 800;

/** 첫 선택지가 처음 자리다 ("실행하지 않음"). */
export function AskCard(props: { ask: PendingAsk; onAnswer: (ask: PendingAsk, choice: string) => void }): ReactNode {
	const { ask } = props;
	const [first, ...rest] = ask.options;
	const choose = (choice: string) => {
		if (Date.now() - ask.shownAt < ASK_GUARD_MS) return;
		props.onAnswer(ask, choice);
	};
	return h(
		"div",
		{ className: "ask" },
		h("div", { className: "text" }, ask.title),
		h(
			"div",
			{ className: "buttons" },
			first === undefined
				? null
				: h(
						"button",
						{ type: "button", className: "secondary", autoFocus: true, onClick: () => choose(first) },
						say(first),
					),
			...rest.map((option) =>
				h(
					"button",
					{ key: option, type: "button", className: "decide", onClick: () => choose(option) },
					say(option),
				),
			),
		),
	);
}
