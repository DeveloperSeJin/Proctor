// 연구노트 저장 시험: 누를 때만 저장, 한 번에 하나씩, 저장 중에 고친 글, 부딪힘, 오류 뒤 다시 저장, 남겨 둔 글.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SaveResult } from "../src/web/ui/api.ts";
import { draftOf, hasDrafts, keepDraft, NoteSaver, type SaveState } from "../src/web/ui/note-save.ts";

const NOTE = { file: "a.md", content: "처음", hash: "h0" };

/** 저장 요청을 붙잡아 두고 시험이 하나씩 답한다. */
function setup() {
	const calls: { text: string; hash: string; answer: (result: SaveResult) => void; fail: (error: Error) => void }[] =
		[];
	const states: SaveState["kind"][] = [];
	const saver = new NoteSaver(
		NOTE,
		(text, hash) => new Promise((answer, fail) => calls.push({ text, hash, answer, fail })),
		(state) => states.push(state.kind),
	);
	return { saver, calls, states };
}
const settle = () => new Promise((done) => setImmediate(done));

describe("NoteSaver", () => {
	it("never saves by itself", async (context) => {
		context.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
		const { saver, calls, states } = setup();
		saver.edit("고침");
		context.mock.timers.tick(60_000);
		assert.equal(calls.length, 0);
		assert.deepEqual(states, ["dirty"]);
		assert.deepEqual(saver.draft, { note: NOTE, text: "고침" });
	});

	it("sends one save at a time, the next one based on the last saved version", async () => {
		const { saver, calls, states } = setup();
		saver.edit("하나");
		const first = saver.save();
		saver.edit("하나 둘");
		const second = saver.save();
		await settle();
		assert.deepEqual(
			calls.map((call) => [call.text, call.hash]),
			[["하나", "h0"]],
		);
		calls[0].answer({ kind: "ok", hash: "h1" });
		await first;
		await settle();
		assert.deepEqual([calls[1].text, calls[1].hash], ["하나 둘", "h1"]);
		calls[1].answer({ kind: "ok", hash: "h2" });
		await second;
		assert.equal(saver.draft, undefined);
		assert.equal(saver.hash, "h2");
		assert.equal(states.at(-1), "saved");
	});

	it("leaves what was typed during a save unsaved", async () => {
		const { saver, calls, states } = setup();
		saver.edit("하나");
		const done = saver.save();
		saver.edit("하나 둘");
		calls[0].answer({ kind: "ok", hash: "h1" });
		await done;
		assert.equal(calls.length, 1);
		assert.equal(states.at(-1), "dirty");
		assert.equal(saver.draft?.text, "하나 둘");
	});

	it("stops saving after a conflict and keeps the text", async () => {
		const { saver, calls, states } = setup();
		saver.edit("고침");
		const done = saver.save();
		calls[0].answer({ kind: "changed" });
		await done;
		saver.edit("고침 더");
		await saver.save();
		assert.equal(calls.length, 1);
		assert.equal(states.at(-1), "changed");
		assert.equal(saver.draft?.text, "고침 더");
	});

	it("saves when asked again after a failure", async () => {
		const { saver, calls, states } = setup();
		saver.edit("고침");
		const done = saver.save();
		calls[0].fail(new Error("offline"));
		await done;
		assert.equal(states.at(-1), "failed");
		const again = saver.save();
		calls[1].answer({ kind: "ok", hash: "h1" });
		await again;
		assert.equal(states.at(-1), "saved");
	});

	it("saves nothing when the text did not change", async () => {
		const { saver, calls } = setup();
		saver.edit("처음");
		await saver.save();
		assert.equal(calls.length, 0);
	});

	it("keeps a draft for each note until it is dropped", () => {
		keepDraft("p", "a.md", { note: NOTE, text: "고침" });
		assert.equal(draftOf("p", "a.md")?.text, "고침");
		assert.equal(draftOf("q", "a.md"), undefined);
		assert.equal(hasDrafts(), true);
		keepDraft("p", "a.md", undefined);
		assert.equal(hasDrafts(), false);
	});
});
