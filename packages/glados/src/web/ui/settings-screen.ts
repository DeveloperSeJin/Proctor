/// <reference lib="dom" />
// 설정 화면 (docs/design.md 8-2): 모델·볼트·작업 기록·서버·접속. 저장하면 다시 켜지 않아도 바로 적용된다.
import { createElement as h, type ReactNode, useEffect, useState } from "react";
import type { Settings } from "../../settings-file.ts";
import type { SettingsView } from "../settings.ts";
import { type EngineStatus, fetchSettings, saveSettings } from "./api.ts";

const ENGINE: Record<EngineStatus["state"], string> = {
	ready: "켜짐",
	starting: "켜는 중",
	off: "꺼짐",
	failed: "켜지 못함",
};

type Change = { target: { value: string } };

/** 설정 화면. */
export function SettingsScreen(props: { engine: EngineStatus }): ReactNode {
	const [view, setView] = useState<SettingsView | undefined>(undefined);
	const [draft, setDraft] = useState<Settings | undefined>(undefined);
	const [message, setMessage] = useState<{ level: "info" | "error"; text: string } | undefined>(undefined);
	const [busy, setBusy] = useState(false);
	const load = async () => {
		const next = await fetchSettings();
		setView(next);
		setDraft(next.settings);
	};
	useEffect(() => {
		load().catch((reason: unknown) => setMessage({ level: "error", text: `설정을 읽지 못했습니다: ${reason}` }));
	}, []);
	const note = message === undefined ? null : h("p", { className: `notice ${message.level}` }, message.text);
	if (view === undefined || draft === undefined) return note ?? h("p", { className: "faint" }, "읽는 중");

	const change = (part: Partial<Settings>) => {
		setDraft({ ...draft, ...part });
		setMessage(undefined);
	};
	const save = async () => {
		setBusy(true);
		try {
			await saveSettings(draft);
			await load();
			setMessage({ level: "info", text: "저장했습니다. 바로 적용됩니다." });
		} catch (reason) {
			setMessage({ level: "error", text: reason instanceof Error ? reason.message : String(reason) });
		}
		setBusy(false);
	};
	const changed = JSON.stringify(draft) !== JSON.stringify(view.settings);
	const { settings } = view;
	const models = [...new Set([...view.models, settings.model])].filter((model) => model !== "");
	return h(
		"form",
		{
			className: "settings",
			onSubmit: (event: { preventDefault: () => void }) => {
				event.preventDefault();
				if (changed && !busy) void save();
			},
		},
		h("h1", null, "설정"),
		h("p", { className: "summary" }, "고치고 저장하면 바로 적용됩니다. 환경 변수보다 여기서 저장한 것이 먼저입니다."),
		h(
			Field,
			{ title: "모델", state: ENGINE[props.engine.state] },
			h(
				"select",
				{
					"aria-label": "모델",
					value: draft.model,
					onChange: (event: Change) => change({ model: event.target.value }),
				},
				h("option", { value: "" }, "GLaDOS 기본 모델"),
				...models.map((model) => h("option", { key: model, value: model }, model)),
			),
			props.engine.message === undefined ? null : h("p", { className: "notice error" }, props.engine.message),
		),
		h(
			Field,
			{ title: "볼트", state: settings.vault === "" ? "정하지 않음" : shown(view.vaultReachable) },
			h("input", {
				className: "mono",
				"aria-label": "볼트",
				value: draft.vault,
				placeholder: "Obsidian 볼트 폴더의 전체 경로",
				onChange: (event: Change) => change({ vault: event.target.value }),
			}),
		),
		h(
			Field,
			{ title: "작업 기록을 읽는 홈 폴더", state: "" },
			...view.homes.map((home) =>
				h("p", { key: home.path, className: "faint small" }, `${home.path} · ${shown(home.reachable)}`),
			),
			h(ListInput, {
				label: "더 읽을 홈 폴더",
				hint: "더 읽을 홈 폴더를 한 줄에 하나씩. WSL은 \\\\wsl.localhost\\<배포판>\\home\\<이름>",
				value: draft.otherHomes,
				onChange: (otherHomes) => change({ otherHomes }),
			}),
		),
		h(
			Field,
			{ title: "매일 모으기", state: "" },
			h(
				"label",
				{ className: "check" },
				h("input", {
					type: "checkbox",
					checked: draft.daily,
					onChange: (event: { target: { checked: boolean } }) => change({ daily: event.target.checked }),
				}),
				"매일 23:50과 켤 때(지난 30일), 볼트에 작업 기록을 씁니다",
			),
		),
		h(
			Field,
			{ title: "기록을 읽어 올 서버", state: "" },
			h(ListInput, {
				label: "기록을 읽어 올 서버",
				hint: "ssh 별칭을 한 줄에 하나씩. 10분마다 접속해 실험 기록과 AI 세션을 읽기만 합니다. 매일 모으기가 켜져 있어야 합니다.",
				value: draft.agentServers,
				onChange: (agentServers) => change({ agentServers }),
			}),
		),
		h(
			Field,
			{ title: "공유 서버 규칙", state: "" },
			h(ListInput, {
				label: "규칙을 거는 공유 서버",
				hint: "ssh 별칭을 한 줄에 하나씩. 여기 없는 서버로 가는 명령은 규칙으로 막지 않습니다.",
				value: draft.sharedServers,
				onChange: (sharedServers) => change({ sharedServers }),
			}),
		),
		h(
			Field,
			{ title: "화면을 열 수 있는 주소", state: "" },
			h("p", { className: "faint small" }, `${view.localHosts.join(", ")} · 늘 열림`),
			h(ListInput, {
				label: "더 열 수 있는 주소",
				hint: "Tailscale serve 이름처럼 더할 주소를 한 줄에 하나씩.",
				value: draft.webHosts,
				onChange: (webHosts) => change({ webHosts }),
			}),
		),
		h(
			Field,
			{
				title: "GitHub (읽기만)",
				state: view.githubSent === undefined ? "꺼짐" : `켜짐 · 켠 뒤 ${view.githubSent}번 보냄`,
			},
			h(
				"p",
				{ className: "faint small" },
				"토큰은 파일에 저장하지 않으려고 여기서 받지 않습니다. 환경 변수 ",
				h("code", null, "GLADOS_GITHUB_TOKEN"),
				"에 넣고 GLaDOS를 다시 켭니다.",
			),
		),
		h(
			"div",
			{ className: "row save" },
			h("button", { type: "submit", className: "secondary", disabled: !changed || busy }, "저장"),
			note,
		),
	);
}

function shown(reachable: boolean): string {
	return reachable ? "보임" : "보이지 않음";
}

function Field(props: { title: string; state: string; children?: ReactNode }): ReactNode {
	return h(
		"section",
		{ className: "section" },
		h(
			"div",
			{ className: "row" },
			h("h2", null, props.title),
			h("span", { className: "grow" }),
			h("span", { className: "faint small" }, props.state),
		),
		props.children,
	);
}

/** 한 줄에 하나씩 적는 칸. 빈 줄은 저장할 때 서버가 뺀다. */
function ListInput(props: {
	label: string;
	hint: string;
	value: string[];
	onChange: (value: string[]) => void;
}): ReactNode {
	return h(
		"div",
		null,
		h("textarea", {
			className: "mono",
			"aria-label": props.label,
			rows: Math.max(1, props.value.length),
			value: props.value.join("\n"),
			onChange: (event: Change) => props.onChange(event.target.value === "" ? [] : event.target.value.split("\n")),
		}),
		h("p", { className: "faint small" }, props.hint),
	);
}
