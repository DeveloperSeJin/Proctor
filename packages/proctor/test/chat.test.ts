// 대화 상태 시험: 서버가 새 코드로 먼저 켜져도 옛 화면이 멈추지 않기.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { StreamEvent } from "../src/web/ui/api.ts";
import { applyEvent, EMPTY_CHAT } from "../src/web/ui/chat.ts";

describe("chat state", () => {
	it("keeps the conversation when a newer server sends an event it does not know", () => {
		const talked = applyEvent(EMPTY_CHAT, { type: "user", text: "안녕" }, 0);
		const after = applyEvent(talked, { type: "from-the-future" } as unknown as StreamEvent, 0);
		assert.deepEqual(applyEvent(after, { type: "engine", state: "ready" }, 0).entries, talked.entries);
	});
});
