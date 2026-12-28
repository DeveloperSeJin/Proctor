// 웹 서버의 응답·본문 도구: 보안 머리글을 늘 붙여 보내고, JSON 본문을 크기 제한 안에서 읽는다.
import type { IncomingMessage, ServerResponse } from "node:http";

// 브라우저가 보내는 JSON 본문 상한 (연구노트 한 편까지 들어가게)
const MAX_BODY_BYTES = 1024 * 1024;

/** 본문을 그대로. maxBytes보다 크면 undefined. */
export async function readBytes(request: IncomingMessage, maxBytes: number): Promise<Buffer | undefined> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request) {
		size += (chunk as Buffer).length;
		if (size > maxBytes) return undefined;
		chunks.push(chunk as Buffer);
	}
	return Buffer.concat(chunks);
}

/** 본문을 JSON 객체로. 크거나 깨졌으면 빈 객체 (각 경로가 필요한 값을 다시 확인한다). */
export async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
	const body = await readBytes(request, MAX_BODY_BYTES);
	try {
		const value: unknown = JSON.parse(body?.toString("utf8") ?? "{}");
		return typeof value === "object" && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

/** 모든 응답에 붙는 머리글: 다른 곳의 스크립트·틀(iframe) 금지. */
export function securityHeaders(): Record<string, string> {
	return {
		"content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
	};
}

/** 글이나 파일 응답. */
export function sendText(response: ServerResponse, status: number, type: string, body: string | Uint8Array): void {
	response.writeHead(status, { "content-type": type, "cache-control": "no-store", ...securityHeaders() });
	response.end(body);
}

/** JSON 응답. */
export function sendJson(response: ServerResponse, status: number, body: unknown): void {
	sendText(response, status, "application/json; charset=utf-8", JSON.stringify(body));
}

/** 본문의 글 값 하나 (없거나 글이 아니면 undefined). */
export function stringField(body: Record<string, unknown>, name: string): string | undefined {
	const value = body[name];
	return typeof value === "string" ? value : undefined;
}
