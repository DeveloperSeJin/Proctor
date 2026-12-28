/// <reference lib="dom" />
// 설정 화면 (docs/design.md 8-2): 모델·볼트·작업 기록·서버·접속. 저장하면 다시 켜지 않아도 바로 적용된다.

import { createElement as h, type ReactNode, useEffect, useState } from "react";
import { LANGUAGES, type Language, languageFrom, say, setLanguage, t } from "../../language.ts";
import { MAX_SCREENSAVER_MINUTES } from "../../screensaver-minutes.ts";
import type { Settings } from "../../settings-file.ts";
import type { SettingsView } from "../settings.ts";
import { type EngineStatus, fetchSettings, saveSettings } from "./api.ts";

const ENGINE: Record<EngineStatus["state"], string> = {
	ready: "켜짐",
	starting: "켜는 중",
	off: "꺼짐",
	failed: "켜지 못함",
};

const LANGUAGE_NAME: Record<Language, string> = { ko: "한국어", en: "English" };

type Change = { target: { value: string } };

type ListField = "otherHomes" | "agentServers" | "sharedServers" | "webHosts";
const NOTHING_TYPED: Record<ListField, string> = { otherHomes: "", agentServers: "", sharedServers: "", webHosts: "" };

/** 설정 화면. */
export function SettingsScreen(props: { engine: EngineStatus; onShowSaver: () => void }): ReactNode {
	const [view, setView] = useState<SettingsView | undefined>(undefined);
	const [draft, setDraft] = useState<Settings | undefined>(undefined);
	// 추가 칸에 적고 있는 글. [추가]를 누르지 않고 저장해도 함께 저장한다
	const [typed, setTyped] = useState(NOTHING_TYPED);
	const [message, setMessage] = useState<{ level: "info" | "error"; text: string } | undefined>(undefined);
	const [busy, setBusy] = useState(false);
	const load = async () => {
		const next = await fetchSettings();
		setView(next);
		setDraft(next.settings);
		setTyped(NOTHING_TYPED);
	};
	useEffect(() => {
		load().catch((reason: unknown) => setMessage({ level: "error", text: t`설정을 읽지 못했습니다: ${reason}` }));
	}, []);
	const note = message === undefined ? null : h("p", { className: `notice ${message.level}` }, message.text);
	if (view === undefined || draft === undefined) return note ?? h("p", { className: "faint" }, t`읽는 중`);

	const change = (part: Partial<Settings>) => {
		setDraft({ ...draft, ...part });
		setMessage(undefined);
	};
	const withTyped = (field: ListField): string[] => {
		const item = typed[field].trim();
		return item === "" || draft[field].includes(item) ? draft[field] : [...draft[field], item];
	};
	const next: Settings = {
		...draft,
		otherHomes: withTyped("otherHomes"),
		agentServers: withTyped("agentServers"),
		sharedServers: withTyped("sharedServers"),
		webHosts: withTyped("webHosts"),
	};
	const list = (field: ListField, texts: { label: string; example: string; hint: string }) =>
		h(ItemList, {
			...texts,
			items: draft[field].map((name) => ({
				name,
				state: !view.settings[field].includes(name)
					? t`저장 전`
					: field === "otherHomes"
						? shown(view.homes.some((home) => home.path === name && home.reachable))
						: "",
			})),
			typed: typed[field],
			onType: (text) => {
				setTyped({ ...typed, [field]: text });
				setMessage(undefined);
			},
			onAdd: () => {
				change({ [field]: withTyped(field) });
				setTyped({ ...typed, [field]: "" });
			},
			onRemove: (name) => change({ [field]: draft[field].filter((item) => item !== name) }),
		});
	const save = async () => {
		setBusy(true);
		try {
			await saveSettings(next);
			// 서버가 알려 주기를 기다리지 않는다: 아래 "저장했습니다"부터 새 언어로
			setLanguage(next.language);
			await load();
			setMessage({ level: "info", text: t`저장했습니다. 바로 적용됩니다.` });
		} catch (reason) {
			setMessage({ level: "error", text: reason instanceof Error ? reason.message : String(reason) });
		}
		setBusy(false);
	};
	const changed = JSON.stringify(next) !== JSON.stringify(view.settings);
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
		h("h1", null, t`설정`),
		h(
			"p",
			{ className: "summary" },
			t`고치고 저장하면 바로 적용됩니다. 환경 변수보다 여기서 저장한 것이 먼저입니다.`,
		),
		h(
			Field,
			// 읽지 못하는 언어로 바꿨어도 찾을 수 있게 두 언어로 적는다
			{ title: "언어 · Language", state: "" },
			h(
				"select",
				{
					"aria-label": "언어 · Language",
					value: draft.language,
					onChange: (event: Change) => change({ language: languageFrom(event.target.value) }),
				},
				...LANGUAGES.map((name) => h("option", { key: name, value: name }, LANGUAGE_NAME[name])),
			),
			h("p", { className: "faint small" }, t`화면 글의 언어입니다. 볼트에 쓰는 작업 기록은 한국어 그대로입니다.`),
		),
		h(
			Field,
			{ title: t`모델`, state: say(ENGINE[props.engine.state]) },
			h(
				"select",
				{
					"aria-label": t`모델`,
					value: draft.model,
					onChange: (event: Change) => change({ model: event.target.value }),
				},
				h("option", { value: "" }, t`Proctor 기본 모델`),
				...models.map((model) => h("option", { key: model, value: model }, model)),
			),
			props.engine.message === undefined ? null : h("p", { className: "notice error" }, props.engine.message),
		),
		h(
			Field,
			{
				title: t`화면 보호기`,
				state: settings.screensaverMinutes === 0 ? t`꺼짐` : t`${settings.screensaverMinutes}분`,
			},
			h(
				"div",
				{ className: "add" },
				h("input", {
					type: "number",
					min: 0,
					max: MAX_SCREENSAVER_MINUTES,
					step: 1,
					required: true,
					"aria-label": t`화면 보호기가 뜨기까지의 분`,
					value: Number.isNaN(draft.screensaverMinutes) ? "" : draft.screensaverMinutes,
					// 다 지운 칸은 0(끔)이 아니라 빈 칸으로 둔다
					onChange: (event: Change) => change({ screensaverMinutes: Number.parseInt(event.target.value, 10) }),
				}),
				h("button", { type: "button", className: "secondary", onClick: props.onShowSaver }, t`지금 보기`),
			),
			h(
				"p",
				{ className: "faint small" },
				t`이만큼(분) 아무것도 하지 않으면 뜹니다. Proctor를 처음 열 때도 잠깐 뜹니다. 0이면 둘 다 끕니다.`,
			),
		),
		h(
			Field,
			{ title: t`볼트`, state: settings.vault === "" ? t`정하지 않음` : shown(view.vaultReachable) },
			h("input", {
				className: "mono",
				"aria-label": t`볼트`,
				value: draft.vault,
				placeholder: t`Obsidian 볼트 폴더의 전체 경로`,
				onChange: (event: Change) => change({ vault: event.target.value }),
			}),
		),
		h(
			Field,
			{ title: t`작업 기록을 읽는 홈 폴더`, state: "" },
			...view.homes
				.slice(0, 1)
				.map((home) => h("p", { key: home.path, className: "faint small" }, t`${home.path} · 이 컴퓨터, 늘 읽음`)),
			list("otherHomes", {
				label: t`더 읽을 홈 폴더`,
				example: t`\\\\wsl.localhost\\<배포판>\\home\\<이름>`,
				hint: t`WSL처럼 다른 홈 폴더에서 한 작업도 읽습니다.`,
			}),
		),
		h(
			Field,
			{ title: t`매일 모으기`, state: "" },
			h(
				"label",
				{ className: "check" },
				h("input", {
					type: "checkbox",
					checked: draft.daily,
					onChange: (event: { target: { checked: boolean } }) => change({ daily: event.target.checked }),
				}),
				t`매일 23:50과 켤 때(지난 30일), 볼트에 작업 기록을 씁니다`,
			),
		),
		h(
			Field,
			{
				title: t`학회 날짜 갱신`,
				state: t`${settings.venueCheck ? t`켜짐` : t`꺼짐`} · 켠 뒤 ${view.venuePagesOpened}쪽 읽음`,
			},
			h(
				"label",
				{ className: "check" },
				h("input", {
					type: "checkbox",
					checked: draft.venueCheck,
					onChange: (event: { target: { checked: boolean } }) => change({ venueCheck: event.target.checked }),
				}),
				t`하루 한 번, 학회 탭에 넣은 학회의 공식 사이트를 열어 날짜를 갱신합니다`,
			),
		),
		h(
			Field,
			{ title: t`기록을 읽어 올 서버`, state: "" },
			list("agentServers", {
				label: t`기록을 읽어 올 서버`,
				example: t`ssh 별칭`,
				hint: t`10분마다(에이전트 칸을 보는 동안은 1분마다) 접속해 실험 기록과 AI 세션을 읽기만 합니다. 매일 모으기가 켜져 있어야 합니다.`,
			}),
		),
		h(
			Field,
			{ title: t`공유 서버 규칙`, state: "" },
			list("sharedServers", {
				label: t`규칙을 거는 공유 서버`,
				example: t`ssh 별칭`,
				hint: t`여기 없는 서버로 가는 명령은 규칙으로 막지 않습니다.`,
			}),
		),
		h(
			Field,
			{ title: t`화면을 열 수 있는 주소`, state: "" },
			h("p", { className: "faint small" }, t`${view.localHosts.join(", ")} · 늘 열림`),
			list("webHosts", {
				label: t`더 열 수 있는 주소`,
				example: t`이름:포트`,
				hint: t`Tailscale serve 이름처럼 이 컴퓨터 밖에서 열 주소입니다.`,
			}),
		),
		h(
			Field,
			{
				title: t`GitHub (읽기만)`,
				state: view.githubSent === undefined ? t`꺼짐` : t`켜짐 · 켠 뒤 ${view.githubSent}번 보냄`,
			},
			h(
				"p",
				{ className: "faint small" },
				t`토큰은 파일에 저장하지 않으려고 여기서 받지 않습니다. 환경 변수 `,
				h("code", null, "PROCTOR_GITHUB_TOKEN"),
				t`에 넣고 Proctor를 다시 켭니다.`,
			),
		),
		h(
			"div",
			{ className: "row save" },
			h("button", { type: "submit", className: "secondary", disabled: !changed || busy }, t`저장`),
			note,
		),
	);
}

function shown(reachable: boolean): string {
	return reachable ? t`보임` : t`보이지 않음`;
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

/** 적힌 것들의 목록과 [빼기], 그 아래 새로 적어 [추가]하는 칸. */
function ItemList(props: {
	label: string;
	example: string;
	hint: string;
	items: { name: string; state: string }[];
	typed: string;
	onType: (text: string) => void;
	onAdd: () => void;
	onRemove: (name: string) => void;
}): ReactNode {
	return h(
		"div",
		null,
		...props.items.map(({ name, state }) =>
			h(
				"div",
				{ key: name, className: "row" },
				h("span", { className: "title path" }, name),
				h("span", { className: "grow" }),
				h("span", { className: "faint small" }, state),
				h(
					"button",
					{
						type: "button",
						className: "link",
						"aria-label": t`${name} 빼기`,
						onClick: () => props.onRemove(name),
					},
					t`빼기`,
				),
			),
		),
		h(
			"div",
			{ className: "add" },
			h("input", {
				className: "mono",
				"aria-label": props.label,
				value: props.typed,
				placeholder: props.example,
				onChange: (event: Change) => props.onType(event.target.value),
				// Enter는 설정 전체 저장이 아니라 추가 (한글 조합 중의 Enter는 뺀다)
				onKeyDown: (event: { key: string; nativeEvent: { isComposing: boolean }; preventDefault: () => void }) => {
					if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
					event.preventDefault();
					props.onAdd();
				},
			}),
			h(
				"button",
				{ type: "button", className: "secondary", disabled: props.typed.trim() === "", onClick: props.onAdd },
				t`추가`,
			),
		),
		h("p", { className: "faint small" }, props.hint),
	);
}
