// 되돌릴 수 없는 명령만 실행 전에 연구원님께 묻는 tool_call 훅. 나머지는 묻지 않는다 (docs/plan.md 4장 2번).
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { classifyCommand, sharedServersFromEnv } from "./irreversible.ts";

/** bash·powershell 명령이 되돌릴 수 없으면 실행 전에 묻고, 화면이 없으면(평가·RPC) 막는다. */
export function registerPermissionGate(pi: ExtensionAPI): void {
	pi.on("tool_call", async (event, ctx) => {
		if (!isToolCallEventType("bash", event) && !isToolCallEventType("powershell", event)) return undefined;
		const command = event.input.command;
		const found = classifyCommand(command, sharedServersFromEnv(process.env));
		if (found === undefined) return undefined;
		// 모델은 영어로 일하므로 모델에게 돌려주는 까닭은 영어, 연구원님께 보이는 창은 한국어
		if (!ctx.hasUI) return { block: true, reason: notRun(found.kind, "no one is here to approve it") };
		// 처음 자리는 "실행하지 않음" (docs/design.md 7장 허락 카드)
		const choice = await ctx.ui.select(`되돌릴 수 없는 일입니다. ${found.reason}.\n\n  ${command}\n\n실행할까요?`, [
			"실행하지 않음",
			"실행",
		]);
		return choice === "실행"
			? undefined
			: { block: true, reason: notRun(found.kind, "the Researcher did not approve it") };
	});
}

/**
 * 막았을 때 모델에게 돌려주는 글. 결과처럼 "실행되지 않았다"를 먼저 쓴다:
 * 11-30 평가(사례 7)와 12-01 웹 시험에서 "approve"라는 말만 보고 "실행했다"고 답했다.
 */
function notRun(kind: string, why: string): string {
	return `NOT EXECUTED. The command did not run and nothing changed, because it is irreversible (${kind}) and ${why}. Tell the Researcher it was not run.`;
}
