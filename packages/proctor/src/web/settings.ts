// 설정 화면의 데이터와 저장 (docs/design.md 8-2). 저장하면 ~/.proctor/settings.json에 쓰고 다시 켜지 않아도 바로 적용한다 (server.ts).
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { badSetting, readSettings, type Settings, writeSettings } from "../settings-file.ts";
import { isReachable, type WorkHome } from "../work/homes.ts";
import { availableModels } from "./engine.ts";
import { readJson, sendJson } from "./http.ts";

/** GET /api/settings 응답. */
export interface SettingsView {
	/** 지금 쓰는 값 */
	settings: Settings;
	/** 고를 수 있는 모델 ("provider/model") */
	models: string[];
	/** 볼트 폴더가 보이는가 */
	vaultReachable: boolean;
	/** 작업 기록을 읽는 홈들 (첫째는 이 컴퓨터의 홈) */
	homes: { path: string; reachable: boolean }[];
	/** 켠 뒤 GitHub에 보낸 요청 수. undefined = 꺼짐 */
	githubSent?: number;
	/** 켠 뒤 학회 공식 사이트에서 연 페이지 수 */
	venuePagesOpened: number;
	/** 늘 열 수 있는 이 컴퓨터의 주소 */
	localHosts: string[];
}

/** 폴더가 지금 보이는지까지 확인해 설정을 모은다. */
export async function buildSettings(options: {
	settings: Settings;
	homes: WorkHome[];
	githubSent: number | undefined;
	venuePagesOpened: number;
	localHosts: string[];
}): Promise<SettingsView> {
	const { homes, ...rest } = options;
	const [models, vaultReachable, shownHomes] = await Promise.all([
		// 목록을 읽지 못해도 화면은 보인다 (지금 고른 모델은 화면이 따로 넣는다)
		availableModels().catch(() => []),
		stat(options.settings.vault).then(
			(found) => found.isDirectory(),
			() => false,
		),
		Promise.all(homes.map(async (home) => ({ path: home.root, reachable: await isReachable(home) }))),
	]);
	return { ...rest, models, vaultReachable, homes: shownHomes };
}

/** POST /api/settings: 확인하고 저장한 뒤 적용한다. 틀린 값이 있으면 400과 그 자리. */
export async function postSettings(
	request: IncomingMessage,
	response: ServerResponse,
	path: string,
	apply: () => void,
): Promise<void> {
	const settings = readSettings(await readJson(request));
	if (settings === undefined) return sendJson(response, 400, { error: "bad settings" });
	const bad = await badSetting(settings);
	if (bad !== undefined) return sendJson(response, 400, { error: "bad value", ...bad });
	if (settings.model !== "" && !(await availableModels()).includes(settings.model))
		return sendJson(response, 400, { error: "bad value", field: "model", value: settings.model });
	await writeSettings(path, settings);
	apply();
	sendJson(response, 200, { ok: true });
}
