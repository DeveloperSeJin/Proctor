// 기록을 찾는 질문에서 끝없이 뒤지지 않게 하는 상한.
// 12-25 측정: 기록에 없는 것을 물으면 작은 모델이 볼트와 홈 폴더를 25~36번 뒤지다 답 없이 끝났다. "두 번 찾고 멈춰라"는 지시문은 효과가 없었다.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** search_vault를 부른 뒤 더 부를 수 있는 도구 횟수. */
export const LOOKUPS_AFTER_SEARCH = 8;

const LIMIT_REASON = `NOT EXECUTED. You have looked ${LOOKUPS_AFTER_SEARCH} more times since searching the vault, which is the limit for one question. Answer the Researcher now with what you found. If the records do not contain it, say it is not recorded.`;

// 이것을 부르면 찾는 질문이 아니라 정리하는 일이다
const WRITING_TOOLS = new Set(["edit", "write", "edit_note", "add_to_note", "move_note", "delete_note"]);

/** 질문 하나 동안의 도구 부름을 센다. search_vault를 부르기 전에는 세지 않고, 파일을 쓰기 시작하면 찾는 질문이 아니므로 그만 센다. */
export class LookupCounter {
	private left: number | undefined;

	/** 새 질문. */
	reset(): void {
		this.left = undefined;
	}

	/** 이 도구를 불러도 되는가. */
	allows(toolName: string): boolean {
		if (WRITING_TOOLS.has(toolName)) {
			this.left = undefined;
			return true;
		}
		// 찾은 것을 화면에 띄우는 것은 찾기가 아니라 답이다
		if (toolName === "show_note") return true;
		if (this.left === undefined) {
			if (toolName === "search_vault") this.left = LOOKUPS_AFTER_SEARCH;
			return true;
		}
		this.left--;
		return this.left >= 0;
	}
}

/** 상한을 넘은 도구 부름은 실행하지 않고, 찾은 것으로 답하라고 돌려준다. */
export function registerLookupLimit(pi: ExtensionAPI): void {
	const counter = new LookupCounter();
	pi.on("agent_start", async () => counter.reset());
	pi.on("tool_call", async (event) =>
		counter.allows(event.toolName) ? undefined : { block: true, reason: LIMIT_REASON },
	);
}
