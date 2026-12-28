// 공유 서버 한도 (docs/servers.md 2장): 연구원님이 띄운 실행이 넘으면 알려 준다. 멈추지는 않는다 (멈출지는 연구원님).
// 감시 기록만 보는 순수 함수. 시각은 이 컴퓨터 시간대, 공휴일은 모른다.
import { t } from "../language.ts";
import type { RunDigest } from "../work/runs.ts";

const HOUR = 60 * 60 * 1000;
const DAY_START_HOUR = 9;
const DAY_END_HOUR = 19;
const MAX_GPUS = { daytime: 1, other: 2 };
const MAX_RUN_HOURS = { daytime: 4, other: 12 };
const MAX_GPU_HOURS_PER_DAY = 12;

/** 서버 하나의 실행들이 넘은 한도를 글로. runs는 그 서버의 모든 실행. */
export function exceededLimits(server: string, runs: RunDigest[], now: Date): string[] {
	const found: string[] = [];
	const running = runs.filter((run) => run.end === undefined);
	const gpus = new Set(running.flatMap((run) => run.gpus)).size;
	const maxGpus = MAX_GPUS[period(now)];
	if (gpus > maxGpus) found.push(t`${server}: GPU ${gpus}장을 쓰고 있습니다 (지금 한도 ${maxGpus}장)`);
	for (const run of running) {
		const hours = (now.getTime() - Date.parse(run.start)) / HOUR;
		const maxHours = MAX_RUN_HOURS[period(new Date(run.start))];
		if (hours > maxHours)
			found.push(
				t`${server}: ${Math.floor(hours)}시간째 도는 실행이 있습니다 (한도 ${maxHours}시간): ${run.command}`,
			);
	}
	const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
	const used = runs.reduce((sum, run) => {
		const end = run.end === undefined ? now.getTime() : Date.parse(run.end.at);
		return sum + (Math.max(0, end - Math.max(midnight, Date.parse(run.start))) / HOUR) * run.gpus.length;
	}, 0);
	if (used > MAX_GPU_HOURS_PER_DAY)
		found.push(t`${server}: 오늘 ${used.toFixed(1)} GPU시간을 썼습니다 (한도 ${MAX_GPU_HOURS_PER_DAY})`);
	return found;
}

/** 평일 09~19시인가. */
function period(time: Date): "daytime" | "other" {
	const weekday = time.getDay() >= 1 && time.getDay() <= 5;
	return weekday && time.getHours() >= DAY_START_HOUR && time.getHours() < DAY_END_HOUR ? "daytime" : "other";
}
