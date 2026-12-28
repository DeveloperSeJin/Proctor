// 공유 서버 기록 가져오기 시험: 가짜 ssh로 (진짜 서버에는 접속하지 않는다).
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it, mock } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { type AgentServer, agentServersFromEnv, fetchAgentEvents, readServerRuns } from "../src/servers/agent-runs.ts";
import { exceededLimits } from "../src/servers/limits.ts";
import { scheduleAgentFetch } from "../src/web/work-routes.ts";
import { collectWork } from "../src/work/collect.ts";
import { digestRuns } from "../src/work/runs.ts";
import { renderWorkLog } from "../src/work/work-log.ts";

const DAY = "2026-12-01";
const agent = (watching: boolean) => JSON.stringify({ event: "agent", version: "0.1.0", watching });
const start = (run: string, recorded: string) =>
	JSON.stringify({
		event: "start",
		run,
		at: `${DAY}T12:00:00.000Z`,
		recorded,
		command: "python train.py",
		cwd: "/home/me/eeg/src",
		home: "/home/me",
	});

describe("agentServersFromEnv", () => {
	it("connects nowhere unless asked, and drops names ssh would read as options", () => {
		assert.deepEqual(agentServersFromEnv({ PROCTOR_SHARED_SERVERS: "gpu1" }), []);
		const servers = agentServersFromEnv({ PROCTOR_AGENT_SERVERS: "gpu1, -oProxyCommand=x, a b" });
		assert.deepEqual(
			servers.map((server) => server.alias),
			["gpu1"],
		);
	});
});

describe("exceededLimits", () => {
	// 2026-12-02는 수요일
	const time = (hour: number, day = 2) => new Date(2026, 11, day, hour).toISOString();
	const runs = (...given: { run: string; start: string; gpus: string[]; end?: string }[]) =>
		digestRuns(
			given
				.flatMap(({ run, start: at, gpus, end }) => [
					{ event: "start", run, at, command: `python ${run}.py`, cwd: "/x" },
					{ event: "gpus", run, at, gpus },
					...(end === undefined ? [] : [{ event: "end", run, at: end, seconds: 1, gpus }]),
				])
				.map((event) => JSON.stringify(event))
				.join("\n"),
		);
	const found = (now: string, ...given: Parameters<typeof runs>) =>
		exceededLimits("gpu1", runs(...given), new Date(now));

	it("allows one GPU in weekday hours and two otherwise", () => {
		const two = { run: "a", start: time(10), gpus: ["0", "1"] };
		assert.match(found(time(11), two)[0], /GPU 2장.*한도 1장/);
		assert.deepEqual(found(time(20), { ...two, start: time(19) }), []);
		assert.deepEqual(found(time(11, 5), { ...two, start: time(10, 5) }), []);
	});

	it("reports long runs by when they started, and only while they run", () => {
		const run = { run: "a", start: time(10), gpus: [] };
		assert.deepEqual(found(time(13), run), []);
		assert.match(found(time(15), run)[0], /5시간째.*한도 4시간.*python a.py/);
		assert.deepEqual(found(time(15), { ...run, end: time(15) }), []);
		assert.deepEqual(found(time(6, 3), { ...run, start: time(20) }), []);
	});

	it("counts GPU hours since midnight, finished runs too", () => {
		const night = { run: "a", start: time(20, 1), gpus: ["0", "1"], end: time(6) };
		assert.deepEqual(found(time(8), night), []);
		assert.match(found(time(8), night, { run: "b", start: time(7), gpus: ["0"] })[0], /오늘 13.0 GPU시간/);
	});
});

describe("fetchAgentEvents", () => {
	let root = "";
	let server: AgentServer = { alias: "gpu1", eventsDir: "" };

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "proctor-agent-runs-"));
		server = { alias: "gpu1", eventsDir: join(root, "events") };
	});

	after(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("keeps a copy per day and then asks only from the last day", async () => {
		const asked: string[][] = [];
		const reply = [agent(true), start("a", `${DAY}T21:00:00+09:00`), start("x", "../../evil"), "broken"].join("\n");
		const ssh = async (args: string[]) => {
			asked.push(args);
			return reply;
		};
		assert.equal(await fetchAgentEvents(server, ssh), undefined);
		assert.equal(await fetchAgentEvents(server, ssh), undefined);
		assert.deepEqual(await readdir(server.eventsDir), [`${DAY}.jsonl`]);
		assert.equal((await readFile(join(server.eventsDir, `${DAY}.jsonl`), "utf8")).split("\n").length, 2);
		assert.ok(asked[0].includes("BatchMode=yes") && asked[0].includes("StrictHostKeyChecking=yes"));
		assert.match(asked[0].at(-1) ?? "", /proctor_agent\.py events; fi/);
		assert.match(asked[1].at(-1) ?? "", /proctor_agent\.py events --from-day 2026-12-01; fi/);
	});

	it("reads the older rpm-agent's records, without its guessed exit codes", async () => {
		const rpm = { alias: "gpu3", eventsDir: join(root, "rpm") };
		const ts = `${DAY}T12:00:00+09:00`;
		const reply = [
			{ event: "rpm-agent", home: "/home/me_x/", watching: true },
			{
				t: "start",
				id: "a-1",
				ts,
				cwd: "/home/me_x/eeg",
				cmd: "python t.py --api_key abcdef123",
				logs: ["/home/me_x/l"],
			},
			{ t: "git", id: "a-1", ts, commit: "0123456789", dirty: 2 },
			{ t: "gpu", id: "a-1", ts, gpus: "0,2" },
			{
				t: "end",
				id: "a-1",
				ts,
				sec: 60,
				exit: 0,
				exit_guess: true,
				tail: ["loss 1.2", " 59%|█▌ | 59/100 [00:59<00:41, 1.0it/s]", " 60%|██ | 60/100 [01:00<00:40, 1.0it/s]"],
				metrics: { acc: "1" },
			},
		];
		const text = [...reply.map((event) => JSON.stringify(event)), "", "\0\0"].join("\n");
		assert.equal(await fetchAgentEvents(rpm, async () => text), undefined);
		const [run] = await readServerRuns(rpm);
		assert.equal(run.command, "python t.py --api_key [가림]");
		assert.deepEqual(
			[run.home, run.server, run.commit, run.dirty, run.gpus],
			["/home/me_x", "gpu3", "0123456789", true, ["0", "2"]],
		);
		assert.deepEqual([run.end?.exitCode, run.end?.metrics], [undefined, []]);
		const log = renderWorkLog("P", DAY, [], [run], [], ["/home/me_x"]);
		assert.match(log, /로그 끝 \(2줄\)\n> ```text\n> loss 1\.2\n> {2}60%/);
		assert.match(log, /종료 코드 모름/);
	});

	it("says what to fix", async () => {
		const failing = (stderr: string) => async () => {
			throw Object.assign(new Error("ssh"), { stderr });
		};
		for (const [stderr, message] of [
			["Host key verification failed.", /ssh gpu1/],
			["me@gpu1: Permission denied (publickey).", /ssh-add/],
			["ssh: connect to host x port 22: Connection timed out", /VPN/],
			["python3: can't open file '/x': No such file", /에이전트가 없습니다/],
		] as const)
			assert.match((await fetchAgentEvents(server, failing(stderr))) ?? "", message);
		assert.match((await fetchAgentEvents(server, async () => agent(false))) ?? "", /감시가 꺼져/);
	});

	it("fetches every 10 minutes, reports a problem once, and stops", async () => {
		mock.timers.enable({ apis: ["setInterval"] });
		// 켜짐 → 꺼짐 → 꺼짐 → 켜짐 → 꺼짐
		const watching = [true, false, false, true, false, true];
		let calls = 0;
		let done: () => void = () => {};
		const problems: unknown[] = [];
		const servers = [{ alias: "gpu2", eventsDir: join(root, "polled") }];
		const stop = scheduleAgentFetch(
			{ servers },
			(problem) => problems.push(problem),
			async (args) => {
				// 세션 목록을 묻는 연결 (agent-sessions.ts). 세션이 없는 서버다
				if (args.at(-1)?.includes(".claude/projects")) return "";
				setTimeout(done, 100);
				return agent(watching[calls++]);
			},
		);
		try {
			mock.timers.tick(9 * 60_000);
			await settle();
			assert.equal(calls, 0);
			for (let round = 0; round < 5; round++) {
				const finished = new Promise<void>((resolve) => {
					done = resolve;
				});
				mock.timers.tick(round === 0 ? 60_000 : 10 * 60_000);
				await finished;
			}
			assert.equal(calls, 5);
			assert.equal(problems.length, 2);
			stop();
			mock.timers.tick(60 * 60_000);
			await settle();
			assert.equal(calls, 5);
		} finally {
			stop();
			mock.timers.reset();
		}
	});

	it("puts the server's runs in the project linked as <alias>:<folder>", async () => {
		const vault = join(root, "vault");
		for (const [name, code] of [
			["EEG", "gpu1:~/eeg"],
			["Local", "~/eeg"],
		]) {
			await mkdir(join(vault, "10_Projects", name), { recursive: true });
			await writeFile(join(vault, "10_Projects", name, "_project.md"), `---\ncode: [${code}]\n---\n`);
		}
		const options = {
			vaultRoot: vault,
			date: DAY,
			ledgerPath: join(root, "ledger.json"),
			homes: [],
			servers: [server],
			githubDir: join(root, "github"),
		};
		const { projects } = await collectWork(options);
		assert.deepEqual(
			projects.map((project) => [project.project, project.runs]),
			[
				["EEG", 1],
				["Local", 0],
			],
		);
		const log = () => readFile(join(vault, projects[0].file ?? ""), "utf8");
		assert.match(await log(), /폴더: `gpu1:~\/eeg\/src`/);
		// 폴더를 code:에서 빼도 이미 적은 실행은 남고, 다른 프로젝트로 옮기면 옮겨 간다
		const link = (name: string, code: string) =>
			writeFile(join(vault, "10_Projects", name, "_project.md"), `---\ncode: [${code}]\n---\n`);
		await link("EEG", "gpu1:~/other");
		assert.deepEqual(
			(await collectWork(options)).projects.map((project) => [project.runs, project.outcome]),
			[
				[1, "same"],
				[0, "nothing"],
			],
		);
		await link("Local", "gpu1:~/eeg");
		assert.equal((await collectWork(options)).projects[1].outcome, "written");
	});
});
