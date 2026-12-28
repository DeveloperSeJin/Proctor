// 화면 글의 언어. 코드에는 한국어로 적고 t`…`로 감싸면, 영어를 고른 때에 english.ts의 글로 바뀐다.
// 화면 코드도 쓰므로 node:*를 쓰지 않는다. 볼트에 쓰는 글(작업 기록 등)은 언어와 상관없이 한국어다.
import { ENGLISH } from "./english.ts";

export const LANGUAGES = ["ko", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

let current: Language | undefined;

/** 지금 언어. 정하지 않았으면(터미널에서 켠 Proctor) 환경 변수 PROCTOR_LANGUAGE. */
export function language(): Language {
	return current ?? languageFrom(globalThis.process?.env.PROCTOR_LANGUAGE);
}

export function setLanguage(next: Language): void {
	current = next;
}

/** 밖에서 온 값을 언어로. 모르는 값은 한국어. */
export function languageFrom(value: unknown): Language {
	return LANGUAGES.find((known) => known === value) ?? "ko";
}

/** 화면에 보일 글. 값이 든 자리는 사전에서 {0}, {1}…로 찾는다. 부를 때의 언어로 정해지므로 모듈의 상수에는 쓰지 않는다 (say를 쓴다). */
export function t(texts: TemplateStringsArray, ...values: unknown[]): string {
	return translate(
		texts.reduce((all, text, index) => `${all}{${index - 1}}${text}`),
		values.map(String),
	);
}

/**
 * 상수로 둔 글이나 정해진 이름("논문 마감")을 지금 언어로. 사전에 없으면(연구원님이 적은 글) 그대로.
 * 한국어는 같은데 영어가 다른 글은 sense로 가른다: 사전에 "할 일|status"처럼 적는다.
 */
export function say(text: string, sense?: string): string {
	if (language() !== "en") return text;
	const key = [`${text}|${sense}`, text].find((known) => Object.hasOwn(ENGLISH, known));
	return key === undefined ? text : ENGLISH[key];
}

// {0}은 첫 값, {0:day|days}는 첫 값이 1이면 day, 아니면 days
function translate(korean: string, values: string[]): string {
	return say(korean).replace(/\{(\d+)(?::([^|}]*)\|([^}]*))?\}/g, (_match, index: string, one?: string, many = "") => {
		const value = values[Number(index)];
		if (one === undefined) return value;
		return value === "1" ? one : many;
	});
}
