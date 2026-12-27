// 공유 서버의 감시 에이전트 기록을 SSH로 가져와 이 컴퓨터에 둔다 (docs/servers.md 4장). 읽기만 하고, 설치나 켜기는 하지 않는다.
// Research PM의 rpm-agent가 이미 도는 서버면 그 기록을 읽는다 (rpm-agent.ts).
// 가져올 서버는 GLADOS_AGENT_SERVERS에 따로 적는다: 규칙만 켜려고 GLADOS_SHARED_SERVERS를 적었을 때는 접속하지 않게.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { digestRuns, type RunDigest } from "../work/runs.ts";
import { convertRpmEvent } from "./rpm-agent.ts";

/** 감시 에이전트가 있는 서버. */
export interface AgentServer {
	/** ~/.ssh/config의 별칭. _project.md의 code:에는 "<별칭>:~/폴더"로 적는다 */
	alias: string;
	/** 가져온 기록을 두는 폴더 (<날짜>.jsonl) */
	eventsDir: string;
}

/** ssh를 돌려 표준 출력을 돌려준다. 실패하면 stderr가 든 오류. (시험에서 바꿔 끼운다) */
export type RunSsh = (args: string[]) => Promise<string>;

/** GLADOS_AGENT_SERVERS(쉼표로 구분). ssh 옵션으로 읽힐 수 있는 이름은 뺀다. */
export function agentServersFromEnv(env: NodeJS.ProcessEnv): AgentServer[] {
	return (env.GLADOS_AGENT_SERVERS ?? "")
		.split(",")
		.map((alias) => alias.trim())
		.filter((alias) => /^\w[\w.-]*$/.test(alias))
		.map((alias) => ({ alias, eventsDir: join(homedir(), ".glados", "servers", alias, "events") }));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 마지막으로 가져온 날부터의 기록을 가져온다. 문제가 있으면 고칠 것을 적은 글, 없으면 undefined. */
export async function fetchAgentEvents(server: AgentServer, runSsh: RunSsh = openSsh): Promise<string | undefined> {
	await mkdir(server.eventsDir, { recursive: true });
	const last = (await readdir(server.eventsDir))
		.map((name) => name.replace(/\.jsonl$/, ""))
		.filter((day) => DAY.test(day))
		.sort()
		.at(-1);
	let output: string;
	try {
		output = await runSsh([...SSH_OPTIONS, "--", server.alias, readCommand(last)]);
	} catch (error) {
		return `${server.alias}: ${explain(error, server.alias)}`;
	}
	const days = new Map<string, string[]>();
	let watching = false;
	// rpm-agent의 기록이 시작되면 그 서버의 홈 폴더
	let rpmHome: string | undefined;
	for (const line of output.split("\n")) {
		const parsed = parseLine(line);
		if (parsed?.event === "agent" || parsed?.event === "rpm-agent") {
			watching ||= parsed.watching === true;
			if (typeof parsed.home === "string") rpmHome = parsed.home;
			continue;
		}
		const event = parsed !== undefined && rpmHome !== undefined ? convertRpmEvent(parsed, rpmHome) : parsed;
		if (event === undefined || typeof event.recorded !== "string") continue;
		const day = event.recorded.slice(0, 10);
		if (!DAY.test(day)) continue;
		days.set(day, [...(days.get(day) ?? []), JSON.stringify(event)]);
	}
	for (const [day, lines] of days) {
		// 쓰다가 멈춰도 깨진 파일이 남지 않게 옆에 쓰고 바꾼다
		const path = join(server.eventsDir, `${day}.jsonl`);
		const temp = `${path}.${randomUUID()}.tmp`;
		await writeFile(temp, `${lines.join("\n")}\n`);
		await rename(temp, path);
	}
	return watching ? undefined : `${server.alias}: 감시가 꺼져 있어 새 실행은 기록되지 않습니다`;
}

/** 서버에서 돌릴 명령: 있는 감시의 기록을 모두 표준 출력으로. 서버에는 아무것도 쓰지 않는다. last는 DAY 모양. */
function readCommand(last: string | undefined): string {
	const glados = `python3 ~/.glados-agent/glados_agent.py events${last === undefined ? "" : ` --from-day ${last}`}`;
	// pgrep이 이 명령 자신을 찾지 않게 [r]로 쓴다
	const watching = `pgrep -u "$(id -u)" -f "[r]pm-agent watch" >/dev/null && echo true || echo false`;
	const rpm = [
		`printf '{"event":"rpm-agent","home":"%s","watching":%s}\\n' "$HOME" "$(${watching})"`,
		`ls ~/.rpm/events | awk '$0 >= "${last ?? ""}"' | while read -r day; do cat ~/.rpm/events/"$day"; echo; done`,
	].join("; ");
	// 둘 다 없으면 GLaDOS 감시를 불러 "없다"는 오류를 그대로 받는다
	return `if [ -d ~/.rpm/events ]; then if [ -f ~/.glados-agent/glados_agent.py ]; then ${glados}; fi; ${rpm}; else ${glados}; fi`;
}

/** 여러 서버에서 차례로 가져온다. 문제마다 글 하나. */
export async function fetchAllAgentEvents(servers: AgentServer[], runSsh?: RunSsh): Promise<string[]> {
	const problems = await Promise.all(servers.map((server) => fetchAgentEvents(server, runSsh)));
	return problems.filter((problem) => problem !== undefined);
}

/** 가져와 둔 실행 기록. 어느 서버 것인지 적는다. */
export async function readServerRuns(server: AgentServer): Promise<RunDigest[]> {
	let names: string[];
	try {
		names = await readdir(server.eventsDir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
	const files = names.filter((name) => name.endsWith(".jsonl")).sort();
	const texts = await Promise.all(files.map((name) => readFile(join(server.eventsDir, name), "utf8")));
	return digestRuns(texts.join("")).map((run) => ({ ...run, server: server.alias }));
}

// 비밀번호를 묻지 않고, 모르는 서버 키는 받지 않는다 (처음 한 번은 연구원님이 터미널에서 ssh <별칭>)
const SSH_OPTIONS = [
	"-T",
	"-o",
	"BatchMode=yes",
	"-o",
	"StrictHostKeyChecking=yes",
	"-o",
	"ConnectTimeout=10",
	"-o",
	"ClearAllForwardings=yes",
];

const openSsh: RunSsh = async (args) => {
	const options = { timeout: 60_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true };
	return (await promisify(execFile)("ssh", args, options)).stdout;
};

/** ssh 오류를 고칠 것으로 (docs/servers.md 4장 "연결"). */
function explain(error: unknown, alias: string): string {
	const text = String((error as { stderr?: unknown }).stderr || error);
	if (/host key verification failed/i.test(text))
		return `서버 키를 모릅니다. 터미널에서 ssh ${alias}를 한 번 해 주세요`;
	if (/permission denied/i.test(text)) return "키 로그인이 안 됩니다. ssh-add나 IdentityFile을 확인해 주세요";
	if (/timed out|could not resolve|no route|refused/i.test(text)) return "연결되지 않습니다. VPN을 확인해 주세요";
	if (/no such file|can't open file|not found/i.test(text)) return "서버에 감시 에이전트가 없습니다";
	return text.trim().split("\n").at(-1) ?? "알 수 없는 오류";
}

function parseLine(line: string): Record<string, unknown> | undefined {
	try {
		const value: unknown = JSON.parse(line);
		return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
	} catch {
		return undefined;
	}
}
