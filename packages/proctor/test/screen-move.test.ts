// 화면 넘어가기 시험: 어느 쪽으로 움직이는가.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRoute } from "../src/web/ui/route.ts";
import { screenMove } from "../src/web/ui/screen-move.ts";

const move = (from: string, to: string) => screenMove(parseRoute(from), parseRoute(to));

describe("screen move", () => {
	it("goes forward into a note or file and back out of it", () => {
		assert.equal(move("#/p/A/overview", "#/p/A/notes/n.md"), "forward");
		assert.equal(move("#/p/A/notes/n.md", "#/p/A/overview"), "back");
		assert.equal(move("#/p/A/notes", "#/p/A/notes/+"), "forward");
		assert.equal(move("#/s/loss", "#/f/a.md"), "forward");
		assert.equal(move("#/f/a.md", "#/"), "back");
	});

	it("follows the order of the tabs", () => {
		assert.equal(move("#/p/A/overview", "#/p/A/agents"), "forward");
		assert.equal(move("#/p/A/notes", "#/p/A/tasks"), "back");
	});

	it("switches in place between menus and stays still on the same screen", () => {
		assert.equal(move("#/", "#/settings"), "switch");
		assert.equal(move("#/p/A/tasks", "#/p/B/overview"), "switch");
		assert.equal(move("#/s/a", "#/s/ab"), undefined);
		assert.equal(move("#/p/A/notes/%2B.md", "#/p/A/notes/n.md"), undefined);
	});
});
