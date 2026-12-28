/// <reference lib="dom" />
// 화면 보호기의 센서 눈 (docs/design.md 4-1장): 각진 틀 안에서 도는 디지털 눈금과 블록 고리, 픽셀로 된 코발트 눈동자.
// 위아래 셔터가 열리며 눈을 뜨고, 여기저기를 보며 드물게 깜박이고, 걷힐 때 감는다. Proctor가 일할 때는 고리가 빨리 돈다.

const TURN = Math.PI * 2;
const WHITE = "242 244 247";
const COBALT = "77 124 255";

/** 셔터가 덮는 렌즈의 반지름 */
const LENS = 85;
/** 눈꺼풀이 기운 정도(라디안). 눈매가 살짝 날카로워진다 */
const TILT = 0.16;
/** 로컬 모델과 실험이 쓰는 컴퓨터라 초당 30번까지만 그린다 */
const FRAME_MS = 1000 / 30;
/** 캔버스 한 변의 길이. 아래의 모든 자리와 굵기는 이 크기에서의 값 */
const SIZE = 200;
const LINE_MS = 450;
const OPEN_MS = 1400;
/** 눈을 뜬 뒤 고리가 다 그려지고 동공이 켜지기까지 */
const WAKE_MS = 2000;
/** 걷힐 때 눈을 감는 시간. 화면은 그 뒤에 흐려진다 (screensaver.ts, styles.css) */
export const CLOSE_MS = 900;
const BLINK_MS = 1000;
/** 깜박임 사이는 이 안에서 그때그때 다르다 */
const BLINK_GAP_MS = [8000, 20_000];
/** 한 곳을 보는 시간은 이 안에서 그때그때 다르다 */
const GLANCE_MS = [700, 4500];
/** 이만큼은 다른 곳 대신 앞을 본다 */
const AHEAD = 0.3;
/** 눈동자가 가장 멀리 가는 정도. 1이면 끝까지 */
const FARTHEST = 0.85;
/** 모션 줄이기 설정일 때 보일 장면 */
const STILL_AGE = WAKE_MS * 2;
/** 마우스가 멈춘 뒤에도 이만큼은 그쪽을 본다 */
const FOLLOW_MS = 1200;
const WORK_SPEED = 3;

type Point = { x: number; y: number };

/** 눈을 처음 뜰 때 떠진 정도 (0 감음 ~ 1 뜸). age는 화면이 뜬 뒤의 ms. */
export function openingLid(age: number): number {
	return easeInOut(clamp((age - LINE_MS) / (OPEN_MS - LINE_MS)));
}

/** 깜박이기 시작한 지 since ms일 때 떠진 정도. 감고, 잠깐 멈추고, 뜬다. */
export function blinkLid(since: number): number {
	if (since < 0 || since >= BLINK_MS) return 1;
	const part = since / BLINK_MS;
	return easeInOut(clamp(part < 0.5 ? 1 - part / 0.45 : (part - 0.55) / 0.45));
}

/** 앞의 깜박임이 끝난 뒤 다음 깜박임까지의 ms. random은 0~1. */
export function blinkGap(random: number): number {
	const [shortest, longest] = BLINK_GAP_MS;
	return shortest + (longest - shortest) * random;
}

/** 다음에 볼 쪽(가운데가 0, 끝이 1)과 머무는 ms. random은 부를 때마다 0~1을 준다. */
export function nextGlance(random: () => number): { to: Point; stay: number } {
	const [shortest, longest] = GLANCE_MS;
	const stay = shortest + (longest - shortest) * random();
	if (random() < AHEAD) return { to: { x: 0, y: 0 }, stay };
	const angle = random() * TURN;
	// 제곱근이라야 가운데에 몰리지 않고 고르게 퍼진다
	const far = FARTHEST * Math.sqrt(random());
	return { to: { x: Math.cos(angle) * far, y: Math.sin(angle) * far }, stay };
}

/** 눈에서 (x, y)만큼 떨어진 곳을 볼 때의 쪽. reach만큼 떨어지면 끝까지 돌린다. */
export function lookToward(x: number, y: number, reach: number): Point {
	const far = Math.max(reach, Math.hypot(x, y));
	return { x: x / far, y: y / far };
}

/** canvas에 계속 그린다. 멈추는 함수를 돌려준다. 모션 줄이기 설정이면 앞을 보는 멈춘 눈. */
export function drawEye(
	canvas: HTMLCanvasElement,
	watch: { isWorking: () => boolean; isLeaving: () => boolean },
): () => void {
	const context = canvas.getContext("2d");
	if (context === null) return () => {};
	const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const start = performance.now();
	let last = start;
	let spin = 0;
	let gaze: Point = { x: 0, y: 0 };
	let target = gaze;
	// 눈을 다 뜰 때까지는 앞을 본다
	let glanceUntil = WAKE_MS;
	let mouse: Point | undefined;
	const onMove = (event: PointerEvent) => {
		const { clientX: x, clientY: y } = event;
		// 움직이지 않아도 화면이 바뀌면 브라우저가 이 사건을 보낸다
		if (mouse !== undefined && (mouse.x !== x || mouse.y !== y)) {
			const box = canvas.getBoundingClientRect();
			const reach = Math.min(innerWidth, innerHeight) / 2;
			target = lookToward(x - box.x - box.width / 2, y - box.y - box.height / 2, reach);
			glanceUntil = performance.now() - start + FOLLOW_MS;
		}
		mouse = { x, y };
	};
	let closingSince: number | undefined;
	let blinkAt = WAKE_MS + blinkGap(Math.random());
	let frame = 0;
	const paint = (now: number) => {
		const pixels = Math.round(canvas.clientWidth * devicePixelRatio);
		if (canvas.width !== pixels) Object.assign(canvas, { width: pixels, height: pixels });
		const scale = pixels / SIZE;
		context.setTransform(scale, 0, 0, scale, pixels / 2, pixels / 2);
		context.clearRect(-SIZE / 2, -SIZE / 2, SIZE, SIZE);
		if (still) return drawFrame(context, { age: STILL_AGE, lid: 1, spin, gaze });
		const seconds = (now - last) / 1000;
		last = now;
		spin += seconds * (watch.isWorking() ? WORK_SPEED : 1);
		const age = now - start;
		if (age > glanceUntil) {
			const { to, stay } = nextGlance(Math.random);
			target = to;
			glanceUntil = age + stay;
		}
		// 눈동자처럼 빨리 옮기고 머문다
		const step = 1 - Math.exp(-seconds * 9);
		gaze = { x: gaze.x + (target.x - gaze.x) * step, y: gaze.y + (target.y - gaze.y) * step };
		if (age > blinkAt + BLINK_MS) blinkAt = age + blinkGap(Math.random());
		if (watch.isLeaving()) closingSince ??= now;
		const closed = closingSince === undefined ? 0 : clamp((now - closingSince) / CLOSE_MS);
		const lid = Math.min(openingLid(age), blinkLid(age - blinkAt)) * (1 - easeInOut(closed));
		drawFrame(context, { age, lid, spin, gaze });
	};
	const loop = (now: number) => {
		if (now - last >= FRAME_MS - 2) paint(now);
		// 그리다 오류가 나면 여기에 오지 않아, 같은 오류가 장면마다 되풀이되지 않는다
		frame = requestAnimationFrame(loop);
	};
	const repaint = () => paint(performance.now());
	if (still) {
		repaint();
		addEventListener("resize", repaint);
	} else {
		addEventListener("pointermove", onMove);
		frame = requestAnimationFrame(loop);
	}
	return () => {
		cancelAnimationFrame(frame);
		removeEventListener("resize", repaint);
		removeEventListener("pointermove", onMove);
	};
}

/** 한 장면. spin은 고리가 돈 정도(초), gaze는 보는 쪽. */
function drawFrame(
	context: CanvasRenderingContext2D,
	eye: { age: number; lid: number; spin: number; gaze: Point },
): void {
	const { age, lid, spin, gaze } = eye;
	const drawn = easeInOut(clamp((age - LINE_MS) / (WAKE_MS - LINE_MS)));
	const lit = clamp((age - WAKE_MS + 300) / 350);
	housing(context, clamp(age / LINE_MS));
	context.save();
	context.rotate(TILT);
	context.beginPath();
	context.rect(-SIZE / 2, -LENS * lid, SIZE, LENS * 2 * lid);
	context.clip();
	context.rotate(-TILT);
	bits(context, spin, drawn);
	// 안쪽 고리일수록 보는 쪽으로 더 옮겨 깊이가 생긴다
	context.translate(gaze.x * 7, gaze.y * 7);
	for (let index = 0; index < 3; index++) {
		const from = spin * 0.3 + (index * TURN) / 3;
		blocks(context, { radius: 58, width: 8, from, count: Math.round(7 * drawn), step: 0.225, alpha: 0.9 });
	}
	context.translate(gaze.x * 6, gaze.y * 6);
	for (let index = 0; index < 2; index++) {
		const from = -spin * 0.5 + (index * TURN) / 2;
		ring(context, 46, 1.4, 0.7, WHITE, from, from + 2.2 * drawn);
		blocks(context, { radius: 46, width: 6, from: from + 2.3 * drawn, count: 1, step: 0.12, alpha: 0.9 });
	}
	context.translate(gaze.x * 6, gaze.y * 6);
	if (lit > 0) {
		const beat = 1 + 0.04 * Math.sin(spin * 1.6);
		blocks(context, {
			radius: 34 * beat,
			width: 2,
			from: 0,
			count: 24,
			step: TURN / 24,
			alpha: 0.85 * lit,
			color: COBALT,
		});
		// 동공이 켜질 때 한 번 퍼지는 고리
		const spread = clamp((age - WAKE_MS + 300) / 1100);
		if (spread < 1) ring(context, 15 + 55 * easeOut(spread), 1.2, 0.7 * (1 - spread), COBALT);
		pupil(context, 25 * easeOut(lit), lit, spin);
	}
	context.restore();
	context.save();
	context.rotate(TILT);
	shutter(context, lid, easeOut(clamp(age / LINE_MS)));
	context.restore();
}

/** 렌즈를 둘러싼 각진 틀: 모서리마다 끊긴 여덟 조각. */
function housing(context: CanvasRenderingContext2D, alpha: number): void {
	const at = (angle: number, radius: number) => ({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
	for (let side = 0; side < 8; side++) {
		const [from, to] = [(side - 0.41) * (TURN / 8), (side + 0.41) * (TURN / 8)];
		const corners = [at(from, 97), at(to, 97), at(to - 0.06, 89), at(from + 0.06, 89)];
		context.beginPath();
		for (const { x, y } of corners) context.lineTo(x, y);
		context.closePath();
		const isSide = side % 2 === 0;
		context.fillStyle = `rgb(${WHITE} / ${(isSide ? 0.16 : 0.06) * alpha})`;
		context.fill();
		context.lineWidth = 0.8;
		context.strokeStyle = `rgb(${WHITE} / ${0.5 * alpha})`;
		context.stroke();
	}
}

/** 바깥 눈금: 켜지고 꺼진 비트가 한 칸씩 밀려 데이터가 흐르는 것처럼 보인다. */
function bits(context: CanvasRenderingContext2D, spin: number, drawn: number): void {
	const count = 72;
	const shift = Math.floor(spin * 5);
	for (let index = 0; index < count * drawn; index++) {
		const isOn = noise((((index - shift) % count) + count) % count) > 0.5;
		const from = (index / count) * TURN - TURN / 4;
		blocks(context, {
			radius: 76,
			width: isOn ? 7 : 2.5,
			from,
			count: 1,
			step: TURN / count,
			alpha: isOn ? 0.7 : 0.25,
		});
	}
}

/** 위아래에서 닫히는 셔터: 옅은 가로줄 판과 밝은 끝 선. 다 닫히면 빛 한 줄이 된다. */
function shutter(context: CanvasRenderingContext2D, lid: number, width: number): void {
	const edge = LENS * lid;
	const chord = (y: number) => Math.sqrt(Math.max(0, LENS ** 2 - y ** 2)) * width;
	for (const sign of [-1, 1]) {
		for (let y = LENS - 1; y > edge + 2; y -= 4) {
			const half = chord(y);
			line(context, { x: -half, y: sign * y }, { x: half, y: sign * y }, 1.4, 0.13);
		}
		const half = chord(edge);
		const y = sign * edge;
		line(context, { x: -half, y }, { x: half, y }, 5, 0.08);
		line(context, { x: -half, y }, { x: half, y }, 1.6, 0.9);
	}
}

/** 네모 픽셀로 꽉 찬 동그란 눈동자: 세로 동공, 흰 빛 반사. 칸마다 조금씩 깜박인다. */
function pupil(context: CanvasRenderingContext2D, radius: number, alpha: number, spin: number): void {
	const light = context.createRadialGradient(0, 0, radius * 0.6, 0, 0, radius * 2.4);
	light.addColorStop(0, `rgb(${COBALT} / ${0.5 * alpha})`);
	light.addColorStop(1, `rgb(${COBALT} / 0)`);
	context.fillStyle = light;
	context.fillRect(-radius * 2.4, -radius * 2.4, radius * 4.8, radius * 4.8);
	const cell = 3.4;
	const half = Math.ceil(radius / cell);
	for (let row = -half; row <= half; row++)
		for (let column = -half; column <= half; column++) {
			const [x, y] = [column * cell, row * cell];
			const far = Math.hypot(x, y);
			if (far > radius) continue;
			// 눈동자보다 어두운 세로 동공은 칸을 비워 만든다
			if ((x / (radius * 0.16)) ** 2 + ((y - radius * 0.08) / (radius * 0.55)) ** 2 < 1) continue;
			const isShine = Math.abs(x + radius * 0.42) < cell && Math.abs(y + radius * 0.3) < cell * 1.6;
			const flicker = 0.1 * Math.sin(spin * 2 + noise(row * 31 + column) * TURN);
			context.fillStyle = isShine
				? `rgb(${WHITE} / ${alpha})`
				: `rgb(${COBALT} / ${alpha * (1 - 0.35 * (far / radius) + flicker)})`;
			context.fillRect((column - 0.5) * cell + 0.3, (row - 0.5) * cell + 0.3, cell - 0.6, cell - 0.6);
		}
}

/** 고리를 따라 놓인 네모 조각들. step은 조각 사이의 각도이고, 그중 일부는 틈이다. */
function blocks(
	context: CanvasRenderingContext2D,
	part: { radius: number; width: number; from: number; count: number; step: number; alpha: number; color?: string },
): void {
	const { radius, width, from, count, step, alpha, color } = part;
	for (let index = 0; index < count; index++)
		ring(context, radius, width, alpha, color, from + index * step, from + (index + 0.72) * step);
}

/** 자리마다 늘 같은 0~1. */
function noise(seed: number): number {
	const value = Math.sin(seed * 12.9898) * 43758.5453;
	return value - Math.floor(value);
}

function line(context: CanvasRenderingContext2D, from: Point, to: Point, width: number, alpha: number): void {
	context.beginPath();
	context.moveTo(from.x, from.y);
	context.lineTo(to.x, to.y);
	context.lineWidth = width;
	context.strokeStyle = `rgb(${WHITE} / ${alpha})`;
	context.stroke();
}

function ring(
	context: CanvasRenderingContext2D,
	radius: number,
	width: number,
	alpha: number,
	color: string = WHITE,
	from: number = 0,
	to: number = TURN,
): void {
	context.beginPath();
	context.arc(0, 0, radius, from, to);
	context.lineWidth = width;
	context.strokeStyle = `rgb(${color} / ${alpha})`;
	context.stroke();
}

function clamp(value: number): number {
	return Math.min(1, Math.max(0, value));
}

function easeInOut(value: number): number {
	return value < 0.5 ? 2 * value * value : 1 - (2 - 2 * value) ** 2 / 2;
}

function easeOut(value: number): number {
	return 1 - (1 - value) ** 3;
}
