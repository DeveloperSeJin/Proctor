/// <reference lib="dom" />
// 화면 주소: 주소 뒤 #로 지금 화면을 나타낸다 (새로고침해도 남고, 서버는 바뀌지 않는다).
//   #/              오늘
//   #/p/<프로젝트>/<탭>   프로젝트 (탭: overview · tasks · notes)
//   #/p/<프로젝트>/notes/<파일>   연구노트 하나 열기
//   #/s/<검색어>/<프로젝트>   검색 (프로젝트가 없으면 볼트 전체)
//   #/settings       설정
//   #/new            새 프로젝트
//   #/f/<볼트 안 경로>   볼트의 글 하나 읽기 (작업 기록, 찾은 파일)
import { useEffect, useState } from "react";

/** 프로젝트 탭. 실험 탭은 11-30에 뺐다 (docs/plan.md 4장 12번). */
export type ProjectTab = "overview" | "tasks" | "notes";

/** 지금 화면. */
export type Route =
	| { kind: "today" }
	| { kind: "project"; name: string; tab: ProjectTab; note?: string }
	| { kind: "search"; query: string; project: string | undefined }
	| { kind: "document"; path: string }
	| { kind: "settings" }
	| { kind: "new-project" };

const TABS: ProjectTab[] = ["overview", "tasks", "notes"];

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
	if (hash === "#/new") return { kind: "new-project" };
	const document = /^#\/f\/([^/]+)$/.exec(hash);
	if (document !== null) return { kind: "document", path: decodeURIComponent(document[1]) };
	const found = /^#\/p\/([^/]+)(?:\/([a-z]+)(?:\/([^/]+))?)?$/.exec(hash);
	if (found === null) return { kind: "today" };
	const tab = TABS.find((candidate) => candidate === found[2]) ?? "overview";
	const project = { kind: "project" as const, name: decodeURIComponent(found[1]), tab };
	return tab === "notes" && found[3] !== undefined ? { ...project, note: decodeURIComponent(found[3]) } : project;
}

/** 화면을 주소로. */
export function routeHash(route: Route): string {
	switch (route.kind) {
		case "today":
			return "#/";
		case "project":
			return `#/p/${encodeURIComponent(route.name)}/${route.tab}${route.note === undefined ? "" : `/${encodeURIComponent(route.note)}`}`;
		case "search":
			return `#/s/${encodeURIComponent(route.query)}${route.project === undefined ? "" : `/${encodeURIComponent(route.project)}`}`;
		case "document":
			return `#/f/${encodeURIComponent(route.path)}`;
		case "settings":
			return "#/settings";
		case "new-project":
			return "#/new";
	}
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
	switch (route.kind) {
		case "today":
			return "오늘";
		case "project":
			return `${projectTitle ?? route.name} · ${tabLabel(route.tab)}`;
		case "search":
			return "검색";
		case "document":
			return route.path.split("/").at(-1)?.replace(/\.md$/, "") ?? route.path;
		case "settings":
			return "설정";
		case "new-project":
			return "새 프로젝트";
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
		case "new-project":
			return "the New project form";
	}
}
