/// <reference lib="dom" />
// 화면 안에서 칸이 열리고 닫히는 움직임. state가 바뀌면 새로 생긴 것은 나타나고, 없어진 것은 흐려지고,
// 남은 것은 새 자리로 미끄러지고, 이 칸의 높이도 함께 바뀌어 아래 글이 튀지 않는다. 화면이 통째로 넘어가는 것은 screen-move.ts.
import { Component, createRef, createElement as h, type ReactNode } from "react";

// 모두 같은 시간과 빠르기여야 높이와 자리가 어긋나지 않는다
const TIMING = { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
const LEAVE_MS = 140;

interface UnfoldProps {
	/** 요소 이름 (기본 div) */
	as?: "div" | "section";
	className?: string;
	/** 이 칸으로 내려갈 때 찾는 이름 */
	id?: string;
	/** 이것이 바뀔 때만 움직인다. 1분마다 다시 읽는 것 등에는 움직이지 않게 */
	state: string | number | boolean;
	children?: ReactNode;
}

interface Place {
	top: number;
	left: number;
	width: number;
	height: number;
}

/** 바뀌기 바로 앞의 모습. */
interface Before {
	height: number;
	places: Map<HTMLElement, Place>;
}

export class Unfold extends Component<UnfoldProps> {
	box = createRef<HTMLElement>();
	running: Animation[] = [];
	leaving: HTMLElement[] = [];

	getSnapshotBeforeUpdate(previous: UnfoldProps): Before | null {
		const box = this.box.current;
		if (box === null || previous.state === this.props.state) return null;
		return { height: box.getBoundingClientRect().height, places: placesIn(box, this.leaving) };
	}

	componentDidUpdate(_previous: UnfoldProps, _state: unknown, before: Before | null): void {
		if (before === null) return;
		this.stop();
		if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) schedule(this, before);
	}

	/** 도는 움직임을 그만두고 끝 모습으로. */
	stop(): void {
		for (const animation of this.running) animation.cancel();
		for (const gone of this.leaving) gone.remove();
		this.running = [];
		this.leaving = [];
		this.box.current?.classList.remove("unfolding", "with-leaving");
	}

	play(before: Before, after: Before): void {
		const box = this.box.current;
		if (box === null) return;
		if (Math.abs(before.height - after.height) > 1) {
			box.classList.add("unfolding");
			this.running.push(box.animate({ height: [`${before.height}px`, `${after.height}px`] }, TIMING));
		}
		for (const [child, place] of after.places) {
			const old = before.places.get(child);
			if (old === undefined)
				this.running.push(child.animate({ opacity: [0, 1], translate: ["0 -6px", "0 0"] }, TIMING));
			else if (Math.abs(old.top - place.top) > 1)
				this.running.push(child.animate({ translate: [`0 ${old.top - place.top}px`, "0 0"] }, TIMING));
		}
		for (const [child, place] of before.places) if (!child.isConnected) this.leave(box, child, place);
		const { running } = this;
		Promise.all(running.map((animation) => animation.finished)).then(
			() => {
				if (this.running === running) this.stop();
			},
			// 그사이 또 바뀌면 앞의 움직임은 거둔다. 오류가 아니다
			() => {},
		);
	}

	/** React가 뗀 요소를 있던 자리에 잠깐 다시 두고 흐려지게 한다. */
	leave(box: HTMLElement, child: HTMLElement, place: Place): void {
		child.inert = true;
		child.setAttribute("aria-hidden", "true");
		Object.assign(child.style, {
			position: "absolute",
			inset: "auto",
			top: `${place.top}px`,
			left: `${place.left}px`,
			width: `${place.width}px`,
			height: `${place.height}px`,
			margin: "0",
			pointerEvents: "none",
		});
		box.classList.add("with-leaving");
		box.append(child);
		this.leaving.push(child);
		this.running.push(child.animate({ opacity: [1, 0] }, { duration: LEAVE_MS, fill: "forwards" }));
	}

	render(): ReactNode {
		const { as = "div", className, id, children } = this.props;
		return h(as, { className, id, tabIndex: id === undefined ? undefined : -1, ref: this.box }, children);
	}
}

/** 바로 아래 요소들의 자리 (box 안쪽 기준). 사라지는 중인 것은 뺀다. */
function placesIn(box: HTMLElement, leaving: HTMLElement[]): Map<HTMLElement, Place> {
	const origin = box.getBoundingClientRect();
	const places = new Map<HTMLElement, Place>();
	for (const child of box.children) {
		if (!(child instanceof HTMLElement) || leaving.includes(child)) continue;
		const { top, left, width, height } = child.getBoundingClientRect();
		places.set(child, {
			top: top - origin.top - box.clientTop,
			left: left - origin.left - box.clientLeft,
			width,
			height,
		});
	}
	return places;
}

let waiting: { unfold: Unfold; before: Before }[] = [];

/** 칸 안의 칸이 함께 바뀌면, 하나라도 움직이기 전에 모두의 끝 모습을 먼저 잰다. 화면에 그려지기 전에 돈다. */
function schedule(unfold: Unfold, before: Before): void {
	waiting.push({ unfold, before });
	if (waiting.length > 1) return;
	queueMicrotask(() => {
		const jobs = waiting;
		waiting = [];
		const measured = jobs.map((job) => {
			const box = job.unfold.box.current;
			return box === null
				? undefined
				: { ...job, after: { height: box.getBoundingClientRect().height, places: placesIn(box, []) } };
		});
		for (const job of measured) job?.unfold.play(job.before, job.after);
	});
}
