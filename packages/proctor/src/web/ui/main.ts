/// <reference lib="dom" />
// 화면의 시작점: #root에 App을 붙인다. 서버(../server.ts)가 esbuild로 이 파일부터 묶는다.
// 화면 코드가 오류로 멈추면 React는 화면을 통째로 지운다(12-01 "말 걸면 검은 화면"). 그때 오류 글을 대신 보인다.

import { Component, createElement as h, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { languageFrom, setLanguage, t } from "../../language.ts";
import { App } from "./app.ts";

interface BoundaryProps {
	children: ReactNode;
}

interface BoundaryState {
	error: Error | undefined;
}

/** 그리다가 난 오류를 잡아 오류 글로 바꾼다 (React 오류 경계는 클래스로만 만들 수 있다). */
class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
	state: BoundaryState = { error: undefined };

	static getDerivedStateFromError(error: Error): BoundaryState {
		return { error };
	}

	render(): ReactNode {
		const { error } = this.state;
		return error === undefined ? this.props.children : h("pre", { className: "crash" }, crashText(error));
	}
}

/** 그리기 밖(사건 처리 등)에서 난 오류도 화면 위에 보인다. textContent라 글 속 태그는 실행되지 않는다. */
function showCrash(error: unknown): void {
	const text = crashText(error);
	// 되풀이되는 같은 오류는 한 번만
	if ([...document.querySelectorAll(".crash")].some((shown) => shown.textContent === text)) return;
	const box = document.createElement("pre");
	box.className = "crash";
	box.textContent = text;
	document.body.appendChild(box);
}

function crashText(error: unknown): string {
	const detail = error instanceof Error ? `${error.message}\n\n${error.stack ?? ""}` : String(error);
	return t`화면 오류가 났습니다. 아래 글을 복사해 알려 주세요.\n\n${detail}`;
}

window.addEventListener("error", (event) => showCrash(event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => showCrash(event.reason));

// 처음 언어는 서버가 <html lang>에 적어 준다
setLanguage(languageFrom(document.documentElement.lang));

const root = document.getElementById("root");
if (root !== null)
	createRoot(root).render(h(ErrorBoundary, null, h(App, { screensaverMinutes: Number(root.dataset.screensaver) })));
