/// <reference lib="dom" />
// "진행 사항" 칸: AI가 에이전트들의 최근 답을 요약한 문장들 (../../work/progress.ts), 새로 쓰는 버튼, 근거가 된 결과 한 장.
import { createElement as h, type ReactNode, useEffect, useState } from "react";
import type { FindingsStatus, FindingsView } from "../findings-routes.ts";
import { ago } from "./agents-section.ts";
import { fetchFindings } from "./api.ts";
import { renderInline, renderMarkdown } from "./markdown.ts";
import { routeHash } from "./route.ts";

// 도는 동안은 자주, 아니면 뒤에서 저절로 새로 쓴 것을 가끔 본다
const RUNNING_POLL_MS = 2000;
const IDLE_POLL_MS = 60_000;

/** hasPage = 볼트에 결과 한 장이 이미 있는가. */
export function ProgressSection(props: { project: string; page: string; hasPage: boolean }): ReactNode {
	const [status, setStatus] = useState<FindingsView | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const load = (start: boolean) =>
		fetchFindings(props.project, start)
			.then((next) => {
				setStatus(next);
				setError(undefined);
			})
			.catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
	const running = status?.running === true;
	useEffect(() => {
		void load(false);
		const timer = setInterval(() => void load(false), running ? RUNNING_POLL_MS : IDLE_POLL_MS);
		return () => clearInterval(timer);
	}, [props.project, running]);
	const progress = status?.progress;
	const problem = error ?? status?.error;
	return h(
		"section",
		{ className: "section" },
		h("h2", null, "진행 사항"),
		progress === undefined
			? h("p", { className: "faint" }, "에이전트들의 최근 답을 AI가 몇 문장으로 요약합니다.")
			: h(
					"ul",
					{ className: "progress" },
					...progress.items.map((item) =>
						h(
							"li",
							{ key: `${item.at}-${item.text}` },
							h(
								"details",
								null,
								h("summary", null, ...renderInline(item.text)),
								h("div", { className: "md quote" }, ...renderMarkdown(item.quote)),
								h("p", { className: "faint small" }, ...renderInline(`시킨 일: ${item.request}`)),
							),
							h("div", { className: "faint small" }, dayOf(item.at)),
						),
					),
				),
		progress === undefined
			? null
			: h(
					"p",
					{ className: "faint small" },
					`AI가 에이전트들의 답을 요약했습니다 · ${ago(progress.written)}. 틀릴 수 있으니 문장을 눌러 원문을 확인해 주세요.`,
				),
		h(
			"div",
			{ className: "buttons" },
			h(
				"button",
				{ type: "button", className: "secondary", disabled: running, onClick: () => void load(true) },
				running ? working(status) : progress === undefined ? "요약 쓰기" : "새로 요약",
			),
			props.hasPage || status?.result?.outcome === "written"
				? h(
						"a",
						{ className: "link", href: routeHash({ kind: "document", path: props.page }) },
						"근거: 에이전트 결과 한 장",
					)
				: null,
		),
		problem === undefined ? null : h("p", { className: "notice error" }, `요약하지 못했습니다: ${problem}`),
		status?.result === undefined || running ? null : h("p", { className: "notice" }, summary(status.result)),
	);
}

/** "12. 28." */
function dayOf(at: string): string {
	const date = new Date(at);
	return `${date.getMonth() + 1}. ${date.getDate()}.`;
}

function working(status: FindingsStatus): string {
	return status.total === 0 || status.done >= status.total
		? "요약하는 중"
		: `답을 읽는 중 ${status.done} / ${status.total}`;
}

function summary(result: NonNullable<FindingsStatus["result"]>): string {
	const outcome = {
		written: `새 답 ${result.read}개를 읽고 정리했습니다`,
		same: `새 답 ${result.read}개를 읽었고, 바뀐 결과는 없습니다`,
		kept: "연구원님이 GLaDOS 칸을 고치셔서 그대로 두었습니다. 다시 받으려면 그 파일의 이름을 바꾸거나 옮겨 주세요",
		nothing: "최근 7일 답에서 결과를 찾지 못했습니다",
	}[result.outcome];
	return [
		outcome,
		...(result.failed === 0 ? [] : [`답 ${result.failed}개는 모델이 답하지 못해 다음에 다시 봅니다`]),
		...(result.modelError === undefined ? [] : [`모델 오류: ${result.modelError}`]),
		...result.unreachable.map((root) => `읽지 못한 곳: ${root}`),
	].join(". ");
}
