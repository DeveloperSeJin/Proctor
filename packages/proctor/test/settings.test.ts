// 설정 바꾸기 시험: 틀린 값은 저장하지 않기, 다시 켜지 않고 적용하기, 토큰·포트는 그대로, 명령줄·환경 변수와의 앞뒤.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { type Settings, savedEnv } from "../src/settings-file.ts";
import { localHosts } from "../src/web/security.ts";
import { parseServerOptions, type ServerOptions, startServer } from "../src/web/server.ts";
import type { SettingsView } from "../src/web/settings.ts";

describe("settings from the web screen", () => {
	const port = 18793;
	const token = "settings-test-token";
	const base = `http://127.0.0.1:${port}`;
	let root = "";
	let path = "";
	let close: () => Promise<void> = async () => {};
	let settings: Settings;

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "proctor-settings-"));
		// 모델 목록을 읽는 Pi가 진짜 홈에 빈 파일을 만들지 않게
		process.env.PROCTOR_CODING_AGENT_DIR = join(root, "agent");
		path = join(root, "settings.json");
		for (const vault of ["old", "new"]) await mkdir(join(root, vault, "10_Projects", vault), { recursive: true });
		for (const vault of ["old", "new"])
			await writeFile(join(root, vault, "10_Projects", vault, "_project.md"), "---\nstatus: active\n---\n");
		const make = (saved: boolean): ServerOptions => {
			const env = { PROCTOR_VAULT: join(root, "old"), ...savedEnv(path) };
			const options = parseServerOptions(["--port", String(port), "--no-engine", "--no-daily"], env, saved);
			return {
				...options,
				ledgerPath: join(root, "ledger.json"),
				venueCheck: { ...options.venueCheck, statePath: join(root, "venue-checks.json") },
				settings: { path, reread: () => make(true) },
			};
		};
		const options = make(false);
		const server = await startServer({ ...options, access: { ...options.access, token } });
		close = server.close;
		settings = {
			model: "",
			vault: join(root, "new"),
			otherHomes: [join(root, "home")],
			daily: false,
			venueCheck: true,
			sharedServers: ["gpu1"],
			agentServers: [],
			webHosts: ["Lab.example.ts.net:8787"],
			screensaverMinutes: 12,
			language: "en",
		};
	});
	after(async () => {
		await close();
		await rm(root, { recursive: true, force: true });
	});

	const call = async (method: string, address: string, body?: unknown) => {
		const response = await fetch(base + address, {
			method,
			headers: { cookie: `proctor_token=${token}`, origin: base, "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		return { status: response.status, body: (await response.json()) as Record<string, unknown> };
	};
	const view = async () => (await call("GET", "/api/settings")).body as unknown as SettingsView;

	it("saves nothing when a value is wrong, and says which", async () => {
		const wrong: [Partial<Record<keyof Settings, unknown>>, string | undefined][] = [
			[{ vault: join(root, "none") }, "vault"],
			[{ otherHomes: ["home/me"] }, "otherHomes"],
			[{ agentServers: ["-oProxyCommand=x"] }, "agentServers"],
			[{ sharedServers: ["a b"] }, "sharedServers"],
			[{ webHosts: ["http://x/"] }, "webHosts"],
			[{ model: "none/none" }, "model"],
			[{ daily: "yes" }, undefined],
			[{ screensaverMinutes: -1 }, "screensaverMinutes"],
			[{ screensaverMinutes: 1.5 }, "screensaverMinutes"],
			[{ screensaverMinutes: null }, undefined],
			[{ language: "fr" }, undefined],
		];
		for (const [part, field] of wrong) {
			const { status, body } = await call("POST", "/api/settings", { ...settings, ...part });
			assert.deepEqual([status, body.field], [400, field]);
		}
		assert.deepEqual(savedEnv(path), {});
	});

	it("applies them at once, and keeps the address and token", async () => {
		assert.equal((await call("POST", "/api/settings", settings)).status, 200);
		assert.deepEqual((await view()).settings.vault, settings.vault);
		assert.equal((await call("GET", "/api/projects/new")).status, 200);
		assert.equal((await call("GET", "/api/projects/old")).status, 404);
		assert.deepEqual((await view()).settings.webHosts, ["lab.example.ts.net:8787"]);
		assert.deepEqual((await view()).localHosts, localHosts(port));
		assert.equal((await view()).settings.screensaverMinutes, 12);
		const page = await fetch(base, { headers: { cookie: `proctor_token=${token}` } });
		assert.match(await page.text(), /<html lang="en">.*data-screensaver="12"/);
		assert.equal((await view()).settings.language, "en");
		assert.doesNotMatch(await readFile(path, "utf8"), /token/i);
	});

	it("puts saved settings before the environment, and before options once they are saved", () => {
		const env = savedEnv(path);
		assert.equal(env.PROCTOR_OTHER_HOMES.split(delimiter)[0], join(root, "home"));
		const argv = ["--model", "a/b"];
		const saved = { ...env, PROCTOR_MODEL: "c/d", PROCTOR_DAILY: "on" };
		assert.equal(parseServerOptions(argv, saved).engine?.model, "a/b");
		assert.equal(parseServerOptions(argv, saved, true).engine?.model, "c/d");
		assert.equal(parseServerOptions(["--no-daily"], saved, true).work?.daily, true);
		assert.equal(parseServerOptions([], env).work?.daily, false);
		assert.equal(parseServerOptions([], {}).language, "ko");
		assert.equal(parseServerOptions([], env).language, "en");
		assert.equal(parseServerOptions([], {}).screensaverMinutes, 5);
		assert.equal(parseServerOptions([], { PROCTOR_SCREENSAVER: "x" }).screensaverMinutes, 5);
		assert.equal(parseServerOptions([], { PROCTOR_SCREENSAVER: "0" }).screensaverMinutes, 0);
	});
});
