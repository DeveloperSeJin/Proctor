// 공유 서버 규칙 (docs/servers.md 3장 "늘 지키는 것"): 다른 사람이 걸린 일은 허락을 묻지 않고 막는다. Pi에 기대지 않는 순수 함수.
// 이 컴퓨터에서 ssh로 가는 명령(blockedOnSharedServer)과, 서버 안에서 도는 에이전트의 도구(judgeOnServer)에 쓴다.
// 명령 글만 본다. 애매하면 막는 쪽이다 (다른 사람 일이라). GPU 수·시간·메모리 규칙은 서버 상태를 알아야 해서 감시 에이전트와 함께 만든다.

import { posix } from "node:path";
import { say, t } from "../language.ts";

/** 명령이 공유 서버에 닿는 자리. rest = 서버 이름 뒤의 글 (원격 명령). */
export interface SharedServerCall {
	host: string;
	rest: string;
}

/** 막은 규칙: 연구원님께 보일 한국어와, 모델이 다음에 할 일을 담은 영어. */
export interface BlockedRule {
	reason: string;
	advice: string;
}

/** ssh·scp·sftp·rsync로 공유 서버에 닿는 명령이면 그 서버와 뒤의 글. 원격 명령도 표준 입력도 없는 ssh(접속만)는 undefined. */
export function sharedServerCall(command: string, hosts: string[]): SharedServerCall | undefined {
	for (const host of hosts) {
		const name = escapeRegExp(host);
		const call = new RegExp(
			String.raw`(?:^|[\s;&|('"\x60/])(ssh|scp|sftp|rsync)(?:\.exe)?\s(?:[^;&|\n]*?[\s@'"/])??${name}(?=$|[\s:'"\x60;&|<>)])`,
			"i",
		).exec(command);
		if (call === null) continue;
		const rest = command.slice(call.index + call[0].length);
		const piped = command.slice(0, call.index + 1).includes("|");
		if (call[1].toLowerCase() === "ssh" && rest.trim() === "" && !piped) continue;
		return { host, rest: piped ? command : rest };
	}
	return undefined;
}

// 낱말의 앞뒤: 띄어쓰기·따옴표·구분 기호·경로(/usr/bin/kill)
const BEFORE = String.raw`(?:^|[\s;&|()'"\x60/])`;
const AFTER = String.raw`(?=$|[\s;&|()'"\x60])`;
const word = (names: string) => new RegExp(`${BEFORE}(?:${names})${AFTER}`);

const RULES: (BlockedRule & { pattern: RegExp; insidePattern?: RegExp })[] = [
	{
		pattern: word("sudo|su|doas|pkexec"),
		reason: "공유 서버에서 관리자 권한을 쓰지 않습니다",
		advice: "Never use admin rights on a shared server.",
	},
	{
		pattern: new RegExp(
			`${BEFORE}(?:(?:apt|apt-get|yum|dnf|snap)\\s+(?:-\\S+\\s+)*install|npm\\s+(?:i|install)\\s[^;&|]*(?:-g|--global)|npm\\s+(?:-g|--global)\\s)`,
		),
		reason: "공유 서버에 전역 설치를 하지 않습니다",
		advice: "Install only inside a virtual environment in the Researcher's own folder.",
	},
	{
		pattern: word(
			"kill|pkill|killall|reboot|shutdown|poweroff|halt|systemctl|service|renice|tmux\\s+kill-(?:session|server|window|pane)",
		),
		reason: "공유 서버에서 프로세스·서비스를 멈추지 않습니다",
		advice: "Do not stop anything on a shared server. Ask the Researcher to do it.",
	},
	{
		pattern:
			/\/home\/|\/root(?![\w.-])|(?:^|[\s'"`=:(])~[A-Za-z_]|(?:~|\$HOME|\$\{HOME\})\/[^\s'"`;&|]*\.\.(?=$|[/\s'"`;&|])/,
		reason: "다른 사람 폴더일 수 있는 경로입니다",
		advice: "Use only paths under the Researcher's own home, written as ~/...",
	},
	{
		pattern: new RegExp(
			`${BEFORE}(?:top|htop|btop|nvtop|nvitop|gpustat|who|w|users|last|lsof|fuser)${AFTER}|${BEFORE}ps\\s+(?:a|-\\w*[eA]|-?\\w*aux)`,
		),
		// 서버 안에서는 모든 명령을 보므로, 흔한 글자(open('a','w'), --keep last)는 명령 자리에 있을 때만
		insidePattern: new RegExp(
			`(?:^|[;&|(\n\x60])\\s*(?:w|who|users|last)${AFTER}|${BEFORE}(?:top|htop|btop|nvtop|nvitop|gpustat|lsof|fuser)${AFTER}|${BEFORE}ps\\s+(?:a|-\\w*[eA]|-?\\w*aux)`,
		),
		reason: "다른 사람의 프로세스가 보이는 명령입니다",
		advice: 'To see only the Researcher\'s processes, use: ps -u "$USER"',
	},
	{
		pattern: new RegExp(`${BEFORE}nvidia-smi(?![^;&|]*--query-gpu)`),
		reason: "다른 사람의 프로세스가 보이는 명령입니다",
		advice: "Use: nvidia-smi --query-gpu=index,memory.used,memory.total,utilization.gpu --format=csv",
	},
];

/** 공유 서버로 가는 명령이 늘 막는 규칙에 걸리면 그 규칙. */
export function blockedOnSharedServer(command: string, hosts: string[]): BlockedRule | undefined {
	const call = sharedServerCall(command, hosts);
	if (call === undefined) return undefined;
	const rule = RULES.find((candidate) => candidate.pattern.test(call.rest));
	return rule === undefined ? undefined : { reason: say(rule.reason), advice: rule.advice };
}

/** 서버 안에서 도는 에이전트가 쓰려는 도구. cwd는 그때의 폴더, homeDir는 연구원님의 홈. */
export interface ServerToolUse {
	tool: string;
	input: Record<string, unknown>;
	cwd: string;
	homeDir: string;
}

const OTHERS_FOLDER: BlockedRule = {
	reason: "다른 사람 폴더일 수 있는 경로입니다",
	advice: "Use only paths under the Researcher's own home folder.",
};
const FILE_CHANGING_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
// 파일을 바꾸거나 명령을 돌리지 않는 도구. 여기 없는 것(MCP 도구 등)은 무엇을 하는지 몰라 묻는다.
// 하위 에이전트(Agent)가 쓰는 도구도 하나하나 이 규칙을 지난다
const HARMLESS_TOOLS = new Set(
	"Read Glob Grep LS TodoWrite TaskCreate TaskUpdate TaskList TaskGet TaskOutput BashOutput Agent Task Skill ToolSearch AskUserQuestion EnterPlanMode ExitPlanMode".split(
		" ",
	),
);

/** 막을 규칙이면 block, 매번 승인받을 일이면 ask(까닭), 읽기만 하는 것이면 undefined (docs/servers.md 3장). */
export function judgeOnServer(use: ServerToolUse): { block: BlockedRule } | { ask: string } | undefined {
	const { tool, input, cwd, homeDir } = use;
	const paths = [input.file_path, input.notebook_path, input.path, tool === "Glob" ? input.pattern : undefined]
		.filter((path) => typeof path === "string")
		.map((path) => fullPath(path, cwd, homeDir));
	if (paths.some((path) => isOthersFolder(path, homeDir))) return { block: OTHERS_FOLDER };
	if (FILE_CHANGING_TOOLS.has(tool)) return { ask: t`공유 서버의 파일을 바꿉니다` };
	if (paths.some((path) => !isInside(path, homeDir))) return { ask: t`연구원님 홈 밖을 읽습니다` };
	if (typeof input.command !== "string")
		return HARMLESS_TOOLS.has(tool) ? undefined : { ask: t`공유 서버에서 도구를 씁니다` };
	// 에이전트는 연구원님 홈도 전체 경로로 쓴다. 그것만 ~로 바꾸면 남는 /home/은 다른 사람 것이다
	const command = input.command.replace(new RegExp(`${escapeRegExp(homeDir)}(?=$|[/\\s'"\x60;&|:)])`, "g"), "~");
	const rule = RULES.find((candidate) => (candidate.insidePattern ?? candidate.pattern).test(command));
	if (rule !== undefined) return { block: { reason: say(rule.reason), advice: rule.advice } };
	const climbing = command.split(/[\s'"\x60;&|()<>=]+/).filter((part) => /(?:^|\/)\.\.(?:\/|$)/.test(part));
	if (climbing.some((path) => isOthersFolder(fullPath(path, cwd, homeDir), homeDir))) return { block: OTHERS_FOLDER };
	return isPlainRead(command) ? undefined : { ask: t`공유 서버에서 명령을 실행합니다` };
}

function fullPath(path: string, cwd: string, homeDir: string): string {
	return posix.resolve(cwd, path.replace(/^~(?=$|\/)/, homeDir));
}

function isInside(path: string, folder: string): boolean {
	return path === folder || path.startsWith(`${folder}/`);
}

function isOthersFolder(path: string, homeDir: string): boolean {
	// 홈들이 있는 폴더(/home) 자체도 다른 사람 이름이 보인다
	const holdsHomes = path === "/" || isInside(homeDir, path);
	return !isInside(path, homeDir) && (holdsHomes || /^\/(?:home|root)(?:\/|$)/.test(path));
}

/** 이어 붙이거나 다른 명령을 부르지 않는, 홈 안을 읽기만 하는 명령 하나인가. 모르면 false (승인을 묻는다). */
export function isPlainRead(command: string): boolean {
	return (
		/^\s*(?:ls|cat|head|tail|grep|wc|pwd|du|df|git\s+(?:status|log|diff|show))(?=\s|$)/.test(command) &&
		!/[;&|<>()\x60$\n\\]|--output|--ext-diff|--textconv|(?:^|[\s'"=:])\//.test(command)
	);
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
