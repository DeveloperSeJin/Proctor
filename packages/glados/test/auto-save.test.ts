// 연구노트 자동 저장 시험: 한 번에 하나씩 저장, 저장 중에 고친 글, 부딪힘, 오류 뒤 다시 저장.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SaveResult } from "../src/web/ui/api.ts";
import { AutoSaver, type SaveState } from "../src/web/ui/auto-save.ts";

const NOTE = { file: "a.md", content: "처음", hash: "h0" };

/** 저장 요청을 붙잡아 두고 시험이 하나씩 답한다. */
function setup() {
	const calls: { text: string; hash: string; answer: (result: SaveResult) => void; fail: (error: Error) => void }[] =
		[];
	const states: SaveState["kind"][] = [];
	const saver = new AutoSaver(
		NOTE,
		(text, hash) => new Promise((answer, fail) => calls.push({ text, hash, answer, fail })),
		(state) => states.push(state.kind),
		60_000,
	);
	return { saver, calls, states };
}
const settle = () => new Promise((done) => setImmediate(done));

describe("AutoSaver", () => {
	it("sends one save at a time, the next one based on the last saved version", async () => {
		const { saver, calls } = setup();
		saver.edit("하나");
		const done = saver.flush();
		saver.edit("하나 둘");
		void saver.flush();
		await settle();
		assert.deepEqual(
			calls.map((call) => [call.text, call.hash]),
			[["하나", "h0"]],
		);
		calls[0].answer({ kind: "ok", hash: "h1" });
		await settle();
		assert.deepEqual(
			calls.map((call) => [call.text, call.hash]),
			[
				["하나", "h0"],
				["하나 둘", "h1"],
			],
		);
		calls[1].answer({ kind: "ok", hash: "h2" });
		await done;
		assert.equal(saver.unsaved, false);
		assert.equal(saver.hash, "h2");
	});

	it("stops saving after a conflict and keeps the text", async () => {
		const { saver, calls, states } = setup();
		saver.edit("고침");
		const done = saver.flush();
		calls[0].answer({ kind: "changed" });
		await done;
		saver.edit("고침 더");
		await saver.flush();
		assert.equal(calls.length, 1);
		assert.equal(states.at(-1), "changed");
		assert.equal(saver.unsaved, true);
	});

	it("does not retry a failure by itself, but saves when asked again", async () => {
		const { saver, calls, states } = setup();
		saver.edit("고침");
		const done = saver.flush();
		calls[0].fail(new Error("offline"));
		await done;
		assert.equal(calls.length, 1);
		assert.equal(states.at(-1), "failed");
		const again = saver.flush();
		calls[1].answer({ kind: "ok", hash: "h1" });
		await again;
		assert.equal(states.at(-1), "saved");
	});

	it("saves nothing when the text did not change", async () => {
		const { saver, calls } = setup();
		saver.edit("처음");
		await saver.flush();
		assert.equal(calls.length, 0);
	});
});
