// 공유 서버에서 켠 AI 에이전트(Claude Code, Codex)의 세션 기록을 SSH로 가져와 이 컴퓨터에 둔다 (docs/servers.md 4장).
// 서버에서는 읽기만 하고, 연구원님 자신의 홈 폴더만 본다. 파일은 뒤에 덧붙기만 하므로 늘어난 부분만 가져온다.
// 복사본은 ~/.proctor/servers/<별칭>/home에 서버의 홈과 같은 모양으로 두어, 이 컴퓨터의 세션과 같은 코드가 읽는다 (work/homes.ts).
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { LiveSession } from "../work/agents.ts";
import { normalizeFolder } from "../work/folder.ts";
import { type WorkHome, workHome } from "../work/homes.ts";
import { isRecord, jsonLines } from "../work/sessions.ts";
import { type AgentServer, explain, fetchAgentEvents, openSsh, type RunSsh, SSH_OPTIONS } from "./agent-runs.ts";

/** 마지막으로 가져온 때의 서버. */
export interface ServerState {
	/** 서버의 홈 폴더 */
	homeDir: string;
	/** 가져온 때 (ISO) */
	checked: string;
	/** 그때 켜져 있던 Claude Code 세션 (세션 id → 상태) */
	live: Record<string, LiveSession>;
}

// 옛 이름 그대로 둔다: 바꾸면 이미 받은 세션 기록을 서버에서 처음부터 다시 받는다
const STATE_FILE = "glados-server.json";

function mirrorRoot(server: AgentServer): string {
	return join(dirname(server.eventsDir), "home");
}

/** 세션을 가져와 둔 서버들을 홈으로. 아직 가져온 적이 없는 서버는 뺀다. */
export async function serverHomes(servers: AgentServer[]): Promise<WorkHome[]> {
	const homes = await Promise.all(
		servers.map(async (server) => {
			const home = { ...workHome(mirrorRoot(server)), server: server.alias };
			const state = await serverState(home);
			return state === undefined ? undefined : { ...home, homeDir: state.homeDir };
		}),
	);
	return homes.filter((home) => home !== undefined);
}

/** 서버의 홈이면 마지막으로 가져온 때의 모습. */
export async function serverState(home: WorkHome): Promise<ServerState | undefined> {
	if (home.server === undefined) return undefined;
	try {
		return JSON.parse(await readFile(join(home.root, STATE_FILE), "utf8")) as ServerState;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

/** 여러 서버에서 실행 기록과 세션을 가져온다. 문제마다 글 하나. */
export async function fetchFromServers(servers: AgentServer[], runSsh?: RunSsh): Promise<string[]> {
	const problems = await Promise.all(
		servers.flatMap((server) => [fetchAgentEvents(server, runSsh), fetchAgentSessions(server, runSsh)]),
	);
	// 연결이 안 되면 둘 다 같은 말을 한다
	return [...new Set(problems.filter((problem) => problem !== undefined))];
}

/** 서버에 있는 세션 파일 하나. */
interface RemoteFile {
	path: string;
	size: number;
	/** 초 */
	mtime: number;
}

/** 세션 파일들의 새 부분을 가져온다. 문제가 있으면 고칠 것을 적은 글, 없으면 undefined. */
export async function fetchAgentSessions(server: AgentServer, runSsh: RunSsh = openSsh): Promise<string | undefined> {
	const root = mirrorRoot(server);
	const run = (command: string) => runSsh([...SSH_OPTIONS, "-C", "--", server.alias, command]);
	try {
		const { state, files } = readList(await run(LIST_COMMAND));
		if (state === undefined) return undefined;
		await copyNew(files, root, run);
		await mkdir(root, { recursive: true });
		await writeWhole(join(root, STATE_FILE), JSON.stringify(state));
		return undefined;
	} catch (error) {
		return `${server.alias}: ${explain(error, server.alias)}`;
	}
}

// 홈 폴더, 최근 세션 파일들(30일을 따라잡으므로 31일), 켜진 세션들. 켜진 세션은 프로세스의 시작 시각까지 맞는지 여기서 본다.
// 세션 폴더의 .key 파일은 비밀이라 이름이 <숫자>.json인 것만 연다. 다른 사람 프로세스는 보지 않는다.
const LIST_COMMAND = [
	"cd ~ || exit 1",
	`printf '{"home":"%s"}\\n' "$HOME"`,
	`{ find .claude/projects -mindepth 2 -maxdepth 2 -type f -name '*.jsonl' -mtime -31 -printf '{"path":"%p","size":%s,"mtime":%T@}\\n'`,
	`find .codex/sessions .codex/archived_sessions .codex/session_index.jsonl -type f -name '*.jsonl' -mtime -31 -printf '{"path":"%p","size":%s,"mtime":%T@}\\n'`,
	`find .claude/sessions -maxdepth 1 -type f -name '[0-9]*.json' | while read -r file; do pid=$(basename "$file" .json); printf '{"start":"%s","session":' "$(sed 's/.*) //' "/proc/$pid/stat" | cut -d' ' -f20)"; tr -d '\\n' < "$file"; echo '}'; done; } 2>/dev/null`,
	"true",
].join("; ");

// 서버가 준 경로를 이 컴퓨터의 파일 이름으로 쓰므로 모양을 확인한다 (셸 명령에도 그대로 들어간다)
const SESSION_PATH = /^\.(?:claude|codex)(?:\/\w[\w.-]*|\/-[\w.-]*)+\.jsonl$/;

function readList(output: string): { state: ServerState | undefined; files: RemoteFile[] } {
	let homeDir: string | undefined;
	const live: ServerState["live"] = {};
	const files: RemoteFile[] = [];
	for (const { home, path, size, mtime, start, session } of jsonLines(output)) {
		// 끝에 /가 붙은 홈이면 기록에서 홈 경로(사용자 이름)를 가리지 못한다
		if (typeof home === "string") homeDir = normalizeFolder(home);
		if (typeof path === "string" && typeof size === "number" && typeof mtime === "number" && SESSION_PATH.test(path))
			files.push({ path, size, mtime });
		if (!isRecord(session) || typeof session.sessionId !== "string" || String(session.procStart) !== start) continue;
		live[session.sessionId] = {
			cwd: typeof session.cwd === "string" ? session.cwd : undefined,
			status: typeof session.status === "string" ? session.status : "idle",
		};
	}
	const state = homeDir === undefined ? undefined : { homeDir, checked: new Date().toISOString(), live };
	return { state, files };
}

// 한 번에 가져오는 양. 60초 안에 끝나고 기억도 적게 쓰게 나눈다
const ROUND_BYTES = 32 * 1024 * 1024;

async function copyNew(files: RemoteFile[], root: string, run: (command: string) => Promise<string>): Promise<void> {
	const waiting: (RemoteFile & { have: number })[] = [];
	for (const file of files) {
		const have = await stat(join(root, file.path)).then(
			(found) => found.size,
			() => 0,
		);
		// 줄었으면 다시 쓴 파일이다. 처음부터 가져온다
		if (have !== file.size) waiting.push({ ...file, have: have > file.size ? 0 : have });
	}
	while (waiting.length > 0) {
		const round: { file: (typeof waiting)[number]; length: number }[] = [];
		let left = ROUND_BYTES;
		while (left > 0 && waiting.length > round.length) {
			const file = waiting[round.length];
			const length = Math.min(left, file.size - file.have);
			round.push({ file, length });
			left -= length;
		}
		waiting.splice(0, round.length);
		const marker = `proctor-${randomUUID()}`;
		const commands = round.map(
			({ file, length }) => `echo ${marker}; tail -c +${file.have + 1} ${file.path} | head -c ${length}; echo`,
		);
		const texts = (await run(`cd ~ && { ${commands.join("; ")}; }`)).split(`${marker}\n`).slice(1);
		for (const [index, { file, length }] of round.entries()) {
			// 쓰는 중이거나 나눠 가져와 잘린 마지막 줄은 다음에 다시 가져온다
			const text = (texts[index] ?? "").slice(0, -1);
			const lines = Buffer.from(text.slice(0, text.lastIndexOf("\n") + 1));
			await writeAt(join(root, file.path), lines, file.have);
			await utimes(join(root, file.path), file.mtime, file.mtime);
			const have = file.have + lines.length;
			// 줄이 하나도 온전하지 않았는데 다시 하면 같은 일이 되풀이된다. 한 번에 다 가져온 파일도 끝이다
			if (lines.length > 0 && file.have + length < file.size) waiting.unshift({ ...file, have });
		}
	}
}

/** position부터 쓴다. 같은 자리에 같은 것을 쓰므로 두 프로그램이 함께 가져와도 섞이지 않는다. */
async function writeAt(path: string, bytes: Buffer, position: number): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const handle = await open(path, position === 0 ? "w" : "r+");
	try {
		await handle.write(bytes, 0, bytes.length, position);
	} finally {
		await handle.close();
	}
}

/** 읽는 쪽이 반쯤 쓴 파일을 보지 않게 옆에 쓰고 바꾼다. */
async function writeWhole(path: string, text: string): Promise<void> {
	const temp = `${path}.${randomUUID()}.tmp`;
	await writeFile(temp, text);
	await rename(temp, path);
}
