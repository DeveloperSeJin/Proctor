// 화면 보호기 시험: 뜰 때, 디자인 문서의 로고 모양.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { curvePoint, DOT_AT } from "../src/web/ui/logo.ts";
import { isIdle } from "../src/web/ui/screensaver.ts";

describe("screensaver", () => {
	it("starts after the set minutes, and never when it is off", () => {
		assert.equal(isIdle(5, 0, 5 * 60_000 - 1), false);
		assert.equal(isIdle(5, 0, 5 * 60_000), true);
		assert.equal(isIdle(0, 0, 100 * 60_000), false);
	});

	it("draws the logo of docs/design.md: x = 32 + 24 sin(3t + π/2), y = 32 + 24 sin(2t)", () => {
		const { x, y } = curvePoint(DOT_AT);
		assert.ok(Math.abs(32 + 24 * x - (32 + 24 * Math.cos(1.8))) < 1e-9);
		assert.ok(Math.abs(32 + 24 * y - (32 + 24 * Math.sin(1.2))) < 1e-9);
	});
});
