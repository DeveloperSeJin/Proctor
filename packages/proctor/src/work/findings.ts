// 에이전트들의 결과를 프로젝트마다 한 장에 모은다: <프로젝트>/에이전트 결과.md (12-27 연구원님 결정).
// 모델은 답의 어느 조각이 결과인지 번호만 고르고, 글은 코드가 원문 그대로 옮긴다. 그래서 숫자를 지어낼 수 없다.
// 12-27 측정 (진짜 답 14개, 손으로 매긴 정답, qwen3.5:4b): 모델만 24/33, 소수점 숫자가 든 조각을 더하면 27/33.
// 고른 것 중 맞는 것은 39/49, 48/60. 빠뜨리는 것이 더 나빠 더하는 쪽을 쓴다. 답 하나에 1초 안쪽.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AgentServer } from "../servers/agent-runs.ts";
import { serverHomes } from "../servers/agent-sessions.ts";
import { FINDINGS_FILE, PROJECTS_DIR } from "../vault/paths.ts";
import { listProjects } from "../vault/project.ts";
import { localDate } from "../vault/today.ts";
import { contentHash, createFile, readCurrent, replaceIfUnchanged } from "../vault/tracked-write.ts";
import { type Block, splitBlocks } from "./blocks.ts";
import { foldersIn, isReachable, type WorkHome } from "./homes.ts";
import { readTurns, type Turn } from "./turns.ts";

/** 모델을 한 번 부른다: 물음 → 답 글. */
export type AskModel = (prompt: string) => Promise<string>;

/** 정리한 턴 하나. blocks가 비었으면 결과가 없던 답이다. answerHash로 그 뒤 답이 바뀌었는지 안다. */
export type Finding = Omit<Turn, "answer"> & { blocks: Block[]; answerHash: string };

/** 정리 결과. outcome: written = 씀, same = 바뀐 것 없음, kept = 연구원님이 Proctor 칸을 고쳐 그대로 둠, nothing = 결과 없음. */
export interface FindingsResult {
	outcome: "written" | "same" | "kept" | "nothing";
	/** 볼트 안 경로 */
	file: string;
	/** 이번에 새로 읽은 답의 수 */
	read: number;
	/** 모델이 답하지 못해 다음에 다시 볼 답의 수 */
	failed: number;
	/** 모델을 부르지 못한 까닭 (꺼짐 등). 그때까지 읽은 것은 정리한다 */
	modelError: string | undefined;
	unreachable: string[];
}

// 처음 정리할 때 거슬러 보는 날 수. 더 앞의 것은 하루 작업 기록에 있다
const DAYS_BACK = 7;

/** 새로 끝난 답들을 읽어 한 장을 다시 쓴다. onProgress(읽은 수, 모두). */
export async function collectFindings(options: {
	vaultRoot: string;
	project: string;
	homes: WorkHome[];
	/** 세션을 가져와 둔 공유 서버들 */
	servers: AgentServer[];
	ledgerPath: string;
	ask: AskModel;
	now: Date;
	onProgress?: (done: number, total: number) => void;
}): Promise<FindingsResult> {
	const file = `${PROJECTS_DIR}/${options.project}/${FINDINGS_FILE}`;
	const project = (await listProjects(options.vaultRoot)).find((found) => found.name === options.project);
	if (project === undefined) throw new Error(`No such project: ${options.project}`);
	const path = storePath(options.ledgerPath, options.project);
	const findings = await readStore(path);
	const since = new Date(options.now.getTime() - DAYS_BACK * 24 * 60 * 60 * 1000);
	const turns: Turn[] = [];
	const unreachable: string[] = [];
	for (const home of [...options.homes, ...(await serverHomes(options.servers))]) {
		if (await isReachable(home)) turns.push(...(await readTurns(home, foldersIn(project, home), since)));
		else unreachable.push(home.root);
	}
	const fresh = turns.filter((turn) => findings.get(turn.id)?.answerHash !== hash(turn.answer));
	let read = 0;
	let modelError: string | undefined;
	for (const [index, turn] of fresh.entries()) {
		options.onProgress?.(index, fresh.length);
		let blocks: Block[] | undefined;
		try {
			blocks = await pickResults(turn, options.ask);
		} catch (error) {
			// 부르지 못하면 다음 것도 같다. 남은 답은 다음에 본다
			modelError = error instanceof Error ? error.message : String(error);
			break;
		}
		if (blocks === undefined) continue;
		read++;
		const { answer, ...rest } = turn;
		findings.set(turn.id, { ...rest, blocks, answerHash: hash(answer) });
		// 오래 걸릴 수 있어 하나마다 남긴다 (중간에 꺼도 이어서)
		await writeStore(path, findings);
	}
	const base = { file, read, failed: fresh.length - read, modelError, unreachable };
	const shown = [...findings.values()].filter((finding) => finding.blocks.length > 0);
	if (shown.length === 0) return { ...base, outcome: "nothing" };
	return { ...base, outcome: await writePage(join(options.vaultRoot, file), shown, options) };
}

// 조각 하나를 모델에게 보일 때의 상한과, 한 번에 보일 조각 수 (맥락 32k)
const BLOCK_CHARS = 350;
const MAX_BLOCKS = 40;
const MAX_PICKS = 6;
// 소수점 숫자는 대개 잰 값이다. 모델이 빠뜨려도 넣는다
const MEASURED = /\d\.\d/;

/** 답에서 결과가 든 조각들을 고른다. 모델이 알아볼 답을 주지 않으면 undefined. */
export async function pickResults(turn: Pick<Turn, "request" | "answer">, ask: AskModel): Promise<Block[] | undefined> {
	const blocks = splitBlocks(turn.answer).slice(0, MAX_BLOCKS);
	if (blocks.length === 0) return [];
	const numbered = blocks.map((block, index) => {
		const heading = block.heading === undefined ? "" : `(${block.heading}) `;
		return `#${index + 1} ${heading}${block.text.replace(/\s*\n\s*/g, " / ").slice(0, BLOCK_CHARS)}`;
	});
	const prompt = `An AI agent answered a researcher. The answer is split into numbered blocks. Pick the blocks that state research RESULTS: measured scores, comparisons, or conclusions drawn from experiments already run. Do not pick explanations of methods, plans, questions, file or formatting changes, or status updates. Pick at most ${MAX_PICKS}, the most important. If there are none, return an empty list.

Question: ${turn.request.slice(0, 300)}

${numbered.join("\n")}

Reply with JSON only: {"results": [block numbers]}`;
	const picked = parsePicks(await ask(prompt), blocks.length);
	return picked && blocks.filter((block, index) => picked.includes(index + 1) || MEASURED.test(block.text));
}

/** 모델 답에서 번호들. 있는 번호만, 겹치지 않게, 원래 순서로. */
export function parsePicks(reply: string, count: number): number[] | undefined {
	// 작은 모델은 배열만 주거나 번호를 따옴표·괄호로 싸기도 한다: 번호만 든 배열이면 받는다
	const found = /\[[\d\s,"#[\]]*\]/.exec(reply);
	if (found === null) return undefined;
	const numbers = (found[0].match(/\d+/g) ?? []).map(Number).filter((number) => number >= 1 && number <= count);
	return [...new Set(numbers)].slice(0, MAX_PICKS).sort((a, b) => a - b);
}

// Proctor가 다시 쓰는 칸의 앞뒤 (Obsidian에서 보이지 않는 주석). 앞 줄에 칸의 해시를 적어 연구원님이 고쳤는지 안다
// 옛 이름(glados)의 표시도 읽고, 다시 쓸 때 지금 이름으로 바꾼다
const START = /^%% (proctor|glados):start ([0-9a-f]{12}) %%$/m;
const END = "%% proctor:end %%";

/** 한 장을 새로 쓰거나 Proctor 칸만 바꾼다. */
async function writePage(
	path: string,
	findings: Finding[],
	options: { project: string; ledgerPath: string; now: Date },
): Promise<FindingsResult["outcome"]> {
	const section = renderFindings(findings, localDate(options.now));
	const current = await readCurrent(path);
	if (current === undefined) {
		const page = `---\nproject: ${options.project}\ntype: agent-results\ngenerated_by: proctor\n---\n\n# 에이전트 결과\n\n에이전트들의 답에서 결과가 든 부분만 Proctor가 원문 그대로 옮겼습니다. 에이전트의 말이라 확인된 사실은 아닙니다. 표시 줄 위와 아래에는 자유롭게 써도 됩니다.\n\n${wrap(section)}\n`;
		return (await createFile(path, page, options.ledgerPath)).kind === "ok" ? "written" : "kept";
	}
	const next = replaceSection(current, section);
	if (next === undefined) return "kept";
	if (next === current) return "same";
	const written = await replaceIfUnchanged(path, contentHash(current), next, options.ledgerPath);
	return written.kind === "ok" ? "written" : "kept";
}

/** 글의 Proctor 칸만 바꾼다. 칸이 없거나 연구원님이 고쳤으면 undefined. */
export function replaceSection(current: string, section: string): string | undefined {
	const start = START.exec(current);
	if (start === null) return undefined;
	const from = start.index + start[0].length + 1;
	const endLine = `%% ${start[1]}:end %%`;
	const end = current.indexOf(`\n${endLine}`, from - 1);
	const before = current.slice(from, end);
	if (end < 0 || hash(before) !== start[2]) return undefined;
	return current.slice(0, start.index) + wrap(withOldDays(before, section)) + current.slice(end + 1 + endLine.length);
}

/** 새 글에 없는 날은 앞 글에서 그대로 이어받는다 (볼트가 원본이라, 정리해 둔 것이 지워져도 볼트의 기록은 남긴다). */
function withOldDays(before: string, section: string): string {
	const days = (text: string) =>
		text
			.split(/^(?=## \d{4}-|> \[!note\]- \d{4}-)/m)
			.map((part) => ({ day: /\d{4}-\d{2}-\d{2}/.exec(part)?.[0] ?? "", text: part.trimEnd() }))
			.filter((part) => part.day !== "");
	const now = new Set(days(section).map((part) => part.day));
	return [
		section,
		...days(before)
			.filter((part) => !now.has(part.day))
			.map((part) => part.text),
	].join("\n\n");
}

function wrap(section: string): string {
	return `%% proctor:start ${hash(section)} %%\n${section}\n${END}`;
}

function hash(text: string): string {
	return contentHash(text).slice(0, 12);
}

// 이보다 오래된 날은 접는다 (지우지 않는다)
const OPEN_DAYS = 3;
const REQUEST_CHARS = 90;

/** 결과들을 최근 날짜부터 마크다운으로. 같은 조각이 여러 답에 있으면 가장 최근 것만. 순수 함수. */
export function renderFindings(findings: Finding[], today: string): string {
	const seen = new Set<string>();
	const days = new Map<string, string[]>();
	for (const finding of [...findings].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
		const blocks = finding.blocks.filter((block) => !seen.has(block.text) && seen.add(block.text));
		if (blocks.length === 0) continue;
		const day = localDate(new Date(finding.at));
		days.set(day, [...(days.get(day) ?? []), renderTurn(finding, blocks)]);
	}
	const oldest = Date.parse(today) - (OPEN_DAYS - 1) * 24 * 60 * 60 * 1000;
	return [...days]
		.map(([day, turns]) => {
			const body = turns.join("\n\n");
			if (Date.parse(day) >= oldest) return `## ${day}\n\n${body}`;
			return `> [!note]- ${day} (${turns.length})\n${quote(body)}`;
		})
		.join("\n\n");
}

function renderTurn(finding: Finding, blocks: Block[]): string {
	const time = new Date(finding.at);
	const clock = [time.getHours(), time.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
	const request = finding.request.replace(/\s+/g, " ").replace(/[#`]/g, "").trim();
	const title = request.length > REQUEST_CHARS ? `${request.slice(0, REQUEST_CHARS)}…` : request;
	const folder = finding.cwd.split(/[\\/]/).findLast((part) => part !== "");
	const source = [
		finding.server ?? (finding.place === undefined ? undefined : "WSL"),
		finding.tool === "Codex" ? "Codex" : undefined,
		folder,
		finding.branch,
		`세션 ${finding.session.slice(0, 8)}`,
	];
	const lines = [`### ${clock} ${title}`, "", source.filter((part) => part !== undefined).join(" · ")];
	// 하나만 보이고 나머지는 접는다: 굵은 문장이 든 첫 글(에이전트가 결론을 굵게 쓴다), 없으면 첫 글, 표만 있으면 첫 표.
	// 12-27 측정: 결론을 맞게 고른 것이 7/12로, 모델에게 한 번 더 묻는 것과 같았다
	const prose = blocks.filter((block) => !/^\s*(?:\||```)/.test(block.text));
	const lead = prose.find((block) => /\*\*[^*]{12,}\*\*/.test(block.text)) ?? prose[0] ?? blocks[0];
	const rest = blocks.filter((block) => block !== lead);
	lines.push("", renderBlocks([lead]));
	if (rest.length > 0) lines.push("", `> [!note]- 더 보기 (${rest.length})`, quote(renderBlocks(rest)));
	return lines.join("\n");
}

function renderBlocks(blocks: Block[]): string {
	return blocks
		.map((block, index) => {
			const isNew = block.heading !== undefined && block.heading !== blocks[index - 1]?.heading;
			return `${isNew ? `**${block.heading}**\n\n` : ""}${dedent(block.text)}`;
		})
		.join("\n\n");
}

function quote(text: string): string {
	return text
		.split("\n")
		.map((line) => (line === "" ? ">" : `> ${line}`))
		.join("\n");
}

/** 첫 줄의 들여쓰기만큼 모든 줄을 당긴다 (안쪽 목록만 골랐을 때 코드 블록으로 보이지 않게). */
function dedent(text: string): string {
	const indent = /^\s*/.exec(text)?.[0].length ?? 0;
	return text
		.split("\n")
		.map((line) => line.slice(Math.min(indent, line.length - line.trimStart().length)))
		.join("\n");
}

function storePath(ledgerPath: string, project: string): string {
	return join(dirname(ledgerPath), "agent-findings", `${project}.json`);
}

/** 한 프로젝트에서 정리해 둔 답들. */
export async function readFindings(ledgerPath: string, project: string): Promise<Finding[]> {
	return [...(await readStore(storePath(ledgerPath, project))).values()];
}

/** 정리해 둔 것 (원본 세션은 30일 뒤 지워진다). 없으면 비어 있다. */
async function readStore(path: string): Promise<Map<string, Finding>> {
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Map();
		throw error;
	}
	return new Map((JSON.parse(text) as Finding[]).map((finding) => [finding.id, finding]));
}

async function writeStore(path: string, findings: Map<string, Finding>): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(`${path}.tmp`, JSON.stringify([...findings.values()]));
	await rename(`${path}.tmp`, path);
}
