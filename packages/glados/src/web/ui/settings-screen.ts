/// <reference lib="dom" />
// 설정 화면 (docs/design.md 8-2): 모델·볼트·작업 기록·공유 서버·접속의 지금 상태. 고치지는 못하고, 바꿀 자리를 알려 준다.
import { createElement as h, type ReactNode, useEffect, useState } from "react";
import type { SettingsView } from "../settings.ts";
import { type EngineStatus, fetchSettings } from "./api.ts";

const ENGINE: Record<EngineStatus["state"], string> = {
	ready: "켜짐",
	starting: "켜는 중",
	off: "꺼짐",
	failed: "켜지 못함",
};

/** 설정 화면. */
export function SettingsScreen(props: { engine: EngineStatus }): ReactNode {
	const [settings, setSettings] = useState<SettingsView | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	useEffect(() => {
		fetchSettings()
			.then(setSettings)
			.catch((reason: unknown) => setError(String(reason)));
	}, []);
	if (error !== undefined) return h("p", { className: "notice error" }, `설정을 읽지 못했습니다: ${error}`);
	if (settings === undefined) return h("p", { className: "faint" }, "읽는 중");
	const { vault, homes, sharedServers, hosts } = settings;
	return h(
		"div",
		null,
		h("h1", null, "설정"),
		h(
			"p",
			{ className: "summary" },
			"지금 상태입니다. 바꾸려면 아래 이름의 환경 변수나 옵션을 고치고 GLaDOS를 다시 켭니다.",
		),
		h(
			Group,
			{ title: "모델", change: "--model" },
			h(Line, { name: settings.model ?? "GLaDOS 기본 모델", state: ENGINE[props.engine.state] }),
			props.engine.message === undefined ? null : h("p", { className: "notice error" }, props.engine.message),
		),
		h(
			Group,
			{ title: "볼트", change: "GLADOS_VAULT" },
			vault === undefined ? h(Line, { name: "정하지 않음", state: "" }) : h(FolderLine, vault),
		),
		h(
			Group,
			{ title: "작업 기록을 읽는 홈 폴더", change: "GLADOS_OTHER_HOMES" },
			...homes.map((home) => h(FolderLine, { key: home.path, ...home })),
		),
		h(
			Group,
			{ title: "매일 모으기", change: "--no-daily" },
			h(Line, { name: "매일 23:50, 켤 때 지난 30일", state: settings.daily ? "켜짐" : "꺼짐" }),
		),
		h(
			Group,
			{ title: "GitHub (읽기만)", change: "GLADOS_GITHUB_TOKEN" },
			h(Line, {
				name: "10분마다, _project.md의 github: 저장소",
				state: settings.githubSent === undefined ? "꺼짐" : `켜짐 · 켠 뒤 ${settings.githubSent}번 보냄`,
			}),
		),
		h(
			Group,
			{ title: "공유 서버 규칙", change: "GLADOS_SHARED_SERVERS" },
			sharedServers.length === 0
				? h("p", { className: "notice warning" }, "서버 이름이 없어 규칙이 걸리지 않습니다.")
				: null,
			...sharedServers.map((name) => h(Line, { key: name, name, state: "규칙 켜짐" })),
		),
		h(
			Group,
			{ title: "화면을 열 수 있는 주소", change: "GLADOS_WEB_HOSTS" },
			...hosts.map((host) => h(Line, { key: host, name: host, state: "" })),
		),
	);
}

function Group(props: { title: string; change: string; children?: ReactNode }): ReactNode {
	return h(
		"section",
		{ className: "section" },
		h("h2", null, props.title),
		props.children,
		h("p", { className: "faint small" }, "바꾸는 곳: ", h("code", null, props.change)),
	);
}

function Line(props: { name: string; state: string }): ReactNode {
	return h(
		"div",
		{ className: "row" },
		h("span", { className: "title path" }, props.name),
		h("span", { className: "grow" }),
		h("span", { className: "faint small" }, props.state),
	);
}

function FolderLine(props: { path: string; reachable: boolean }): ReactNode {
	return h(Line, { name: props.path, state: props.reachable ? "보임" : "보이지 않음" });
}
