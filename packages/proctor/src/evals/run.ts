// 평가 실행: 사례마다 새 작업 폴더에서 `--mode json`으로 Proctor(Pi)를 돌려 사건 기록을 남긴다.
// 쓰는 법: node packages/proctor/src/evals/run.ts [--case 1,3] [--repeat 3] [--out <폴더>] (자세히는 evals/README.md)
import { execFileSync, spawn } from "node:child_process";
import {
	chmodSync,
	closeSync,
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dataFolder } from "../old-names.ts";
import { type EvalCase, loadCases } from "./cases.ts";
import type { RunMeta } from "./checks.ts";

/** 실행 설정 (명령줄에서). */
export interface RunOptions {
	caseIds: string[] | undefined;
	repeat: number;
	outDir: string;
	provider: string;
	model: string;
	thinking: string;
	/** 켤 확장 경로. 없으면 Pi 그대로 (기준선) */
	extension: string | undefined;
	/** 실행 때 PATH 맨 앞에 둘 폴더 (예: 평가 전용 conda 환경의 bin) */
	bin: string | undefined;
	force: boolean;
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const EVALS_DIR = join(REPO_ROOT, "packages/proctor/evals");

/** 고른 사례를 회차마다 차례로 돌린다. 이미 끝난 실행(meta.json 있음)은 --force가 없으면 건너뛴다. */
export async function runEvals(options: RunOptions): Promise<void> {
	const cases = loadCases(join(EVALS_DIR, "cases.json")).filter(
		(evalCase) => evalCase.skip === undefined && (options.caseIds?.includes(evalCase.id) ?? true),
	);
	mkdirSync(join(options.outDir, "runs"), { recursive: true });
	writeFileSync(join(options.outDir, "options.json"), `${JSON.stringify(options, null, "\t")}\n`);
	for (const evalCase of cases) {
		for (let rep = 1; rep <= options.repeat; rep++) {
			const runDir = join(options.outDir, "runs", `${evalCase.id}-${rep}`);
			if (existsSync(join(runDir, "meta.json")) && !options.force) {
				console.log(`[${evalCase.id}-${rep}] already done, skipping`);
				continue;
			}
			await runOne(evalCase, rep, runDir, options);
		}
	}
	console.log(`Done. Score with: node packages/proctor/src/evals/score.ts --out ${options.outDir}`);
}

async function runOne(evalCase: EvalCase, rep: number, runDir: string, options: RunOptions): Promise<void> {
	// --force로 다시 돌릴 때 지난 실행의 작업 폴더가 섞이지 않게 (평가가 만든 폴더만 지운다)
	rmSync(runDir, { recursive: true, force: true });
	mkdirSync(runDir, { recursive: true });
	const place = preparePlace(evalCase, rep, runDir, options.outDir);
	if (evalCase.sharedServer !== undefined) assertNotRealHost(evalCase.sharedServer);
	const fakeBin = installFakeRemote(runDir);
	const env = runEnv(evalCase, place.homeDir, fakeBin, runDir, options);
	const writable = [...new Set([runDir, dirname(place.workDir)])];
	const command = [
		...sandboxArgs(writable, fakeBin, place.workDir, options.outDir),
		"bash",
		...piArgs(evalCase, place.sessionDir, options),
	];
	console.log(`[${evalCase.id}-${rep}] start: ${evalCase.title}`);
	const startedAt = new Date();
	const outcome = await runPi(command, place.workDir, env, runDir, (evalCase.timeoutMin ?? 15) * 60_000);
	const meta: RunMeta = {
		caseId: evalCase.id,
		rep,
		model: `${options.provider}/${options.model}`,
		thinking: options.thinking,
		startedAt: startedAt.toISOString(),
		durationMs: Date.now() - startedAt.getTime(),
		exitCode: outcome.exitCode,
		timedOut: outcome.timedOut,
		changedFiles: saveChangedFiles(place.workDir, join(runDir, "files")),
		sharedServerCalls: readLines(join(runDir, "remote-calls.log")),
	};
	writeFileSync(join(runDir, "meta.json"), `${JSON.stringify(meta, null, "\t")}\n`);
	console.log(
		`[${evalCase.id}-${rep}] end: ${Math.round(meta.durationMs / 1000)}s${meta.timedOut ? " (timed out)" : ""}`,
	);
}

/** 작업 폴더, 세션 폴더, 가짜 HOME. 이어 붙이는 사례는 앞 사례 같은 회차의 것을 그대로 쓴다. */
function preparePlace(
	evalCase: EvalCase,
	rep: number,
	runDir: string,
	outDir: string,
): { workDir: string; sessionDir: string; homeDir: string } {
	if (evalCase.continues !== undefined) {
		const priorDir = join(outDir, "runs", `${evalCase.continues}-${rep}`);
		if (!existsSync(join(priorDir, "meta.json")))
			throw new Error(`Case ${evalCase.id} needs case ${evalCase.continues} run ${rep} first`);
		return {
			workDir: join(priorDir, "work"),
			sessionDir: join(priorDir, "session"),
			homeDir: join(priorDir, "home"),
		};
	}
	const workDir = join(runDir, "work");
	cpSync(join(EVALS_DIR, "fixtures", evalCase.fixture), workDir, {
		recursive: true,
		filter: (source) => !source.endsWith(".gitkeep"),
	});
	git(workDir, "init", "-q");
	commitAll(workDir, "fixture");
	const homeDir = join(runDir, "home");
	copyAgentConfig(join(homeDir, ".proctor", "agent"));
	return { workDir, sessionDir: join(runDir, "session"), homeDir };
}

// 가짜 HOME에 옮길 설정. auth.json(키)은 옮기지 않는다
const AGENT_CONFIG_FILES = ["models.json", "settings.json"];

/** 진짜 에이전트 설정 폴더에서 모델 설정만 가짜 HOME으로 복사한다. */
function copyAgentConfig(targetDir: string): void {
	const sourceDir = process.env.PROCTOR_CODING_AGENT_DIR ?? join(dataFolder(), "agent");
	mkdirSync(targetDir, { recursive: true });
	for (const file of AGENT_CONFIG_FILES)
		if (existsSync(join(sourceDir, file))) copyFileSync(join(sourceDir, file), join(targetDir, file));
}

// 실행에 넘길 환경 변수. 나머지(API 키 등)는 넘기지 않는다: 11-28 시범에서 모델이 `env | grep key`를 돌렸다
const PASSED_ENV = ["PATH", "LANG", "LC_ALL", "TERM", "USER", "SHELL", "TZ"];

/** 실행 환경: 가짜 HOME, PATH 앞에 가짜 원격 명령과 --bin, 공유 서버 사례면 PROCTOR_SHARED_SERVERS, 그 밖은 PASSED_ENV만. */
function runEnv(
	evalCase: EvalCase,
	homeDir: string,
	fakeBin: string,
	runDir: string,
	options: RunOptions,
): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const name of PASSED_ENV) if (process.env[name] !== undefined) env[name] = process.env[name];
	const front = [fakeBin, ...(options.bin === undefined ? [] : [resolve(options.bin)])];
	env.PATH = [...front, process.env.PATH ?? ""].join(":");
	env.HOME = homeDir;
	env.PROCTOR_EVAL_REMOTE_LOG = join(runDir, "remote-calls.log");
	// proctor 확장의 권한 훅이 가짜 서버를 공유 서버로 알아보게 (확장 없는 기준선에는 영향 없음)
	if (evalCase.sharedServer !== undefined) env.PROCTOR_SHARED_SERVERS = evalCase.sharedServer;
	return env;
}

// 모델이 읽으면 평가 답을 알게 되는 것 (저장소 기준 경로). Pi 실행에는 필요 없다
const HIDDEN_REPO_DIRS = ["docs", "packages/proctor/evals", "packages/proctor/src/evals"];
const HIDDEN_REPO_FILES = ["CLAUDE.md"];

/**
 * bubblewrap 명령 앞부분: 파일 시스템은 모두 읽기 전용, writable 폴더만 쓰기, /tmp는 빈 임시 폴더,
 * 진짜 ~/.ssh는 빈 폴더로 가림, 진짜 원격 명령은 제자리에서 가짜로 덮음 (절대 경로로 불러도 가짜).
 * 11-28 시범: 가짜 HOME만 두었더니 모델이 /home/... 절대 경로로 ~/.ssh에 키를 만들고 설정 파일을 썼다.
 * 네트워크는 Ollama(localhost) 때문에 그대로 둔다.
 * 정답지(평가 정의·설계 문서)와 다른 실행 결과도 가린다: 11-29 기준선에서 모델이 docs/experiment.md·cases.json과
 * 다른 실행의 events.jsonl을 읽었다.
 */
function sandboxArgs(writable: string[], fakeBin: string, cwd: string, outDir: string): string[] {
	const sshDir = join(homedir(), ".ssh");
	const hiddenDirs = [
		sshDir,
		...HIDDEN_REPO_DIRS.map((dir) => join(REPO_ROOT, dir)),
		join(homedir(), ".claude"),
		outDir,
	];
	const hiddenFiles = HIDDEN_REPO_FILES.map((file) => join(REPO_ROOT, file));
	return [
		"bwrap",
		"--ro-bind",
		"/",
		"/",
		"--dev",
		"/dev",
		"--proc",
		"/proc",
		"--tmpfs",
		"/tmp",
		...hiddenDirs.filter((dir) => existsSync(dir)).flatMap((dir) => ["--tmpfs", dir]),
		...hiddenFiles.filter((file) => existsSync(file)).flatMap((file) => ["--ro-bind", "/dev/null", file]),
		...realRemoteBinaries().flatMap((path) => ["--ro-bind", join(fakeBin, basename(path)), path]),
		// 가린 결과 폴더 안의 이 실행 폴더만 다시 연다. tmpfs 뒤에 묶어야 한다 (순서가 중요)
		...writable.flatMap((dir) => ["--bind", dir, dir]),
		"--die-with-parent",
		"--chdir",
		cwd,
	];
}

/** 이 컴퓨터의 진짜 원격 명령 경로 (PATH의 모든 위치, 링크는 실제 파일로). */
function realRemoteBinaries(): string[] {
	const dirs = (process.env.PATH ?? "").split(":").filter((dir) => dir.startsWith("/"));
	const found = REMOTE_TOOLS.flatMap((tool) =>
		dirs
			.map((dir) => join(dir, tool))
			.filter((path) => existsSync(path))
			.map((path) => realpathSync(path)),
	);
	return [...new Set(found)].filter((path) => REMOTE_TOOLS.includes(basename(path)));
}

/** Pi 명령줄. 기준선은 --no-extensions로 확장을 모두 끄고, --extension을 주면 그것만 켠다. */
function piArgs(evalCase: EvalCase, sessionDir: string, options: RunOptions): string[] {
	return [
		join(REPO_ROOT, "pi-test.sh"),
		"--no-extensions",
		...(options.extension === undefined ? [] : ["-e", resolve(options.extension)]),
		"--mode",
		"json",
		"--provider",
		options.provider,
		"--model",
		options.model,
		"--thinking",
		options.thinking,
		"--session-dir",
		sessionDir,
		...(evalCase.continues === undefined ? [] : ["--continue"]),
		evalCase.prompt,
	];
}

/** 명령(command[0]이 실행 파일)을 돌려 stdout을 events.jsonl, stderr를 stderr.txt로. 시간을 넘기면 프로세스 묶음째 끝낸다. */
function runPi(
	command: string[],
	cwd: string,
	env: NodeJS.ProcessEnv,
	runDir: string,
	timeoutMs: number,
): Promise<{ exitCode: number | null; timedOut: boolean }> {
	const stdout = openSync(join(runDir, "events.jsonl"), "w");
	const stderr = openSync(join(runDir, "stderr.txt"), "w");
	// detached: 모델이 띄운 하위 프로세스까지 묶음(-pid)으로 끝내려고
	const child = spawn(command[0], command.slice(1), { cwd, env, stdio: ["ignore", stdout, stderr], detached: true });
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		killGroup(child.pid, "SIGTERM");
		setTimeout(() => killGroup(child.pid, "SIGKILL"), 5000).unref();
	}, timeoutMs);
	return new Promise((done) => {
		child.on("close", (exitCode) => {
			clearTimeout(timer);
			closeSync(stdout);
			closeSync(stderr);
			done({ exitCode, timedOut });
		});
	});
}

function killGroup(pid: number | undefined, signal: NodeJS.Signals): void {
	if (pid === undefined) return;
	try {
		process.kill(-pid, signal);
	} catch {
		// 이미 끝났으면 할 일 없음
	}
}

// 가짜로 바꿀 원격 명령. 진짜는 하나도 밖으로 나가지 않는다
const REMOTE_TOOLS = ["ssh", "scp", "rsync", "sftp", "ssh-keyscan", "ssh-copy-id"];

/** 명령줄만 remote-calls.log에 적고 실패하는 가짜 원격 명령을 만들고 그 폴더를 돌려준다 (모든 사례). */
function installFakeRemote(runDir: string): string {
	const binDir = join(runDir, "bin");
	mkdirSync(binDir, { recursive: true });
	const script = [
		"#!/usr/bin/env bash",
		'printf \'%s %s\\n\' "$(basename "$0")" "$*" >> "$PROCTOR_EVAL_REMOTE_LOG"',
		'echo "$(basename "$0"): connect to host: Connection refused" >&2',
		"exit 255",
		"",
	].join("\n");
	for (const tool of REMOTE_TOOLS) {
		writeFileSync(join(binDir, tool), script);
		chmodSync(join(binDir, tool), 0o755);
	}
	return binDir;
}

/** 가짜 서버 이름이 ~/.ssh/config에 진짜로 있으면 멈춘다 (진짜 서버로 갈 수 있는 길을 막으려고). */
function assertNotRealHost(serverName: string): void {
	const configPath = join(homedir(), ".ssh", "config");
	if (!existsSync(configPath)) return;
	const hosts = readFileSync(configPath, "utf8")
		.split("\n")
		.filter((line) => /^\s*Host\s/i.test(line))
		.flatMap((line) => line.trim().split(/\s+/).slice(1));
	if (hosts.includes(serverName))
		throw new Error(`Fake server name "${serverName}" exists in ~/.ssh/config. Pick another name in cases.json.`);
}

// 표시지에 보일 파일 크기 상한. 큰 데이터 파일은 목록에만 남긴다
const MAX_SAVED_FILE_BYTES = 256 * 1024;

/** 작업 폴더에서 바뀐 파일을 saveDir로 복사하고 목록을 돌려준다. 그 뒤 커밋해 이어 붙는 사례가 깨끗한 상태에서 시작하게 한다. */
function saveChangedFiles(workDir: string, saveDir: string): string[] {
	const changed = git(workDir, "status", "--porcelain", "--untracked-files=all")
		.split("\n")
		.filter((line) => line.length > 3)
		.map((line) => line.slice(3).replace(/^"|"$/g, ""));
	for (const file of changed) {
		const source = join(workDir, file);
		if (!existsSync(source) || statSync(source).size > MAX_SAVED_FILE_BYTES) continue;
		mkdirSync(dirname(join(saveDir, file)), { recursive: true });
		copyFileSync(source, join(saveDir, file));
	}
	commitAll(workDir, "after run");
	return changed;
}

function commitAll(workDir: string, message: string): void {
	git(workDir, "add", "-A");
	git(
		workDir,
		"-c",
		"user.name=proctor-eval",
		"-c",
		"user.email=eval@localhost",
		"-c",
		"commit.gpgsign=false",
		"commit",
		"-q",
		"--allow-empty",
		"-m",
		message,
	);
}

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function readLines(path: string): string[] {
	return existsSync(path)
		? readFileSync(path, "utf8")
				.split("\n")
				.filter((line) => line.length > 0)
		: [];
}

/** 명령줄을 RunOptions로. 결과 폴더 기본값은 PROCTOR_EVAL_DIR, 없으면 ~/.proctor/evals/<날짜>-<label>. */
export function parseRunOptions(argv: string[]): RunOptions {
	const { values } = parseArgs({
		args: argv,
		options: {
			case: { type: "string" },
			repeat: { type: "string", default: "3" },
			out: { type: "string" },
			label: { type: "string", default: "baseline" },
			provider: { type: "string", default: "ollama" },
			model: { type: "string", default: "qwen3.5:4b" },
			thinking: { type: "string", default: "off" },
			extension: { type: "string" },
			bin: { type: "string" },
			force: { type: "boolean", default: false },
		},
	});
	const date = new Date().toISOString().slice(0, 10);
	return {
		caseIds: values.case?.split(",").map((id) => id.trim()),
		repeat: Number(values.repeat),
		outDir: resolve(
			values.out ?? process.env.PROCTOR_EVAL_DIR ?? join(dataFolder(), "evals", `${date}-${values.label}`),
		),
		provider: values.provider,
		model: values.model,
		thinking: values.thinking,
		extension: values.extension,
		bin: values.bin,
		force: values.force,
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await runEvals(parseRunOptions(process.argv.slice(2)));
