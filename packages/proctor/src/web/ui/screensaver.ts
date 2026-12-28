/// <reference lib="dom" />
// 화면 보호기: 가운데의 Proctor 눈(eye.ts). 화면을 처음 열 때 한 번, 그리고 설정한 시간 동안 아무것도 하지 않으면 뜬다.

import { createElement as h, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { t } from "../../language.ts";
import { CLOSE_MS, drawEye } from "./eye.ts";

/** 처음 열 때는 스스로 걷히고, 가만히 있어 뜬 것은 마우스만 움직여도 걷힌다. */
type Mode = "intro" | "idle" | "preview";

const INTRO_MS = 4200;
/** 눈을 다 감은 뒤 화면이 흐려지는 시간. styles.css의 .screensaver.leaving과 같다 */
const FADE_MS = 400;
/** 걷으려고 누른 한글이 적던 칸에 들어가지 않을 만큼 뒤에 */
const REFOCUS_MS = 50;
const CHECK_MS = 1000;
/** 책상이 흔들린 정도의 움직임으로는 걷히지 않게 */
const MOVE_PX = 8;
/** 같은 탭을 새로고침하거나 코드가 적용될 때는 처음 화면을 다시 보이지 않으려고 */
const INTRO_KEY = "proctor-intro-shown";
const ACTIVITY = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "focus"];

/** 지금 뜰 때인가. minutes 0은 끔. */
export function isIdle(minutes: number, lastActive: number, now: number): boolean {
	return minutes > 0 && now - lastActive >= minutes * 60_000;
}

/**
 * minutes는 가만히 둘 시간(0 = 끔, 처음 화면도 없음), working은 Proctor가 일하는 중인가,
 * asking은 연구원님의 답을 기다리는 것이 있는가 (가리지 않는다). preview가 늘면 바로 보인다.
 */
export function Screensaver(props: { minutes: number; working: boolean; asking: boolean; preview: number }): ReactNode {
	const { minutes, asking, preview } = props;
	const [mode, setMode] = useState<Mode | undefined>(() =>
		minutes > 0 && sessionStorage.getItem(INTRO_KEY) === null ? "intro" : undefined,
	);
	useEffect(() => sessionStorage.setItem(INTRO_KEY, "yes"), []);
	useEffect(() => {
		if (preview > 0) setMode("preview");
	}, [preview]);
	useEffect(() => {
		if (mode !== undefined || asking) return;
		let last = Date.now();
		const active = () => {
			last = Date.now();
		};
		for (const name of ACTIVITY) window.addEventListener(name, active, { capture: true, passive: true });
		const timer = setInterval(() => {
			// 보이지 않는 탭에서는 세지 않는다. 돌아오자마자 눈이 가리지 않게
			if (document.hidden) active();
			else if (isIdle(minutes, last, Date.now())) setMode("idle");
		}, CHECK_MS);
		return () => {
			clearInterval(timer);
			for (const name of ACTIVITY) window.removeEventListener(name, active, { capture: true });
		};
	}, [mode, minutes, asking]);
	const close = useCallback(() => setMode(undefined), []);
	return mode === undefined ? null : h(EyeScreen, { mode, working: props.working, asking, onClose: close });
}

function EyeScreen(props: { mode: Mode; working: boolean; asking: boolean; onClose: () => void }): ReactNode {
	const { mode, asking, onClose } = props;
	const canvas = useRef<HTMLCanvasElement>(null);
	const [leaving, setLeaving] = useState(false);
	const now = useRef({ working: props.working, leaving });
	useEffect(() => {
		now.current = { working: props.working, leaving };
	}, [props.working, leaving]);
	useEffect(() => {
		if (canvas.current === null) return;
		return drawEye(canvas.current, {
			isWorking: () => now.current.working,
			isLeaving: () => now.current.leaving,
		});
	}, []);
	useEffect(() => {
		if (asking) setLeaving(true);
	}, [asking]);
	useEffect(() => {
		if (!leaving) return;
		const timer = setTimeout(onClose, CLOSE_MS + FADE_MS);
		return () => clearTimeout(timer);
	}, [leaving, onClose]);
	useEffect(() => {
		// 눈을 감는 동안은 기다리지 않고 바로 일할 수 있게 칸을 돌려준다
		if (leaving) return;
		// 걷으려고 누른 키가 적던 칸에 들어가지 않게 (한글 입력기의 키는 preventDefault로 막지 못한다)
		const field = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		field?.blur();
		return () => void setTimeout(() => field?.focus({ preventScroll: true }), REFOCUS_MS);
	}, [leaving]);
	useEffect(() => {
		if (leaving) return;
		const leave = () => setLeaving(true);
		const onKey = (event: KeyboardEvent) => {
			leave();
			// 새로고침 같은 브라우저의 단축키는 그대로 둔다
			if (event.ctrlKey || event.metaKey || event.altKey || /^F\d+$/.test(event.key)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		let start: { x: number; y: number } | undefined;
		const onMove = (event: PointerEvent) => {
			start ??= { x: event.clientX, y: event.clientY };
			if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVE_PX) leave();
		};
		window.addEventListener("keydown", onKey, { capture: true });
		if (mode === "idle") window.addEventListener("pointermove", onMove);
		const timer = mode === "intro" ? setTimeout(leave, INTRO_MS) : undefined;
		return () => {
			window.removeEventListener("keydown", onKey, { capture: true });
			window.removeEventListener("pointermove", onMove);
			clearTimeout(timer);
		};
	}, [mode, leaving]);
	return h(
		"div",
		{
			className: leaving ? "screensaver leaving" : "screensaver",
			role: "img",
			"aria-label": t`Proctor 화면 보호기. 아무 키나 누르면 걷힙니다`,
			onClick: () => setLeaving(true),
			onWheel: () => setLeaving(true),
		},
		h("canvas", { ref: canvas }),
		h("div", { className: "wordmark" }, "Proctor"),
	);
}
