/// <reference lib="dom" />
// 화면의 시작점: #root에 App을 붙인다. 서버(../server.ts)가 esbuild로 이 파일부터 묶는다.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.ts";

const root = document.getElementById("root");
if (root !== null) createRoot(root).render(createElement(App));
