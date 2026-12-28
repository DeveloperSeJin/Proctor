// 화면 보호기 시험: 뜰 때, 눈을 뜨고 깜박이고 보는 쪽.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blinkGap, blinkLid, lookToward, nextGlance, openingLid } from "../src/web/ui/eye.ts";
import { isIdle } from "../src/web/ui/screensaver.ts";

describe("screensaver", () => {
	it("starts after the set minutes, and never when it is off", () => {
		assert.equal(isIdle(5, 0, 5 * 60_000 - 1), false);
		assert.equal(isIdle(5, 0, 5 * 60_000), true);
		assert.equal(isIdle(0, 0, 100 * 60_000), false);
	});

	it("opens the eye from a closed line and blinks slowly, 8 to 20 seconds apart", () => {
		assert.deepEqual([openingLid(0), openingLid(2000)], [0, 1]);
		assert.deepEqual([blinkLid(-1), blinkLid(0), blinkLid(500), blinkLid(1000)], [1, 1, 0, 1]);
		assert.deepEqual([blinkGap(0), blinkGap(0.5), blinkGap(1)], [8000, 14_000, 20_000]);
	});

	it("looks toward the mouse, all the way when it is far", () => {
		assert.deepEqual(lookToward(0, 0, 400), { x: 0, y: 0 });
		assert.deepEqual(lookToward(-200, 0, 400), { x: -0.5, y: 0 });
		assert.deepEqual(lookToward(600, 800, 400), { x: 0.6, y: 0.8 });
	});

	it("looks at random places for random times, and never outside the eye", () => {
		const draw = (...values: number[]) => nextGlance(() => values.shift() ?? 0);
		assert.deepEqual(draw(0, 0), { to: { x: 0, y: 0 }, stay: 700 });
		assert.deepEqual(draw(1, 1, 0, 1), { to: { x: 0.85, y: 0 }, stay: 4500 });
		for (let angle = 0; angle <= 1; angle += 0.1) {
			const { to } = draw(0.5, 0.5, angle, 1);
			assert.ok(Math.hypot(to.x, to.y) <= 1);
		}
	});
});
