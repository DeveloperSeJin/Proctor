// 작업 기록에 옮기기 전에 비밀처럼 보이는 글을 가린다 (docs/lessons.md 4장: 비밀은 어디에도 남기지 않는다).
// 세션 기록에는 연구원님이 붙여 넣은 키나, 키가 든 명령이 섞일 수 있다. 볼트는 Google Drive 등으로 밖에 올라간다.

/** 가린 자리에 넣는 글. */
export const MASK = "[가림]";

// 잘 알려진 키 모양 (제공사 접두사 + 긴 글자)
const KEY_SHAPES = [
	/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g,
	/\bgh[pousr]_[A-Za-z0-9]{20,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{20,}/g,
	/\bxox[abpsr]-[A-Za-z0-9-]{10,}/g,
	/\bAKIA[0-9A-Z]{16}\b/g,
	/\bAIza[0-9A-Za-z_-]{30,}/g,
	/\bhf_[A-Za-z0-9]{20,}/g,
	/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

// 이름에 비밀을 뜻하는 말이 든 값: KEY=..., --password ..., "token": "...", Authorization: Bearer ...
// 빈칸으로만 이어진 값은 --password abc 같은 명령 플래그일 때만 본다 (12-02: 제목 "offline tokenizer error"의 다음 낱말까지 가렸음)
const NAMED_SECRET =
	/\b((?:--?)?[A-Za-z0-9_-]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIAL)[A-Za-z0-9_-]*)(\s*[=:]\s*)(["']?)([^\s"']{6,})\3/gi;
const FLAG_SECRET =
	/(\s--?[A-Za-z0-9_-]*(?:key|token|secret|password|passwd|pwd|credential)[A-Za-z0-9_-]*)(\s+)(["']?)([^\s"'-][^\s"']{5,})\3/gi;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/g;
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi;

/** 글 속 비밀처럼 보이는 부분을 [가림]으로 바꾼다. */
export function maskSecrets(text: string): string {
	let masked = KEY_SHAPES.reduce((current, shape) => current.replace(shape, MASK), text);
	const keepName = (_match: string, name: string, between: string, quote: string) =>
		`${name}${between}${quote}${MASK}${quote}`;
	masked = masked.replace(NAMED_SECRET, keepName).replace(FLAG_SECRET, keepName);
	masked = masked.replace(BEARER, (_match, scheme: string) => `${scheme} ${MASK}`);
	return masked.replace(URL_PASSWORD, (_match, prefix: string) => `${prefix}${MASK}@`);
}

/** 사람·서버를 알 수 있는 주소 자리에 넣는 글. */
export const HIDDEN_ADDRESS = "[주소]";

// 사용자@IP, 사용자@도메인, 셸 프롬프트의 사용자@컴퓨터:~ (git@github.com 같은 공용 git 주소는 둔다)
const USER_AT_HOST =
	/(?<![\w.+-])(?!git@)[\w.+-]+@(?:\d{1,3}(?:\.\d{1,3}){3}|[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}|[\w.-]+(?=:[~/]))/g;
// 이 컴퓨터를 가리키는 127.x와 0.0.0.0은 둔다
const IPV4 = /(?<![\w.])(?!127\.|0\.0\.0\.0)(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\d)/g;
// Windows·맥의 사용자 폴더 (C:\Users\이름, /mnt/c/Users/이름)
const USERS_FOLDER = /([\\/]Users[\\/]+)[^\\/\s"'`]+/g;

/**
 * 볼트에 남기지 않을 사용자 이름·서버 주소를 뺀다. 홈 폴더는 ~로 적는다.
 * Claude Code는 세션 폴더 이름에 홈 경로를 "-home-이름-…"으로 넣는다. 그 부분은 *로 적어 셸에서 그대로 찾을 수 있게 한다.
 */
export function hideIdentity(text: string, homeDirs: string[]): string {
	let hidden = text;
	for (const homeDir of homeDirs) {
		const encodedHome = homeDir.replace(/[^A-Za-z0-9]/g, "-");
		const userName = homeDir.split(/[\\/]/).findLast((part) => part !== "") ?? homeDir;
		hidden = hidden
			.replace(new RegExp(`${escapeRegExp(homeDir)}(?![\\w.-])`, "g"), "~")
			.replace(new RegExp(`(?<=[\\\\/])${escapeRegExp(encodedHome)}(?=-)`, "g"), "*")
			// ps -u 이름, squeue --user=이름
			.replace(new RegExp(`(\\s(?:-u|--user)[ =]?)${escapeRegExp(userName)}(?![\\w.-])`, "g"), "$1[이름]");
	}
	return hidden.replace(USERS_FOLDER, "$1[이름]").replace(USER_AT_HOST, HIDDEN_ADDRESS).replace(IPV4, HIDDEN_ADDRESS);
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
