/// <reference lib="dom" />
// 화면이 넘어가는 움직임: 앞 화면이 흐려지며 비키고 새 화면이 짧게 밀려 들어온다. 메뉴와 입력창은 제자리에 있다.
// 모양과 시간은 styles.css의 "화면 넘어가기", 어느 쪽으로 움직일지는 여기서 정한다.
import { flushSync } from "react-dom";
import { type Route, TABS } from "./route.ts";

/** forward = 오른쪽에서 들어옴, back = 왼쪽에서, switch = 제자리에서 바뀜. */
export type ScreenMove = "forward" | "back" | "switch";

/** 노트나 볼트의 글을 연 화면은 그것을 연 화면보다 한 칸 안쪽이다. */
function depth(route: Route): number {
	if (route.kind === "document") return 1;
	return route.kind === "project" && (route.note !== undefined || route.newNote === true) ? 1 : 0;
}

/** from에서 to로 갈 때의 움직임. 같은 화면이면(검색어만 바뀜 등) 없다. */
export function screenMove(from: Route, to: Route): ScreenMove | undefined {
	const deeper = depth(to) - depth(from);
	if (deeper !== 0) return deeper > 0 ? "forward" : "back";
	if (from.kind !== to.kind) return "switch";
	if (from.kind !== "project" || to.kind !== "project") return undefined;
	if (from.name !== to.name) return "switch";
	const step = TABS.indexOf(to.tab) - TABS.indexOf(from.tab);
	if (step === 0) return undefined;
	return step > 0 ? "forward" : "back";
}

/** change로 화면을 바꾸며 움직임을 보인다. 브라우저가 못 하거나 모션 줄이기 설정이면 그냥 바꾼다. */
export function moveScreen(move: ScreenMove | undefined, change: () => void): void {
	const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	if (move === undefined || still || document.startViewTransition === undefined) {
		change();
		return;
	}
	document.documentElement.dataset.move = move;
	const transition = document.startViewTransition(() => flushSync(change));
	// 빨리 이어서 넘기면 앞의 움직임은 건너뛰고 ready가 거절된다. 화면은 바뀌므로 오류가 아니다
	transition.ready.catch(() => {});
}
