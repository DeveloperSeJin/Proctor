// 공유 서버 규칙 (docs/servers.md 3장 "늘 지키는 것"): 다른 사람이 걸린 일은 허락을 묻지 않고 막는다. Pi에 기대지 않는 순수 함수.
// 명령 글만 본다. 애매하면 막는 쪽이다 (다른 사람 일이라). GPU 수·시간·메모리 규칙은 서버 상태를 알아야 해서 감시 에이전트와 함께 만든다.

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
		const name = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

const RULES: (BlockedRule & { pattern: RegExp })[] = [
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
	return rule === undefined ? undefined : { reason: rule.reason, advice: rule.advice };
}
