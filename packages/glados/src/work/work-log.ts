// 프로젝트 하나의 하루 작업 기록(마크다운)을 만든다: 앞머리 + AI 세션마다 한 묶음 + 커밋 목록. 순수 함수.
// 자리는 <프로젝트>/experiments/<날짜> 작업 기록.md (12-02 연구원님 결정, Research PM의 하루 실험 기록과 같은 자리).
import type { CommitDigest } from "./git.ts";
import type { SessionDigest } from "./sessions.ts";

/** 기록 파일 이름. */
export function workLogFile(date: string): string {
	return `${date} 작업 기록.md`;
}

// 길게 옮기지 않는다: 원본은 세션 파일에 있고, 기록은 찾아가는 길이다
const PROMPT_CHARS = 300;
const ANSWER_CHARS = 500;
const COMMAND_CHARS = 200;
const MAX_COMMANDS = 15;
const MAX_FILES = 20;

/** 하루 작업 기록 글. homeDir은 경로를 ~로 줄일 때 쓴다 (공개 저장소처럼 볼트도 밖에 올라가므로). */
export function renderWorkLog(
	project: string,
	date: string,
	sessions: SessionDigest[],
	commits: CommitDigest[],
	homeDir: string,
): string {
	const short = (path: string) => (path.startsWith(homeDir) ? `~${path.slice(homeDir.length)}` : path);
	const lines = [
		"---",
		`date: ${date}`,
		`project: ${project}`,
		"type: work-log",
		"generated_by: glados",
		"---",
		"",
		`# ${date} 작업 기록`,
		"",
		"GLaDOS가 AI 세션 기록과 git에서 모았습니다 (모델 요약 없음). 이 파일을 고치면 GLaDOS는 다시 쓰지 않습니다.",
	];
	for (const session of sessions) {
		lines.push(
			"",
			`## ${session.tool} · ${session.title ?? "(제목 없음)"} (${clock(session.start)}–${clock(session.end)})`,
			"",
		);
		lines.push(
			`- 폴더: \`${short(session.cwd)}\`${session.branch === undefined ? "" : ` · 브랜치: \`${session.branch}\``}`,
		);
		if (session.firstPrompt !== undefined) lines.push(`- 첫 요청: ${oneLine(session.firstPrompt, PROMPT_CHARS)}`);
		if (session.files.length > 0)
			lines.push(
				`- 바꾼 파일 (${session.files.length}): ${session.files
					.slice(0, MAX_FILES)
					.map((file) => `\`${short(file)}\``)
					.join(", ")}${more(session.files.length, MAX_FILES)}`,
			);
		if (session.commands.length > 0) {
			lines.push(`- 돌린 명령 (${session.commands.length}):`);
			for (const command of session.commands.slice(0, MAX_COMMANDS))
				lines.push(`  - \`${oneLine(command, COMMAND_CHARS).replaceAll("`", "'")}\``);
			if (session.commands.length > MAX_COMMANDS) lines.push(`  - …외 ${session.commands.length - MAX_COMMANDS}개`);
		}
		if (session.lastAnswer !== undefined) lines.push(`- 마지막 답: ${oneLine(session.lastAnswer, ANSWER_CHARS)}`);
		lines.push(`- 원본: \`${short(session.file)}\``);
	}
	if (commits.length > 0) {
		lines.push("", "## 커밋", "");
		for (const commit of commits)
			lines.push(`- \`${commit.hash}\` ${clock(commit.time)} ${commit.subject} (파일 ${commit.files.length}개)`);
	}
	return `${lines.join("\n")}\n`;
}

/** ISO 시각을 이 컴퓨터 시간대의 HH:MM으로. */
function clock(iso: string): string {
	const time = new Date(iso);
	return `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`;
}

function oneLine(text: string, limit: number): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

function more(total: number, shown: number): string {
	return total > shown ? ` …외 ${total - shown}개` : "";
}
