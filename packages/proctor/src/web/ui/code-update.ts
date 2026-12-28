/// <reference lib="dom" />
// Proctor 코드가 바뀌면 화면을 스스로 새로 연다. 적던 글이나 대화가 사라질 수 있으면 멋대로 하지 않고 단추로 알린다.

import { createElement as h, type ReactNode, useEffect, useState } from "react";
import { t } from "../../language.ts";
import type { CodeEvent } from "../code-watch.ts";
import { applyCode } from "./api.ts";
import { hasDrafts } from "./note-save.ts";

const CHECK_MS = 1000;

/** code는 서버가 마지막으로 알린 것, hasChat은 화면에 대화가 있는가. */
export function CodeUpdate(props: { code: CodeEvent | undefined; hasChat: boolean }): ReactNode {
	const { code, hasChat } = props;
	// 이 화면이 열릴 때의 코드
	const [opened, setOpened] = useState<string | undefined>(undefined);
	const [applying, setApplying] = useState(false);
	useEffect(() => {
		if (code !== undefined) setOpened((known) => known ?? code.version);
	}, [code]);
	const isOld = code !== undefined && opened !== undefined && code.version !== opened;
	useEffect(() => {
		if (!isOld) return;
		const reload = () => {
			if (applying || (!hasChat && !isTyping() && !hasDrafts())) location.reload();
		};
		reload();
		const timer = setInterval(reload, CHECK_MS);
		return () => clearInterval(timer);
	}, [isOld, hasChat, applying]);
	if (!isOld && code?.waiting !== true) return null;
	return h(
		"div",
		{ className: "update", role: "status" },
		h(
			"p",
			null,
			applying
				? t`적용하는 중입니다. 도는 일이 있으면 끝난 뒤에 적용합니다.`
				: t`Proctor가 새로 바뀌었습니다. 적용하면 지금 대화와 저장하지 않은 글이 화면에서 사라집니다.`,
		),
		applying
			? null
			: h(
					"button",
					{
						type: "button",
						className: "secondary",
						onClick: () => {
							setApplying(true);
							if (!isOld) applyCode().catch(() => setApplying(false));
						},
					},
					t`적용`,
				),
	);
}

/** 적고 있는 글이 있는가: 글이 든 여러 줄 칸(보낼 말, 열어 둔 연구노트)이나, 지금 적는 칸. */
function isTyping(): boolean {
	return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input")].some(
		(field) => field.value !== "" && (field instanceof HTMLTextAreaElement || field === document.activeElement),
	);
}
