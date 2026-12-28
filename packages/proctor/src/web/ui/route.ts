/// <reference lib="dom" />
// 화면 주소: 주소 뒤 #로 지금 화면을 나타낸다 (새로고침해도 남고, 서버는 바뀌지 않는다).
//   #/              오늘
//   #/p/<프로젝트>/<탭>   프로젝트 (탭: overview · tasks · notes · agents)
//   #/p/<프로젝트>/notes/<파일>   연구노트 하나 열기
//   #/p/<프로젝트>/notes/+        오늘 연구노트 새로 쓰기 (파일 이름의 +는 %2B라 겹치지 않는다)
//   #/s/<검색어>/<프로젝트>   검색 (프로젝트가 없으면 볼트 전체)
//   #/settings       설정
//   #/venues         학회
//   #/new            새 프로젝트
//   #/f/<볼트 안 경로>/<제목>   볼트의 글 하나 읽기 (작업 기록, 찾은 파일). 제목이 있으면 그 자리부터

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { say, t } from "../../language.ts";
import { moveScreen, screenMove } from "./screen-move.ts";

/** 프로젝트 탭. 실험 탭은 11-30에 뺐다 (docs/plan.md 4장 12번). */
export type ProjectTab = "overview" | "tasks" | "notes" | "agents";

/** 지금 화면. */
export type Route =
	| { kind: "today" }
	| { kind: "project"; name: string; tab: ProjectTab; note?: string; newNote?: true }
	| { kind: "search"; query: string; project: string | undefined }
	| { kind: "document"; path: string; heading?: string }
	| { kind: "settings" }
	| { kind: "venues" }
	| { kind: "new-project" };

export const TABS: ProjectTab[] = ["overview", "tasks", "notes", "agents"];

/** location.hash를 화면으로. 모르는 주소는 오늘. */
export function parseRoute(hash: string): Route {
	const search = /^#\/s(?:\/([^/]*)(?:\/([^/]+))?)?$/.exec(hash);
	if (search !== null)
		return {
			kind: "search",
			query: decodeURIComponent(search[1] ?? ""),
			project: search[2] === undefined ? undefined : decodeURIComponent(search[2]),
		};
	if (hash === "#/settings") return { kind: "settings" };
	if (hash === "#/venues") return { kind: "venues" };
	if (hash === "#/new") return { kind: "new-project" };
	const document = /^#\/f\/([^/]+)(?:\/([^/]+))?$/.exec(hash);
	if (document !== null) {
		const path = decodeURIComponent(document[1]);
		return document[2] === undefined
			? { kind: "document", path }
			: { kind: "document", path, heading: decodeURIComponent(document[2]) };
	}
	const found = /^#\/p\/([^/]+)(?:\/([a-z]+)(?:\/([^/]+))?)?$/.exec(hash);
	if (found === null) return { kind: "today" };
	const tab = TABS.find((candidate) => candidate === found[2]) ?? "overview";
	const project = { kind: "project" as const, name: decodeURIComponent(found[1]), tab };
	if (tab === "notes" && found[3] === "+") return { ...project, newNote: true };
	return tab === "notes" && found[3] !== undefined ? { ...project, note: decodeURIComponent(found[3]) } : project;
}

/** 화면을 주소로. */
export function routeHash(route: Route): string {
	switch (route.kind) {
		case "today":
			return "#/";
		case "project":
			return `#/p/${encodeURIComponent(route.name)}/${route.tab}${notePart(route)}`;
		case "search":
			return `#/s/${encodeURIComponent(route.query)}${route.project === undefined ? "" : `/${encodeURIComponent(route.project)}`}`;
		case "document":
			return `#/f/${encodeURIComponent(route.path)}${route.heading === undefined ? "" : `/${encodeURIComponent(route.heading)}`}`;
		case "settings":
			return "#/settings";
		case "venues":
			return "#/venues";
		case "new-project":
			return "#/new";
	}
}

function notePart(route: Route & { kind: "project" }): string {
	if (route.newNote) return "/+";
	return route.note === undefined ? "" : `/${encodeURIComponent(route.note)}`;
}

/** Proctor가 띄운 노트의 화면. 할 일과 연구노트는 바로 고칠 수 있는 그 탭에서, 제목이 있거나 다른 글이면 읽기 화면에서. */
export function noteRoute(path: string, heading: string | undefined): Route {
	const tasks = /^10_Projects\/([^/]+)\/tasks\.md$/.exec(path);
	if (tasks !== null) return { kind: "project", name: tasks[1], tab: "tasks" };
	const log = /^10_Projects\/([^/]+)\/log\/([^/]+\.md)$/.exec(path);
	if (log !== null && heading === undefined) return { kind: "project", name: log[1], tab: "notes", note: log[2] };
	return heading === undefined ? { kind: "document", path } : { kind: "document", path, heading };
}

/** 이 자리에 돌아온 것인가 (보던 세로 위치가 있다). */
export function isReturning(): boolean {
	return visit().scroll !== undefined;
}

/** 지금 화면을 방문 기록에 남기지 않고 route로 바꾼다 (돌아가기가 이 화면을 건너뛴다). */
export function replaceRoute(route: Route): void {
	window.location.replace(routeHash(route));
}

/** 주소가 바뀌면 화면이 넘어가는 움직임과 함께 다시 그린다. */
export function useRoute(): Route {
	const [route, setRoute] = useState(() => parseRoute(window.location.hash));
	useEffect(() => {
		let shown = parseRoute(window.location.hash);
		// 휴대폰에서 밀어서 돌아가면 브라우저가 이미 움직임을 보였다. 두 번 움직이지 않게 한다
		let browserMoved = false;
		const onPop = (event: PopStateEvent) => {
			browserMoved = event.hasUAVisualTransition === true;
		};
		const update = () => {
			const next = parseRoute(window.location.hash);
			moveScreen(browserMoved ? undefined : screenMove(shown, next), () => setRoute(next));
			shown = next;
			browserMoved = false;
		};
		window.addEventListener("popstate", onPop);
		window.addEventListener("hashchange", update);
		return () => {
			window.removeEventListener("popstate", onPop);
			window.removeEventListener("hashchange", update);
		};
	}, []);
	return route;
}

/** 앞 화면으로 돌아간다. 이 주소로 바로 들어와 앞 화면이 없으면 fallback으로. */
export function goBack(fallback: Route): void {
	// 다른 사이트에서 왔으면 그리로 나가지 않게, 이 웹의 앞 화면이 있을 때만
	if (window.navigation?.canGoBack === true) window.history.back();
	else window.location.hash = routeHash(fallback);
}

/** 방문 기록의 한 자리에 적어 두는 것: 돌아왔을 때 보던 모습 그대로 보이게. 새로 연 화면에는 없다. */
interface VisitState {
	/** 보던 세로 위치 */
	scroll?: number;
	/** 연구노트 달력에서 고른 날 */
	day?: string;
}

function visit(): VisitState {
	return (window.history.state as VisitState | null) ?? {};
}

function remember(change: VisitState): void {
	window.history.replaceState({ ...visit(), ...change }, "");
}

/** 돌아오면 고른 날이 그대로인 상태. */
export function useVisitDay(today: string): [string, (day: string) => void] {
	const [day, setDay] = useState(() => visit().day ?? today);
	const choose = useCallback((next: string) => {
		setDay(next);
		remember({ day: next });
	}, []);
	return [day, choose];
}

// 화면 글은 늦게 온다. 그 자리까지 길어지기를 이만큼 기다린다
const SCROLL_WAIT_MS = 3000;

/** 돌아온 화면은 보던 자리로, 새로 연 화면은 맨 위로. route는 주소가 바뀔 때마다 새 값이다. */
export function useScrollMemory(route: Route): void {
	useEffect(() => {
		window.history.scrollRestoration = "manual";
		// 화면은 늘 눌러서 옮긴다. 옮기기 전에 먼저 적는다 (capture)
		const save = () => remember({ scroll: window.scrollY });
		window.addEventListener("click", save, true);
		return () => window.removeEventListener("click", save, true);
	}, []);
	// 새 화면을 그린 바로 그때 옮긴다. 먼저 옮기면 비키는 앞 화면이 튀어 보인다
	useLayoutEffect(() => {
		const target = visit().scroll ?? 0;
		const until = Date.now() + SCROLL_WAIT_MS;
		let restoring: ReturnType<typeof setInterval> | undefined;
		const stopRestoring = () => clearInterval(restoring);
		const step = () => {
			window.scrollTo(0, target);
			if (Math.abs(window.scrollY - target) < 2 || Date.now() > until) stopRestoring();
		};
		restoring = setInterval(step, 50);
		step();
		// 기다리는 동안 연구원님이 움직이면 그만둔다
		window.addEventListener("wheel", stopRestoring);
		window.addEventListener("keydown", stopRestoring);
		return () => {
			stopRestoring();
			window.removeEventListener("wheel", stopRestoring);
			window.removeEventListener("keydown", stopRestoring);
		};
	}, [route]);
}

const TAB_LABEL: Record<ProjectTab, string> = {
	overview: "개요",
	tasks: "할 일",
	notes: "연구노트",
	agents: "에이전트",
};

/** 탭 이름 (화면 글). */
export function tabLabel(tab: ProjectTab): string {
	return say(TAB_LABEL[tab]);
}

/** 입력창 이름표의 "· <지금 화면>" 부분. */
export function screenLabel(route: Route, projectTitle: string | undefined): string {
	switch (route.kind) {
		case "today":
			return t`오늘`;
		case "project":
			return `${projectTitle ?? route.name} · ${tabLabel(route.tab)}`;
		case "search":
			return t`검색`;
		case "document":
			return route.path.split("/").at(-1)?.replace(/\.md$/, "") ?? route.path;
		case "settings":
			return t`설정`;
		case "venues":
			return t`학회`;
		case "new-project":
			return t`새 프로젝트`;
	}
}

/** 모델에게 보낼 지금 화면 (영어, 모델은 영어로 일한다). */
export function screenForModel(route: Route): string {
	switch (route.kind) {
		case "today":
			return "the Today screen";
		case "project":
			return `project "${route.name}", ${route.tab} tab`;
		case "search":
			return "the Search screen. Answer from search_vault results and cite the paths";
		case "document":
			return `the vault file "${route.path}"`;
		case "settings":
			return "the Settings screen";
		case "venues":
			return "the Venues screen (conference and journal dates, 40_Venues in the vault)";
		case "new-project":
			return "the New project form";
	}
}
