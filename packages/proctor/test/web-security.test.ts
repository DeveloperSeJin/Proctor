// 웹 서버 접근 규칙 시험: 순수 판단(checkAccess)과, 엔진 없이 띄운 실제 서버에 보내는 요청.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { type AccessConfig, checkAccess, localHosts, type RequestInfo } from "../src/web/security.ts";
import { startServer } from "../src/web/server.ts";

const CONFIG: AccessConfig = { token: "secret-token", allowedHosts: localHosts(8787) };

const base: RequestInfo = {
	method: "GET",
	url: "/api/today",
	host: "127.0.0.1:8787",
	origin: undefined,
	cookie: "proctor_token=secret-token",
	authorization: undefined,
};

describe("checkAccess", () => {
	it("allows the right cookie or bearer token", () => {
		assert.deepEqual(checkAccess(base, CONFIG), { kind: "allow" });
		assert.deepEqual(checkAccess({ ...base, cookie: undefined, authorization: "Bearer secret-token" }, CONFIG), {
			kind: "allow",
		});
	});

	it("refuses unknown hosts even with the token (DNS rebinding)", () => {
		assert.equal(checkAccess({ ...base, host: "evil.example:8787" }, CONFIG).kind, "deny");
		assert.equal(checkAccess({ ...base, host: undefined }, CONFIG).kind, "deny");
	});

	it("refuses other origins and POSTs without an origin (CSRF)", () => {
		assert.equal(checkAccess({ ...base, origin: "http://evil.example" }, CONFIG).kind, "deny");
		assert.equal(checkAccess({ ...base, method: "POST" }, CONFIG).kind, "deny");
		assert.deepEqual(checkAccess({ ...base, method: "POST", origin: "http://127.0.0.1:8787" }, CONFIG), {
			kind: "allow",
		});
	});

	it("refuses a wrong or missing token", () => {
		assert.deepEqual(checkAccess({ ...base, cookie: "proctor_token=nope" }, CONFIG), {
			kind: "deny",
			status: 401,
			reason: "missing or wrong token",
		});
	});

	it("signs in from the token in the address and strips it", () => {
		assert.deepEqual(checkAccess({ ...base, url: "/?token=secret-token&x=1", cookie: undefined }, CONFIG), {
			kind: "sign-in",
			location: "/?x=1",
		});
	});
});

describe("web server", () => {
	const port = 18787;
	const token = "server-test-token";
	let vault = "";
	let close: () => Promise<void> = async () => {};

	before(async () => {
		vault = await mkdtemp(join(tmpdir(), "proctor-web-"));
		const server = await startServer({
			port,
			vaultRoot: vault,
			ledgerPath: join(vault, "ledger.json"),
			access: { token, allowedHosts: localHosts(port) },
			engine: undefined,
			work: undefined,
			venueCheck: { auto: false, statePath: "unused-venue-checks.json" },
		});
		close = server.close;
	});

	after(async () => {
		await close();
		await rm(vault, { recursive: true, force: true });
	});

	const get = (path: string, headers: Record<string, string>) =>
		new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((done, fail) => {
			const req = request({ host: "127.0.0.1", port, path, headers }, (res) => {
				let body = "";
				res.on("data", (chunk) => {
					body += chunk;
				});
				res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
			});
			req.on("error", fail);
			req.end();
		});

	it("refuses requests without the token", async () => {
		assert.equal((await get("/api/today", { host: `127.0.0.1:${port}` })).status, 401);
	});

	it("refuses a foreign Host header", async () => {
		const response = await get("/api/today", { host: "attacker.example", cookie: `proctor_token=${token}` });
		assert.equal(response.status, 403);
	});

	it("sets the cookie from the printed address and serves today", async () => {
		const signIn = await get(`/?token=${token}`, { host: `127.0.0.1:${port}` });
		assert.equal(signIn.status, 303);
		assert.match(String(signIn.headers["set-cookie"]), /proctor_token=server-test-token; HttpOnly; SameSite=Strict/);
		const today = await get("/api/today", { host: `localhost:${port}`, cookie: `proctor_token=${token}` });
		assert.equal(today.status, 200);
		assert.equal(JSON.parse(today.body).vault, "ok");
		assert.match(String(today.headers["content-security-policy"]), /frame-ancestors 'none'/);
	});
});
