// 설정 화면의 데이터 (docs/design.md 8-2): 지금 어떻게 켜져 있는지 보여 주기만 한다. 바꾸는 곳은 환경 변수와 켤 때의 옵션.
import { stat } from "node:fs/promises";
import { isReachable, type WorkHome } from "../work/homes.ts";

/** GET /api/settings 응답. */
export interface SettingsView {
	/** 고른 모델. undefined = GLaDOS 설정의 기본 모델 */
	model: string | undefined;
	vault: { path: string; reachable: boolean } | undefined;
	homes: { path: string; reachable: boolean }[];
	/** 매일 23:50 모으기와 켤 때 따라잡기 */
	daily: boolean;
	/** 켠 뒤 GitHub에 보낸 요청 수. undefined = 꺼짐 */
	githubSent?: number;
	sharedServers: string[];
	/** 화면을 열 수 있는 주소 */
	hosts: string[];
}

/** 폴더가 지금 보이는지까지 확인해 설정을 모은다. */
export async function buildSettings(options: {
	model: string | undefined;
	vaultRoot: string | undefined;
	homes: WorkHome[];
	daily: boolean;
	githubSent: number | undefined;
	sharedServers: string[];
	hosts: string[];
}): Promise<SettingsView> {
	const { vaultRoot, homes, ...rest } = options;
	return {
		...rest,
		vault:
			vaultRoot === undefined
				? undefined
				: {
						path: vaultRoot,
						reachable: await stat(vaultRoot).then(
							(found) => found.isDirectory(),
							() => false,
						),
					},
		homes: await Promise.all(homes.map(async (home) => ({ path: home.root, reachable: await isReachable(home) }))),
	};
}
