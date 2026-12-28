/// <reference lib="dom" />
// 로고 06 LISSAJOUS (docs/design.md 3장)를 오실로스코프처럼 그린다: 빛이 곡선을 한 번 그리고, 그 끝에서 코발트 점이 켜져
// 밝은 꼬리를 끌며 곡선을 천천히 돈다. GLaDOS가 일할 때는 빨라진다 (docs/design.md 4-1장).

const TURN = Math.PI * 2;
/** 로고에서 점의 자리. 그리기도 여기서 시작해 여기서 끝난다 */
export const DOT_AT = 0.6;
const PHASE = Math.PI / 2;

const DRAW_MS = 2000;
/** 로컬 모델과 실험이 쓰는 컴퓨터라 초당 30번까지만 그린다 */
const FRAME_MS = 1000 / 30;
const PIECES = 240;
const SWAY = 0.5;
const SWAY_MS = 40_000;
/** 점이 곡선을 한 바퀴 도는 시간 */
const LAP_MS = 24_000;
/** GLaDOS가 일할 때: 40ms마다 0.035, 한 바퀴 약 7초 (디자인 문서 4장) */
const WORK_LAP_MS = (TURN / 0.035) * 40;

/** 곡선 위의 자리, 가운데가 0이고 끝이 ±1. phase가 π/2면 로고 그대로. */
export function curvePoint(t: number, phase: number = PHASE): { x: number; y: number } {
	return { x: Math.sin(3 * t + phase), y: Math.sin(2 * t) };
}

/** canvas에 계속 그린다. 멈추는 함수를 돌려준다. 모션 줄이기 설정이면 멈춘 로고. */
export function drawLogo(canvas: HTMLCanvasElement, isWorking: () => boolean): () => void {
	const context = canvas.getContext("2d");
	if (context === null) return () => {};
	const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const start = performance.now();
	let last = start;
	let dot = DOT_AT;
	let frame = 0;
	const paint = (now: number) => {
		const { clientWidth, clientHeight } = canvas;
		const scale = devicePixelRatio;
		const [width, height] = [Math.round(clientWidth * scale), Math.round(clientHeight * scale)];
		if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
		context.setTransform(scale, 0, 0, scale, 0, 0);
		context.clearRect(0, 0, clientWidth, clientHeight);
		if (!still && now - start > DRAW_MS) dot += ((now - last) / (isWorking() ? WORK_LAP_MS : LAP_MS)) * TURN;
		last = now;
		drawFrame(context, clientWidth, still ? Number.POSITIVE_INFINITY : now - start, dot);
	};
	const loop = (now: number) => {
		frame = requestAnimationFrame(loop);
		if (now - last >= FRAME_MS - 2) paint(now);
	};
	const repaint = () => paint(performance.now());
	if (still) {
		repaint();
		addEventListener("resize", repaint);
	} else frame = requestAnimationFrame(loop);
	return () => {
		cancelAnimationFrame(frame);
		removeEventListener("resize", repaint);
	};
}

/** 한 장면. age는 시작한 뒤의 ms, 무한이면 멈춘 로고. */
function drawFrame(context: CanvasRenderingContext2D, size: number, age: number, dot: number): void {
	const still = age === Number.POSITIVE_INFINITY;
	const settled = still ? 0 : Math.max(0, age - DRAW_MS);
	const drawn = easeInOut(Math.min(1, age / DRAW_MS));
	const phase = PHASE + SWAY * Math.sin((settled / SWAY_MS) * TURN);
	const radius = size * 0.4;
	const at = (t: number) => {
		const { x, y } = curvePoint(t, phase);
		return { x: size / 2 + x * radius, y: size / 2 + y * radius };
	};
	// 가장 밝은 자리: 그리는 동안은 그리는 끝, 그 뒤에는 점
	const head = drawn < 1 ? DOT_AT + drawn * TURN : dot;
	const unit = size / 400;
	for (let index = 0; index < PIECES; index++) {
		// 밝은 자리에서 뒤로 가며 그린다
		const behind = index / PIECES;
		if (behind >= drawn) break;
		const light = still ? 0.9 : 0.45 + 0.55 * Math.exp(-behind * 6);
		const a = at(head - behind * TURN);
		const middle = at(head - (behind + 0.5 / PIECES) * TURN);
		const b = at(head - (behind + 1 / PIECES) * TURN);
		for (const [width, alpha] of [
			[12, 0.05],
			[5, 0.12],
			[2.6, 0.95],
		]) {
			context.beginPath();
			context.moveTo(a.x, a.y);
			context.lineTo(middle.x, middle.y);
			context.lineTo(b.x, b.y);
			context.lineWidth = width * unit;
			context.strokeStyle = `rgb(242 244 247 / ${alpha * light})`;
			context.stroke();
		}
	}
	if (drawn < 1) {
		const beam = at(head);
		glow(context, beam, 26 * unit, "242 244 247", 0.9);
		return;
	}
	// 점이 켜질 때 한 번 퍼지는 고리
	const lit = still ? 1 : Math.min(1, settled / 350);
	const spot = at(dot);
	if (!still && settled < 1100) {
		const spread = settled / 1100;
		context.beginPath();
		context.arc(spot.x, spot.y, (8 + 60 * easeOut(spread)) * unit, 0, TURN);
		context.lineWidth = 1.5 * unit;
		context.strokeStyle = `rgb(77 124 255 / ${0.7 * (1 - spread)})`;
		context.stroke();
	}
	glow(context, spot, 38 * unit * lit, "77 124 255", 0.6);
	context.beginPath();
	context.arc(spot.x, spot.y, 9 * unit * easeOut(lit), 0, TURN);
	context.fillStyle = "#4d7cff";
	context.fill();
}

function glow(
	context: CanvasRenderingContext2D,
	{ x, y }: { x: number; y: number },
	radius: number,
	color: string,
	alpha: number,
): void {
	if (radius <= 0) return;
	const light = context.createRadialGradient(x, y, 0, x, y, radius);
	light.addColorStop(0, `rgb(${color} / ${alpha})`);
	light.addColorStop(1, `rgb(${color} / 0)`);
	context.fillStyle = light;
	context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function easeInOut(value: number): number {
	return value < 0.5 ? 2 * value * value : 1 - (2 - 2 * value) ** 2 / 2;
}

function easeOut(value: number): number {
	return 1 - (1 - value) ** 3;
}
