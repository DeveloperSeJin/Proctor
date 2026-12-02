/// <reference lib="dom" />
// 화면 주소: 주소 뒤 #로 지금 화면을 나타낸다 (새로고침해도 남고, 서버는 바뀌지 않는다).
//   #/              오늘
//   #/p/<프로젝트>/<탭>   프로젝트 (탭: overview · tasks · notes)
import { useEffect, useState } from "react";

/** 프로젝트 탭. 실험 탭은 11-30에 뺐다 (docs/plan.md 4장 12번). */
export type ProjectTab = "overview" | "tasks" | "notes";

/** 지금 화면. */
export type Route = { kind: "today" } | { kind: "project"; name: string; tab: ProjectTab };

const TABS: ProjectTab[] = ["overview", "tasks", "notes"];

/** location.hash를 화면으로. 모르는 주소는 오늘. */
export function parseRoute(hash: string): Route {
	const found = /^#\/p\/([^/]+)(?:\/([a-z]+))?$/.exec(hash);
	if (found === null) return { kind: "today" };
	const tab = TABS.find((candidate) => candidate === found[2]) ?? "overview";
	return { kind: "project", name: decodeURIComponent(found[1]), tab };
}

/** 화면을 주소로. */
export function routeHash(route: Route): string {
	return route.kind === "today" ? "#/" : `#/p/${encodeURIComponent(route.name)}/${route.tab}`;
}

/** 주소가 바뀌면 다시 그린다. */
export function useRoute(): Route {
	const [route, setRoute] = useState(() => parseRoute(window.location.hash));
	useEffect(() => {
		const update = () => setRoute(parseRoute(window.location.hash));
		window.addEventListener("hashchange", update);
		return () => window.removeEventListener("hashchange", update);
	}, []);
	return route;
}

const TAB_LABEL: Record<ProjectTab, string> = { overview: "개요", tasks: "할 일", notes: "연구노트" };

/** 탭 이름 (화면 글). */
export function tabLabel(tab: ProjectTab): string {
	return TAB_LABEL[tab];
}

/** 입력창 이름표의 "· <지금 화면>" 부분. */
export function screenLabel(route: Route, projectTitle: string | undefined): string {
	return route.kind === "today" ? "오늘" : `${projectTitle ?? route.name} · ${tabLabel(route.tab)}`;
}

/** 모델에게 보낼 지금 화면 (영어, 모델은 영어로 일한다). */
export function screenForModel(route: Route): string {
	return route.kind === "today" ? "the Today screen" : `project "${route.name}", ${route.tab} tab`;
}
