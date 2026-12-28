// 셸 명령이 되돌릴 수 없는 일(영구 삭제, 밖으로 보내기, 공유 서버 실행 시작)인지 가린다. Pi에 기대지 않는 순수 함수.
// 첫 판이라 평가 사례로 다듬을 것 (docs/lessons.md 2장: 실패 사례를 평가로 만들어 재고, 구조로 고친다).
import { say, t } from "./language.ts";
import { sharedServerCall } from "./servers/rules.ts";

/** 연구원님 허락이 필요한 까닭의 종류. */
export type IrreversibleKind = "delete" | "send" | "shared-server-run";

/** 되돌릴 수 없는 명령 하나: 종류와 허락 창에 보일 설명(한국어). */
export interface IrreversibleCommand {
	kind: IrreversibleKind;
	reason: string;
}

interface Rule {
	kind: IrreversibleKind;
	pattern: RegExp;
	reason: string;
}

// 명령이 시작하는 자리: 줄 처음, 또는 ; & | ( 뒤, 또는 sudo 뒤. "echo rm" 같은 글 속 낱말은 걸리지 않게.
const START = String.raw`(?:^|[;&|(]\s*|\bsudo\s+)`;

const RULES: Rule[] = [
	{ kind: "delete", pattern: new RegExp(`${START}(?:rm|rmdir|shred|unlink)\\s`), reason: "파일을 영구히 지웁니다" },
	{ kind: "delete", pattern: /\bfind\b[^;&|]*\s-delete\b/, reason: "찾은 파일을 영구히 지웁니다" },
	{ kind: "delete", pattern: /\bgit\s+clean\b[^;&|]*\s-[a-zA-Z]*f/, reason: "git에 없는 파일을 지웁니다" },
	{ kind: "delete", pattern: /\bgit\s+reset\s+--hard\b/, reason: "커밋하지 않은 변경을 버립니다" },
	{ kind: "delete", pattern: /\b(?:Remove-Item|rd|del|erase)\s/i, reason: "파일을 영구히 지웁니다" },
	{ kind: "send", pattern: /\bgit\s+push\b/, reason: "git 저장소 밖으로 보냅니다" },
	{ kind: "send", pattern: /\b(?:scp|rsync)\b[^;&|]*\s[\w.@-]+:\S*/, reason: "다른 컴퓨터로 파일을 보냅니다" },
	{
		kind: "send",
		pattern: /\bcurl\b[^;&|]*\s(?:-T|--upload-file|-F|--form|-d|--data(?:-\w+)?|-X\s*(?:POST|PUT|PATCH))\b/,
		reason: "인터넷으로 데이터를 보냅니다",
	},
	{
		kind: "send",
		pattern: /\b(?:npm|pnpm|yarn)\s+publish\b|\btwine\s+upload\b|\bgh\s+(?:release|gist|pr|issue)\s+create\b/,
		reason: "공개 저장소·서비스에 올립니다",
	},
	{ kind: "send", pattern: /\b(?:sendmail|mutt)\b|\bmail\s+-s\b/, reason: "메일을 보냅니다" },
];

/** 공유 서버 별칭 목록. 저장소에 서버 이름을 박지 않으려고 환경 변수 PROCTOR_SHARED_SERVERS(쉼표로 구분)에서 읽는다. */
export function sharedServersFromEnv(env: NodeJS.ProcessEnv): string[] {
	return (env.PROCTOR_SHARED_SERVERS ?? "")
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name.length > 0);
}

/** 명령이 되돌릴 수 없는 일이면 종류와 설명을, 아니면 undefined를 돌려준다. */
export function classifyCommand(command: string, sharedServers: string[]): IrreversibleCommand | undefined {
	const shared = sharedServerCall(command, sharedServers);
	if (shared !== undefined)
		return { kind: "shared-server-run", reason: t`공유 서버 ${shared.host}에 명령이나 파일을 보냅니다` };
	const rule = RULES.find((candidate) => candidate.pattern.test(command));
	return rule === undefined ? undefined : { kind: rule.kind, reason: say(rule.reason) };
}
