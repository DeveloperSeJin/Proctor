// 작업 모으기의 웹 쪽: POST /api/work/collect {date?}와, 서버가 켜져 있는 동안 하루 한 번 모으기 (docs/plan.md 4장 13번).
import type { IncomingMessage, ServerResponse } from "node:http";
import { addDays } from "../vault/calendar.ts";
import { localDate } from "../vault/today.ts";
import { type CollectResult, collectWork } from "../work/collect.ts";
import type { SessionSources } from "../work/sessions.ts";
import { readJson, sendJson, stringField } from "./http.ts";

/** 모으기에 필요한 것. */
export interface WorkContext {
	vaultRoot: string;
	ledgerPath: string;
	sources: SessionSources;
	homeDir: string;
}

/** POST /api/work/collect: 그날(기본 오늘) 작업을 모아 결과를 돌려준다. */
export async function postCollect(
	request: IncomingMessage,
	response: ServerResponse,
	context: WorkContext,
): Promise<void> {
	const date = stringField(await readJson(request), "date") ?? localDate(new Date());
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return sendJson(response, 400, { error: "bad date" });
	sendJson(response, 200, await collect(date, context));
}

function collect(date: string, context: WorkContext): Promise<CollectResult> {
	return collectWork({ ...context, date });
}

// 하루 기록을 쓰는 시각 (그날 마지막 작업까지 넣으려고 자정 직전)
const DAILY_HOUR = 23;
const DAILY_MINUTE = 50;

/**
 * 하루 한 번 모으기: 켜자마자 어제·오늘을 모으고(꺼져 있던 동안 놓친 것 따라잡기), 그 뒤 매일 23:50에 그날을 모은다.
 * 연구원님이 고친 기록은 다시 쓰지 않으니 여러 번 모아도 된다. 멈추는 함수를 돌려준다.
 */
export function scheduleDailyCollect(context: WorkContext, onError: (error: unknown) => void): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const run = (date: string) => collect(date, context).catch(onError);
	const scheduleNext = () => {
		const now = new Date();
		const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), DAILY_HOUR, DAILY_MINUTE);
		if (next <= now) next.setDate(next.getDate() + 1);
		timer = setTimeout(() => {
			void run(localDate(new Date())).finally(scheduleNext);
		}, next.getTime() - now.getTime());
		timer.unref();
	};
	const today = localDate(new Date());
	void run(addDays(today, -1))
		.then(() => run(today))
		.finally(scheduleNext);
	return () => clearTimeout(timer);
}
