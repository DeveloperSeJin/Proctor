/// <reference lib="dom" />
// 왼쪽 메뉴 접기: 메뉴 위의 단추나 Ctrl+B(맥은 ⌘B). 접은 것은 이 브라우저가 기억한다.

import { createElement as h, type ReactNode, useCallback, useEffect, useState } from "react";
import { t } from "../../language.ts";

const KEY = "proctor-sidebar-closed";

/** 메뉴가 펴져 있는가와, 바꾸는 함수. */
export function useSidebar(): { open: boolean; toggle: () => void } {
	const [open, setOpen] = useState(() => localStorage.getItem(KEY) === null);
	const toggle = useCallback(() => setOpen((now) => !now), []);
	useEffect(() => {
		if (open) localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, "yes");
	}, [open]);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			// 한글 자판에서는 key가 "ㅠ"라 자리(code)로 본다
			if (event.code !== "KeyB" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
			event.preventDefault();
			if (!event.repeat) toggle();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [toggle]);
	return { open, toggle };
}

/** 메뉴를 접고 펴는 단추. 접은 뒤에도 남는다. */
export function SidebarToggle(props: { open: boolean; onToggle: () => void }): ReactNode {
	const label = props.open ? t`메뉴 접기` : t`메뉴 펴기`;
	return h(
		"button",
		{
			type: "button",
			className: "sidebar-toggle",
			"aria-label": label,
			"aria-expanded": props.open,
			"aria-controls": "sidebar",
			title: `${label} (Ctrl+B)`,
			onClick: props.onToggle,
		},
		h(
			"svg",
			{ viewBox: "0 0 24 24", "aria-hidden": true },
			h("rect", { x: 3.5, y: 5, width: 17, height: 14, rx: 2.5 }),
			h("path", { d: "M9.5 5v14" }),
		),
	);
}
