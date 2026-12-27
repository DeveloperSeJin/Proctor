// 에이전트와 주고받은 말을 요청 하나와 그 마지막 답(턴)으로 읽는다. 결과 정리(findings.ts)의 재료.
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { liveSessions } from "./agents.ts";
import { isInside } from "./folder.ts";
import type { WorkHome } from "./homes.ts";
import { hideIdentity, maskSecrets } from "./secrets.ts";
import { humanPrompt, isRecord, jsonLines, parts, sessionFiles } from "./sessions.ts";

/** 요청 하나와 그 답. 글은 비밀과 사용자 이름을 가린 뒤의 것. */
export interface Turn {
	/** 세션 id + 요청 시각: 같은 턴을 두 번 정리하지 않으려고 */
	id: string;
	session: string;
	/** 요청한 시각 (ISO) */
	at: string;
	request: string;
	answer: string;
	cwd: string;
	branch: string | undefined;
	/** WSL이면 배포판 이름 */
	place: string | undefined;
}

type RawTurn = Omit<Turn, "place">;

// 바뀌지 않은 세션 파일은 다시 읽지 않는다 (WSL의 수십 MB 파일)
const known = new Map<string, { version: string; turns: RawTurn[] }>();

/** folders에서 돌린 세션의 턴 중 since 뒤의 것을 시간 순으로. 아직 답하는 중인 턴은 뺀다. */
export async function readTurns(home: WorkHome, folders: string[], since: Date): Promise<Turn[]> {
	if (folders.length === 0) return [];
	const [live, files] = await Promise.all([liveSessions(home), sessionFiles(home.claudeProjectsDir)]);
	const found: Turn[] = [];
	for (const file of files) {
		const { mtimeMs, size } = await stat(file);
		if (mtimeMs < since.getTime()) continue;
		const version = `${mtimeMs}:${size}`;
		const session = basename(file, ".jsonl");
		let turns = known.get(file)?.version === version ? known.get(file)?.turns : undefined;
		if (turns === undefined) {
			turns = parseTurns(await readFile(file, "utf8"), session);
			known.set(file, { version, turns });
		}
		const finished = live.get(session)?.status === "busy" ? turns.slice(0, -1) : turns;
		for (const turn of finished) {
			if (Date.parse(turn.at) < since.getTime() || turn.answer === "") continue;
			if (!folders.some((folder) => isInside(turn.cwd, folder))) continue;
			const clean = (text: string) => hideIdentity(maskSecrets(text), [home.homeDir]);
			found.push({ ...turn, request: clean(turn.request), answer: clean(turn.answer), place: home.wslDistro });
		}
	}
	return found.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/**
 * Claude Code 세션 글을 턴들로. 답은 다음 요청 전의 마지막 말, 없으면 "".
 * 뒤에서 돌던 실험이 끝났다는 알림에 이어 말한 답도 따로 한 턴이다 (요청은 앞의 것).
 * 그러지 않으면 앞의 답이 가려진다: 12-27에 실제 세션에서 숫자가 든 답 58개가 그랬다.
 */
export function parseTurns(text: string, session: string): RawTurn[] {
	const turns: RawTurn[] = [];
	for (const entry of jsonLines(text)) {
		if (entry.isSidechain === true || typeof entry.timestamp !== "string") continue;
		const request = humanPrompt(entry) ?? (isNotification(entry) ? turns.at(-1)?.request : undefined);
		if (request !== undefined) {
			turns.push({
				id: `${session}/${entry.timestamp}`,
				session,
				at: entry.timestamp,
				request,
				answer: "",
				cwd: typeof entry.cwd === "string" ? entry.cwd : "",
				branch: typeof entry.gitBranch === "string" && entry.gitBranch !== "" ? entry.gitBranch : undefined,
			});
			continue;
		}
		const turn = turns.at(-1);
		if (entry.type !== "assistant" || turn === undefined) continue;
		for (const part of parts(isRecord(entry.message) ? entry.message.content : undefined))
			if (part.type === "text" && typeof part.text === "string" && part.text.trim() !== "") turn.answer = part.text;
	}
	return turns;
}

function isNotification(entry: Record<string, unknown>): boolean {
	return entry.type === "user" && isRecord(entry.origin) && entry.origin.kind === "task-notification";
}
