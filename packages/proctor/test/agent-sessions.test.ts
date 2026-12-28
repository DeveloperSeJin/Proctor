// 서버에서 켠 에이전트의 세션 시험: 가짜 ssh로 늘어난 부분만 가져오기, 이상한 경로 막기, 프로젝트에 묶기.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fetchAgentSessions, serverHomes } from "../src/servers/agent-sessions.ts";
import { ServerWatch } from "../src/web/work-routes.ts";
import { listAgents } from "../src/work/agents.ts";
import { collectWork } from "../src/work/collect.ts";
import { readTurns } from "../src/work/turns.ts";

const DAY = "2026-12-01";
const PATH = ".claude/projects/-home-r-kim-eeg/s1.jsonl";
const entry = (type: string, minute: number, content: unknown) =>
	`${JSON.stringify({ type, timestamp: `${DAY}T11:${minute}:00.000Z`, cwd: "/home/r.kim/eeg/src", gitBranch: "main", message: { content } })}\n`;

describe("agent sessions on a shared server", () => {
	let root = "";
	// 서버의 파일들과, 받은 명령들
	const remote = new Map<string, string>();
	const commands: string[] = [];
	let live = "";
	const mtime = Date.parse(`${DAY}T12:00:00Z`) / 1000;
	const ssh = async (args: string[]): Promise<string> => {
		const command = args.at(-1) ?? "";
		commands.push(command);
		if (command.includes("find .claude/projects")) {
			const files = [...remote].map(([path, text]) =>
				JSON.stringify({ path, size: Buffer.byteLength(text), mtime }),
			);
			return `{"home":"/home/r.kim/"}\n${files.join("\n")}\n${live}\n`;
		}
		return [...command.matchAll(/echo (\S+); tail -c \+(\d+) (\S+) \| head -c (\d+); echo/g)]
			.map(([, marker, from, path, length]) => {
				const bytes = Buffer.from(remote.get(path) ?? "").subarray(Number(from) - 1);
				return `${marker}\n${bytes.subarray(0, Number(length)).toString("utf8")}\n`;
			})
			.join("");
	};
	const server = () => ({ alias: "gpu1", eventsDir: join(root, "gpu1", "events") });

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "proctor-remote-"));
		await mkdir(join(root, "vault", "10_Projects", "EEG"), { recursive: true });
		await writeFile(join(root, "vault", "10_Projects", "EEG", "_project.md"), "---\ncode: [gpu1:~/eeg]\n---\n");
	});
	after(() => rm(root, { recursive: true, force: true }));

	it("copies only what is new, and never writes outside its folder", async () => {
		const first = entry("user", 10, "돌려 줘");
		const second = entry("assistant", 11, [{ type: "text", text: "BLEU 17.7입니다" }]);
		remote.set(PATH, first + second.slice(0, 20));
		remote.set(".claude/projects/../../../evil.jsonl", "{}\n");
		remote.set(".claude/projects/a;reboot/x.jsonl", "{}\n");
		assert.equal(await fetchAgentSessions(server(), ssh), undefined);
		const copy = join(root, "gpu1", "home", PATH);
		assert.equal(await readFile(copy, "utf8"), first);
		remote.set(PATH, first + second);
		await fetchAgentSessions(server(), ssh);
		assert.equal(await readFile(copy, "utf8"), first + second);
		assert.match(commands.at(-1) ?? "", new RegExp(`tail -c \\+${Buffer.byteLength(first) + 1} `));
		assert.doesNotMatch(commands.join("\n"), /evil|reboot/);
		// 바뀐 것이 없으면 목록만 본다
		const count = commands.length;
		await fetchAgentSessions(server(), ssh);
		assert.equal(commands.length, count + 1);
	});

	it("puts them in the project linked as <alias>:<folder>, without the server's user name", async () => {
		const options = {
			vaultRoot: join(root, "vault"),
			date: DAY,
			ledgerPath: join(root, "ledger.json"),
			homes: [],
			servers: [server()],
			githubDir: join(root, "github"),
		};
		const { projects } = await collectWork(options);
		assert.deepEqual([projects[0].sessions, projects[0].outcome], [1, "written"]);
		const log = await readFile(join(root, "vault", projects[0].file ?? ""), "utf8");
		assert.match(log, /- 폴더: `gpu1:~\/eeg\/src` · 브랜치: `main`/);
		assert.match(log, /- 원본: `gpu1:~\/\.claude\/projects\/\*-eeg\/s1\.jsonl`/);
		assert.doesNotMatch(log, /r.kim/);
		const [home] = await serverHomes([server()]);
		const [turn] = await readTurns(home, ["/home/r.kim/eeg"], new Date(DAY));
		assert.deepEqual([turn.answer, turn.server], ["BLEU 17.7입니다", "gpu1"]);
		await writeFile(join(root, "vault", "10_Projects", "EEG", "_project.md"), "---\ncode: [~/eeg]\n---\n");
		assert.deepEqual((await collectWork(options)).unmatched, [{ cwd: "gpu1:~/eeg/src", sessions: 1 }]);
	});

	it("shows an agent as open only while its process is the same one", async () => {
		const running = (start: string) =>
			JSON.stringify({ start, session: { pid: 1, procStart: "77", sessionId: "s1", status: "busy" } });
		const list = async () => {
			await fetchAgentSessions(server(), ssh);
			const now = new Date(mtime * 1000);
			return (await listAgents({ vaultRoot: join(root, "vault"), homes: [], servers: [server()], now })).agents;
		};
		live = running("77");
		const [open] = await list();
		assert.deepEqual([open.state, open.server?.alias], ["working", "gpu1"]);
		live = running("78");
		assert.equal((await list())[0].state, "closed");
	});
});

describe("ServerWatch", () => {
	it("looks at a server once a minute at most, and waits after a failure", async () => {
		const watch = new ServerWatch();
		const folder = await mkdtemp(join(tmpdir(), "proctor-watch-"));
		after(() => rm(folder, { recursive: true, force: true }));
		const servers = [{ alias: "gpu1", eventsDir: join(folder, "events") }];
		let calls = 0;
		let runCalls = 0;
		let fails = false;
		const look = (minute: number) =>
			watch.refresh(servers, minute * 60_000, async (args) => {
				// 감시가 꺼져 있다는 답("")이어도 세션을 보는 간격은 그대로다
				if (args.at(-1)?.includes("find .claude/projects")) calls++;
				else runCalls++;
				if (fails) throw new Error("Connection timed out");
				return "";
			});
		await Promise.all([look(20), look(20), look(20.5)]);
		assert.equal(calls, 1);
		await look(20.9);
		assert.equal(calls, 1);
		fails = true;
		await look(21);
		await look(25);
		assert.equal(calls, 2);
		await look(31);
		assert.equal(calls, 3);
		assert.equal(runCalls, 3);
	});
});
