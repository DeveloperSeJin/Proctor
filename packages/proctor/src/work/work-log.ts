// 프로젝트 하나의 하루 작업 기록(마크다운)을 만든다: 앞머리 + AI 세션마다 한 묶음 + 실험 실행 + 커밋 목록. 순수 함수.
// 자리는 <프로젝트>/experiments/<날짜> 작업 기록.md (12-02 연구원님 결정, Research PM의 하루 실험 기록과 같은 자리).
import type { PullEvent } from "../github/activity.ts";
import type { CommitDigest } from "./git.ts";
import type { RunDigest, RunMetric } from "./runs.ts";
import { hideIdentity, maskSecrets } from "./secrets.ts";
import type { SessionDigest } from "./sessions.ts";

/** 기록 파일 이름. */
export function workLogFile(date: string): string {
	return `${date} 작업 기록.md`;
}

/** 작업 기록 파일 이름이면 그 날짜. */
export function workLogDate(file: string): string | undefined {
	const date = file.slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(date) && file.normalize("NFC") === workLogFile(date) ? date : undefined;
}

// 길게 옮기지 않는다: 원본은 세션 파일에 있고, 기록은 찾아가는 길이다
const TITLE_CHARS = 50;
const PROMPT_CHARS = 150;
const MAX_PROMPTS = 20;
const ANSWER_CHARS = 500;
const COMMAND_CHARS = 200;
const MAX_COMMANDS = 15;
const MAX_FILES = 20;

// 원본 세션 줄의 머리 (losesSessions가 이 줄을 찾는다)
const ORIGINAL = "- 원본: ";

/** 하루 작업 기록 글. 볼트도 밖에 올라가므로 사용자 이름·서버 주소를 빼고, homeDirs는 ~로 적는다. */
export function renderWorkLog(
	project: string,
	date: string,
	sessions: SessionDigest[],
	runs: RunDigest[],
	commits: CommitDigest[],
	homeDirs: string[],
	pulls: PullEvent[] = [],
): string {
	// 자르기 전에 먼저 가린다 (잘린 주소는 알아보지 못해 남는다)
	const clean = (text: string) => hideIdentity(text, homeDirs);
	const brief = (text: string, limit: number) => oneLine(clean(text), limit);
	const lines = [
		"---",
		`date: ${date}`,
		`project: ${project}`,
		"type: work-log",
		"generated_by: proctor",
		"---",
		"",
		`# ${date} 작업 기록`,
		"",
		"Proctor가 AI 세션 기록, 실험 실행 기록, git에서 모았습니다 (모델 요약 없음). 이 파일을 고치면 Proctor는 다시 쓰지 않습니다.",
	];
	for (const session of sessions) {
		lines.push(
			"",
			`## ${session.tool} · ${brief(session.title ?? session.prompts[0] ?? "(제목 없음)", TITLE_CHARS)} (${clock(session.start)}–${clock(session.end)})`,
			"",
		);
		lines.push(
			`- 폴더: \`${onServer(session)}${clean(session.cwd)}\`${session.branch === undefined ? "" : ` · 브랜치: \`${session.branch}\``}`,
		);
		if (session.prompts.length > 0) {
			lines.push(`- 요청 (${session.prompts.length}):`);
			for (const prompt of session.prompts.slice(0, MAX_PROMPTS)) lines.push(`  - ${brief(prompt, PROMPT_CHARS)}`);
			if (session.prompts.length > MAX_PROMPTS) lines.push(`  - …외 ${session.prompts.length - MAX_PROMPTS}개`);
		}
		if (session.lastAnswer !== undefined) lines.push(`- 마지막 답: ${brief(session.lastAnswer, ANSWER_CHARS)}`);
		if (session.files.length > 0)
			lines.push(
				`- 바꾼 파일 (${session.files.length}): ${session.files
					.slice(0, MAX_FILES)
					.map((file) => `\`${clean(file)}\``)
					.join(", ")}${more(session.files.length, MAX_FILES)}`,
			);
		lines.push(originalLine(session, homeDirs));
		if (session.commands.length > 0) {
			// 확인용 명령이 대부분이라 접어 둔다 (Obsidian의 접힌 콜아웃)
			lines.push("", `> [!note]- 돌린 명령 (${session.commands.length})`);
			for (const command of session.commands.slice(0, MAX_COMMANDS))
				lines.push(`> - \`${brief(command, COMMAND_CHARS).replaceAll("`", "'")}\``);
			if (session.commands.length > MAX_COMMANDS) lines.push(`> - …외 ${session.commands.length - MAX_COMMANDS}개`);
		}
	}
	if (runs.length > 0) {
		lines.push("", "## 실험 실행", "");
		for (const run of runs) {
			lines.push(runHeader(run, homeDirs));
			if (run.log !== undefined) lines.push(`  - 로그: \`${clean(run.log)}\``);
			const whole = run.end?.wholeLog ?? run.end?.partialLog ?? [];
			const extent = run.end?.wholeLog === undefined ? "끝" : "전체";
			// 한 줄짜리는 아래 "로그 끝"으로 충분하다
			if (whole.length > 1) {
				// 글자 그대로 접어 넣는다. 뽑은 숫자는 같이 적지 않는다: 표에서는 이름이 틀릴 수 있다 ("BLEU-1 +0.60"이 차이값)
				lines.push("", `> [!note]- ${clock(run.start)} 로그 ${extent} (${whole.length}줄)`, "> ```text");
				const text = clean(maskSecrets(whole.join("\n"))).replaceAll("```", "'''");
				lines.push(...text.split("\n").map((line) => `> ${line}`));
				lines.push("> ```", "");
				continue;
			}
			if (run.end !== undefined && run.end.metrics.length > 0)
				lines.push(`  - 로그의 숫자: ${run.end.metrics.map(metricText).join(", ")}`);
			if (run.end?.lastLine !== undefined)
				lines.push(`  - 로그 끝: \`${brief(maskSecrets(run.end.lastLine), COMMAND_CHARS).replaceAll("`", "'")}\``);
		}
	}
	if (commits.length > 0) {
		lines.push("", "## 커밋", "");
		for (const commit of commits)
			lines.push(
				`- \`${commit.hash}\` ${clock(commit.time)} ${clean(commit.subject)} (${commit.githubBranch === undefined ? `파일 ${commit.files.length}개` : `GitHub의 \`${commit.githubBranch}\``})`,
			);
	}
	if (pulls.length > 0) {
		lines.push("", "## GitHub PR", "");
		for (const { time, repo, pull, what } of pulls)
			lines.push(
				`- ${clock(time)} ${PULL_EVENT[what]}: [${repo}#${pull.number}](https://github.com/${repo}/pull/${pull.number}) ${clean(pull.title)} (\`${pull.head}\` → \`${pull.base}\`)`,
			);
	}
	return `${lines.join("\n")}\n`;
}

const PULL_EVENT: Record<PullEvent["what"], string> = { opened: "엶", merged: "합침", closed: "합치지 않고 닫음" };

/** 기록에 적는 실행의 첫 두 줄 (명령과 결과, 폴더). 이 줄로 그 실행이 기록에 있는지 안다. */
export function runHeader(run: RunDigest, homeDirs: string[]): string {
	const code =
		run.commit === undefined ? "" : ` · 커밋 \`${run.commit.slice(0, 7)}\`${run.dirty ? " + 커밋 안 한 변경" : ""}`;
	const command = oneLine(hideIdentity(maskSecrets(run.command), homeDirs), COMMAND_CHARS).replaceAll("`", "'");
	return [
		`- ${clock(run.start)} \`${command}\` · ${runResult(run)}`,
		`  - 폴더: \`${onServer(run)}${hideIdentity(run.cwd, homeDirs)}\`${code}`,
	].join("\n");
}

/** 기록에 적는 세션 원본 줄. 이 줄로 그 세션이 기록에 있는지 안다. */
export function originalLine(session: Pick<SessionDigest, "file" | "server">, homeDirs: string[]): string {
	return `${ORIGINAL}\`${onServer(session)}${hideIdentity(session.file, homeDirs)}\``;
}

function onServer({ server }: { server?: string }): string {
	return server === undefined ? "" : `${server}:`;
}

/** 새 기록에서 빠지는 세션이 있는가 (원본이 지워졌을 때). moved의 원본 줄은 다른 프로젝트로 옮긴 세션이라 빠져도 된다. */
export function losesSessions(before: string, after: string, moved: string[]): boolean {
	return before
		.split("\n")
		.some((line) => line.startsWith(ORIGINAL) && !after.includes(line) && !moved.includes(line));
}

/** "loss 0.33 (0.33~1)": 마지막 값과 범위. 어느 쪽이 좋은지는 모르므로 최고라고 적지 않는다. */
function metricText(metric: RunMetric): string {
	const range = metric.min === null || metric.min === metric.max ? "" : ` (${metric.min}~${metric.max})`;
	return `\`${metric.name}\` ${metric.last}${range}`;
}

/** 실행이 어떻게 됐는지. 종료 코드를 모르면 모른다고 적는다 (로그로 짐작하지 않는다). */
function runResult({ end, gpus }: RunDigest): string {
	if (end === undefined) return "끝 기록 없음 (도는 중이거나 감시가 꺼짐)";
	const minutes = Math.round(end.seconds / 60);
	const took =
		minutes < 1
			? `${end.seconds}초`
			: minutes < 60
				? `${minutes}분`
				: `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
	const code = end.exitCode === undefined ? "종료 코드 모름" : `종료 코드 ${end.exitCode}`;
	return [took, ...(gpus.length === 0 ? [] : [`GPU ${gpus.length}장`]), code].join(" · ");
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
