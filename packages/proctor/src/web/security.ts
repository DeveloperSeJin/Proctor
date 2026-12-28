// 웹 서버 접근 규칙 (docs/design.md 10장): 127.0.0.1에만 열고, 토큰 + Host·Origin 검사.
// 아무 웹페이지나 브라우저를 통해 127.0.0.1로 요청을 보낼 수 있어서(DNS rebinding·CSRF), 쿠키만으로는 막지 않는다.
import { randomBytes, timingSafeEqual } from "node:crypto";

/** 접근 설정. allowedHosts는 Host 머리글에 올 수 있는 "이름:포트" (Tailscale 이름은 설정으로 더한다). */
export interface AccessConfig {
	token: string;
	allowedHosts: string[];
}

/** 판단에 쓰는 요청 정보. */
export interface RequestInfo {
	method: string;
	url: string;
	host: string | undefined;
	origin: string | undefined;
	cookie: string | undefined;
	authorization: string | undefined;
}

/** 판단. sign-in = 주소의 토큰이 맞음 → 쿠키를 주고 토큰을 뺀 주소로 다시 보냄. */
export type AccessDecision =
	| { kind: "allow" }
	| { kind: "sign-in"; location: string }
	| { kind: "deny"; status: 401 | 403; reason: string };

/** 쿠키 이름. */
export const TOKEN_COOKIE = "proctor_token";

/** 요청 하나를 허락할지 정한다. */
export function checkAccess(request: RequestInfo, config: AccessConfig): AccessDecision {
	if (request.host === undefined || !config.allowedHosts.includes(request.host.toLowerCase()))
		return { kind: "deny", status: 403, reason: "unknown host" };
	const safeMethod = request.method === "GET" || request.method === "HEAD";
	if (request.origin !== undefined && !allowedOrigins(config).includes(request.origin.toLowerCase()))
		return { kind: "deny", status: 403, reason: "unknown origin" };
	// 바꾸는 요청은 Origin이 있어야 한다 (브라우저는 fetch POST에 늘 붙인다)
	if (!safeMethod && request.origin === undefined) return { kind: "deny", status: 403, reason: "missing origin" };
	if (sameToken(bearerToken(request.authorization), config.token)) return { kind: "allow" };
	if (sameToken(cookieValue(request.cookie, TOKEN_COOKIE), config.token)) return { kind: "allow" };
	const url = new URL(request.url, "http://local");
	if (safeMethod && sameToken(url.searchParams.get("token") ?? undefined, config.token)) {
		url.searchParams.delete("token");
		return { kind: "sign-in", location: `${url.pathname}${url.search}` };
	}
	return { kind: "deny", status: 401, reason: "missing or wrong token" };
}

/** 새 토큰 (서버를 켤 때마다). */
export function newToken(): string {
	return randomBytes(32).toString("base64url");
}

/** 토큰 쿠키. 자바스크립트가 못 읽고(HttpOnly), 다른 사이트에서 온 요청에는 붙지 않는다(SameSite=Strict). */
export function tokenCookie(token: string): string {
	return `${TOKEN_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`;
}

/** 127.0.0.1에 열었을 때 기본으로 받는 Host. */
export function localHosts(port: number): string[] {
	return [`127.0.0.1:${port}`, `localhost:${port}`];
}

function allowedOrigins(config: AccessConfig): string[] {
	return config.allowedHosts.flatMap((host) => [`http://${host}`, `https://${host}`]);
}

function bearerToken(header: string | undefined): string | undefined {
	return header?.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : undefined;
}

function cookieValue(header: string | undefined, name: string): string | undefined {
	for (const part of header?.split(";") ?? []) {
		const [key, ...rest] = part.trim().split("=");
		if (key === name) return rest.join("=");
	}
	return undefined;
}

/** 시간 차로 토큰을 알아내지 못하게 같은 시간에 비교한다. */
function sameToken(given: string | undefined, expected: string): boolean {
	if (given === undefined) return false;
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}
