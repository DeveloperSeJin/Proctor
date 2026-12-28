// LaTeX 수식을 화면 요소로. 문법은 Temml이 읽고, 브라우저의 MathML로 그린다.
// markdown.ts처럼 HTML 글을 끼워 넣지 않고 React 요소로 옮긴다 (Temml의 trust를 켜지 않아 링크·그림 명령은 동작하지 않는다).
import { type CSSProperties, Fragment, createElement as h, type ReactNode } from "react";
import temml from "temml";

/** Temml이 만든 나무의 마디. 글이면 text만, 묶음이면 children만 있다. */
interface MathNode {
	type?: string;
	text?: string;
	children?: MathNode[];
	attributes?: Record<string, string | number | boolean>;
	classes?: string[];
	style?: Record<string, string>;
}

// Temml의 형식 선언은 CommonJS로 읽혀, 실제 default 내보내기와 모양이 다르다. 쓰는 함수 하나만 적는다
const { __renderToMathMLTree: buildTree } = temml as unknown as {
	__renderToMathMLTree: (tex: string, options: { displayMode: boolean; throwOnError: boolean }) => MathNode;
};

/** 수식 하나. 읽을 수 없는 수식이면 undefined. display면 한 줄을 차지하는 큰 수식. */
export function renderMath(tex: string, display: boolean, key: number | string): ReactNode {
	try {
		return toElement(buildTree(tex, { displayMode: display, throwOnError: true }), key);
	} catch {
		return undefined;
	}
}

function toElement(node: MathNode, key: number | string): ReactNode {
	if (node.text !== undefined) return node.text;
	const children = (node.children ?? []).map(toElement);
	if (node.type === undefined && node.attributes === undefined) return h(Fragment, { key }, ...children);
	const classes = (node.classes ?? []).filter((name) => name !== "").join(" ");
	const style = Object.fromEntries(
		Object.entries(node.style ?? {}).map(([name, value]) => [
			name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase()),
			value,
		]),
	) as CSSProperties;
	const props = { ...node.attributes, key, style, className: classes === "" ? undefined : classes };
	return h(node.type ?? "span", props, ...children);
}
