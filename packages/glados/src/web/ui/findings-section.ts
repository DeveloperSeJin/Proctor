/// <reference lib="dom" />
// "에이전트 결과" 칸: 결과를 한 장에 모으는 버튼, 얼마나 됐는지, 그 장을 여는 링크 (../../work/findings.ts).
import { createElement as h, type ReactNode, useEffect, useState } from "react";
import type { FindingsStatus } from "../findings-routes.ts";
import { fetchFindings } from "./api.ts";
import { routeHash } from "./route.ts";

const POLL_MS = 2000;

/** hasPage = 볼트에 정리한 장이 이미 있는가. */
export function FindingsSection(props: { project: string; page: string; hasPage: boolean }): ReactNode {
	const [status, setStatus] = useState<FindingsStatus | undefined>(undefined);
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
		if (!running) return;
		const timer = setInterval(() => void load(false), POLL_MS);
		return () => clearInterval(timer);
	}, [props.project, running]);
	const result = status?.result;
	return h(
		"section",
		{ className: "section" },
		h("h2", null, "에이전트 결과"),
		props.hasPage || result?.outcome === "written"
			? h(
					"a",
					{ className: "row link-row", href: routeHash({ kind: "document", path: props.page }) },
					h("span", { className: "title" }, "결과 한 장 열기"),
				)
			: h("p", { className: "faint" }, "에이전트들의 답에서 결과만 골라 볼트의 한 장에 모읍니다."),
		h(
			"button",
			{ type: "button", className: "secondary", disabled: running, onClick: () => void load(true) },
			running ? progress(status) : "결과 정리",
		),
		error === undefined ? null : h("p", { className: "notice error" }, `정리하지 못했습니다: ${error}`),
		status?.error === undefined
			? null
			: h("p", { className: "notice error" }, `정리하지 못했습니다: ${status.error}`),
		result === undefined ? null : h("p", { className: "notice" }, summary(result)),
	);
}

function progress(status: FindingsStatus): string {
	return status.total === 0 ? "읽는 중" : `정리하는 중 ${status.done} / ${status.total}`;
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
