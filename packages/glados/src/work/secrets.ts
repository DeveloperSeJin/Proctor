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
