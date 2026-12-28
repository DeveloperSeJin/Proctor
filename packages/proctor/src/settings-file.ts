// 웹 설정 화면에서 바꾼 것: ~/.proctor/settings.json. 켤 때 환경 변수 위에 덮어, 나머지 코드는 전처럼 환경 변수만 읽는다.
// 웹에서 바꾼 것이 환경 변수보다 먼저다. 키·토큰은 여기에 두지 않는다 (환경 변수에만, CLAUDE.md 6번).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { type Language, languageFrom } from "./language.ts";
import { dataFolder } from "./old-names.ts";
import { isScreensaverMinutes, SCREENSAVER_MINUTES } from "./screensaver-minutes.ts";

/** 화면에서 바꿀 수 있는 설정 전부. 화면은 늘 전부를 한 번에 저장한다. */
export interface Settings {
	/** "provider/model". "" = Proctor 기본 모델 */
	model: string;
	/** "" = 정하지 않음 */
	vault: string;
	/** 작업 기록을 더 읽을 홈 폴더들 (WSL 등) */
	otherHomes: string[];
	/** 매일 모으기와 켤 때 따라잡기 */
	daily: boolean;
	/** 학회 공식 사이트를 하루 한 번 읽어 날짜를 갱신 */
	venueCheck: boolean;
	/** 규칙을 거는 공유 서버들 */
	sharedServers: string[];
	/** 실행 기록과 세션을 읽어 올 서버들 */
	agentServers: string[];
	/** 127.0.0.1 말고 화면을 열 수 있는 주소들 */
	webHosts: string[];
	/** 화면 보호기가 뜨기까지 가만히 둘 분. 0 = 끔 */
	screensaverMinutes: number;
	/** 화면 글의 언어 */
	language: Language;
}

/** 설정 파일 자리. */
export function defaultSettingsPath(): string {
	return join(dataFolder(), "settings.json");
}

/** 저장한 설정을 환경 변수로. 저장한 적이 없으면 빈 객체. */
export function savedEnv(path: string): Record<string, string> {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw error;
	}
	const settings = readSettings(JSON.parse(text));
	if (settings === undefined) throw new Error(`Bad settings file: ${path}`);
	return {
		PROCTOR_MODEL: settings.model,
		PROCTOR_VAULT: settings.vault,
		PROCTOR_OTHER_HOMES: settings.otherHomes.join(delimiter),
		PROCTOR_DAILY: settings.daily ? "on" : "off",
		PROCTOR_VENUE_CHECK: settings.venueCheck ? "on" : "off",
		PROCTOR_SHARED_SERVERS: settings.sharedServers.join(","),
		PROCTOR_AGENT_SERVERS: settings.agentServers.join(","),
		PROCTOR_WEB_HOSTS: settings.webHosts.join(","),
		PROCTOR_SCREENSAVER: String(settings.screensaverMinutes),
		PROCTOR_LANGUAGE: settings.language,
	};
}

/** 밖에서 온 값(화면, 파일)이 설정 모양이면 다듬어서, 아니면 undefined. */
export function readSettings(value: unknown): Settings | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	// venueCheck, screensaverMinutes, language는 나중에 생겨, 전에 저장한 파일에는 없다
	const {
		model,
		vault,
		daily,
		venueCheck = true,
		screensaverMinutes = SCREENSAVER_MINUTES,
		language = "ko",
		otherHomes,
		sharedServers,
		agentServers,
		webHosts,
	} = value as Record<string, unknown>;
	const lists = [otherHomes, sharedServers, agentServers, webHosts].map(textList);
	if (typeof model !== "string" || typeof vault !== "string" || typeof daily !== "boolean") return undefined;
	if (typeof venueCheck !== "boolean" || typeof screensaverMinutes !== "number") return undefined;
	if (language !== languageFrom(language)) return undefined;
	const [homes, shared, agents, hosts] = lists;
	if (homes === undefined || shared === undefined || agents === undefined || hosts === undefined) return undefined;
	return {
		model: model.trim(),
		vault: vault.trim(),
		daily,
		venueCheck,
		otherHomes: homes,
		sharedServers: shared,
		agentServers: agents,
		webHosts: hosts.map((host) => host.toLowerCase()),
		screensaverMinutes,
		language: languageFrom(language),
	};
}

function textList(value: unknown): string[] | undefined {
	if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return undefined;
	return [...new Set((value as string[]).map((item) => item.trim()).filter((item) => item !== ""))];
}

const SERVER_NAME = /^\w[\w.-]*$/;
const HOST = /^[\w-]+(?:\.[\w-]+)*(?::\d{1,5})?$/;

/** 저장하면 안 되는 값이 있으면 그 이름과 값. */
export async function badSetting(settings: Settings): Promise<{ field: keyof Settings; value: string } | undefined> {
	if (settings.vault !== "" && !(await isFolder(settings.vault))) return { field: "vault", value: settings.vault };
	// WSL이 꺼져 있으면 보이지 않으므로, 있는지는 보지 않고 경로 모양만 본다
	const home = settings.otherHomes.find((path) => !isAbsolute(path) || path.includes(delimiter));
	if (home !== undefined) return { field: "otherHomes", value: home };
	for (const field of ["sharedServers", "agentServers"] as const) {
		const server = settings[field].find((name) => !SERVER_NAME.test(name));
		if (server !== undefined) return { field, value: server };
	}
	const minutes = settings.screensaverMinutes;
	if (!isScreensaverMinutes(minutes)) return { field: "screensaverMinutes", value: String(minutes) };
	const host = settings.webHosts.find((name) => !HOST.test(name));
	return host === undefined ? undefined : { field: "webHosts", value: host };
}

async function isFolder(path: string): Promise<boolean> {
	if (!isAbsolute(path)) return false;
	return stat(path).then(
		(found) => found.isDirectory(),
		() => false,
	);
}

/** 설정을 저장한다. 쓰다가 멈춰도 깨진 파일이 남지 않게 옆에 쓰고 바꾼다. */
export async function writeSettings(path: string, settings: Settings): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const temp = `${path}.${randomUUID()}.tmp`;
	await writeFile(temp, `${JSON.stringify(settings, null, "\t")}\n`);
	await rename(temp, path);
}
