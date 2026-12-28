// 개요의 "진행 사항": 에이전트들의 최근 답에서 고른 결과(findings.ts)와 최근 연구노트를 모델이 몇 문장으로 요약한다
// (12-28 연구원님 요청). 일정과 할 일은 모델 없이 화면이 바로 쓴다 (web/ui/progress-section.ts).
// 결과 한 장과 달리 모델이 글을 쓴다. 그래서 문장마다 근거 조각 하나를 대게 하고, 그 조각에 없는 숫자가 든 문장은 코드가 버린다.
// 답 전체를 근거로 주면 작은 모델이 여러 내용을 섞어, 숫자는 맞아도 뜻이 틀렸다 (12-28, qwen3.5:4b, 3문장 중 2). 원문도 함께 보인다.
// 언제든 다시 쓸 수 있는 글이라 볼트가 아니라 결과를 정리해 둔 곳에 둔다.

import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { language, t } from "../language.ts";
import { addDays } from "../vault/calendar.ts";
import { listNotes, readNote } from "../vault/notes.ts";
import { contentHash, readCurrent } from "../vault/tracked-write.ts";
import { type Block, splitBlocks } from "./blocks.ts";
import type { AskModel, Finding } from "./findings.ts";
import { isRecord } from "./sessions.ts";

/** 요약 한 문장과 그 근거. */
export interface ProgressItem {
	text: string;
	/** 근거가 된 조각의 원문 */
	quote: string;
	/** 그 답을 받은 요청 (앞부분). 연구노트면 제목 */
	request: string;
	/** 그 요청의 시각 (ISO). 연구노트면 날짜 */
	at: string;
	/** 연구노트에서 왔으면 그 파일 이름 */
	note?: string;
}

/** 한 프로젝트의 진행 사항. */
export interface Progress {
	/** 쓴 때 (ISO) */
	written: string;
	/** 재료의 해시: 새 답이 없으면 다시 쓰지 않는다 */
	source: string;
	items: ProgressItem[];
}

// 재료: 최근 답 12개에서 3조각씩 (모두 합쳐 6천 토큰쯤, 맥락 32k)
const MAX_ANSWERS = 12;
const BLOCKS_PER_ANSWER = 3;
const BLOCK_CHARS = 400;
const REQUEST_CHARS = 150;
const MAX_ANSWER_ITEMS = 4;
// 연구노트: 최근 2주의 5편에서 4조각씩
const NOTE_DAYS = 14;
const MAX_NOTES = 5;
const BLOCKS_PER_NOTE = 4;
const MAX_NOTE_ITEMS = 3;

function progressPath(ledgerPath: string, project: string): string {
	return join(dirname(ledgerPath), "agent-progress", `${project}.json`);
}

/** 써 둔 진행 사항. 없으면 undefined. */
export async function readProgress(ledgerPath: string, project: string): Promise<Progress | undefined> {
	const text = await readCurrent(progressPath(ledgerPath, project));
	return text === undefined ? undefined : (JSON.parse(text) as Progress);
}

/** 새 결과가 있으면 진행 사항을 다시 쓴다. 쓸 수 있는 문장이 없으면 앞의 것을 두고 오류를 던진다. */
export async function updateProgress(options: {
	project: string;
	findings: Finding[];
	notes: ProgressNote[];
	ledgerPath: string;
	ask: AskModel;
	now: Date;
}): Promise<void> {
	const { project, ask } = options;
	const answers = progressSources(options.findings);
	const notes = noteSources(options.notes);
	if (answers.length + notes.length === 0) return;
	const source = contentHash(JSON.stringify([answers, notes, ...(language() === "en" ? ["en"] : [])])).slice(0, 12);
	if ((await readProgress(options.ledgerPath, options.project))?.source === source) return;
	// 따로 묻는다: 한꺼번에 주면 작은 모델이 긴 답만 고르고 노트를 빠뜨릴 수 있다
	const summarize = async (sources: ProgressSource[], from: string, count: number) =>
		sources.length === 0
			? []
			: parseProgress(await ask(progressPrompt(project, sources, from, count)), sources).slice(0, count);
	const fromNotes = await summarize(notes, "the researcher's own notes", MAX_NOTE_ITEMS);
	const fromAnswers = await summarize(answers, "what AI agents reported to the researcher", MAX_ANSWER_ITEMS);
	const items = [...fromNotes, ...fromAnswers].sort((a, b) => b.at.slice(0, 10).localeCompare(a.at.slice(0, 10)));
	if (items.length === 0) throw new Error(t`모델이 쓴 요약에 쓸 수 있는 문장이 없습니다`);
	const path = progressPath(options.ledgerPath, options.project);
	const progress: Progress = { written: options.now.toISOString(), source, items };
	await mkdir(dirname(path), { recursive: true });
	await writeFile(`${path}.tmp`, JSON.stringify(progress));
	await rename(`${path}.tmp`, path);
}

/** 모델에게 보일 조각 하나. */
export interface ProgressSource {
	at: string;
	request: string;
	text: string;
	note?: string;
}

/** 요약할 연구노트 한 편. */
export interface ProgressNote {
	file: string;
	date: string;
	title: string;
	/** 앞머리를 뺀 글 */
	body: string;
}

/** 최근 2주의 연구노트를 늦은 것부터. */
export async function recentNotes(vaultRoot: string, project: string, today: string): Promise<ProgressNote[]> {
	const since = addDays(today, -NOTE_DAYS);
	const recent = (await listNotes(vaultRoot, project)).filter(({ date }) => date !== undefined && date >= since);
	const notes = await Promise.all(
		recent.slice(0, MAX_NOTES).map(async ({ file, date = "", title }) => {
			const content = (await readNote(vaultRoot, project, file))?.content ?? "";
			return { file, date, title, body: content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "") };
		}),
	);
	return notes.filter((note) => note.body.trim() !== "");
}

/** 노트의 앞쪽 조각들. 빈 목록 줄 같은 것은 뺀다. */
export function noteSources(notes: ProgressNote[]): ProgressSource[] {
	return notes.flatMap(({ file, date, title, body }) =>
		splitBlocks(body)
			.filter((block) => (block.text.match(/\p{L}/gu)?.length ?? 0) >= 5)
			.slice(0, BLOCKS_PER_NOTE)
			.map((block) => ({ at: date, request: title, text: excerpt(block), note: file })),
	);
}

function excerpt({ heading, text }: Block): string {
	return (heading === undefined ? text : `(${heading})\n${text}`).slice(0, BLOCK_CHARS);
}

/** 최근 답의 조각부터. 글이 있으면 표와 코드는 뺀다: 모델이 표의 칸 하나를 뜻 없이 옮긴다. */
export function progressSources(findings: Finding[]): ProgressSource[] {
	return findings
		.filter((finding) => finding.blocks.length > 0)
		.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
		.slice(0, MAX_ANSWERS)
		.flatMap(({ at, request, blocks }) => {
			const prose = blocks.filter((block) => !/^\s*(?:\||```)/.test(block.text));
			return (prose.length > 0 ? prose : blocks).slice(0, BLOCKS_PER_ANSWER).map((block) => ({
				at,
				request: request.replace(/\s+/g, " ").trim().slice(0, REQUEST_CHARS),
				text: excerpt(block),
			}));
		});
}

export function progressPrompt(project: string, sources: ProgressSource[], from: string, count: number): string {
	const excerpts = sources.map(({ at, request, text, note }, index) => {
		const previous = sources[index - 1];
		const isSame = previous?.at === at && previous.note === note;
		return `${isSame ? "" : `\n${at.slice(0, 10)} ${note === undefined ? "Request" : "Note"}: ${request}\n`}[${index + 1}] ${text}`;
	});
	const sentence = language() === "en" ? "plain English sentence" : "plain Korean sentence (polite form, -습니다)";
	return `Below are numbered excerpts from ${from} on the project "${project}", newest first.
${excerpts.join("\n")}

Write a progress summary for the researcher in ${language() === "en" ? "English" : "Korean"}. Choose up to ${count} excerpts that matter most for the project: findings, finished work, open problems. For each, write one ${sentence} that says the same as that excerpt, shorter. Use only that one excerpt: do not combine excerpts, and keep what each number belongs to. Copy numbers and names exactly.
Reply with JSON only: {"items": [{"source": excerpt number, "text": "sentence"}]}`;
}

/** 모델 답에서 근거가 있는 문장만. 근거 조각에 없는 숫자가 들었으면 버린다. */
export function parseProgress(reply: string, sources: ProgressSource[]): ProgressItem[] {
	const found = /\{[\s\S]*\}/.exec(reply);
	if (found === null) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(found[0]);
	} catch {
		return [];
	}
	if (!isRecord(parsed) || !Array.isArray(parsed.items)) return [];
	return parsed.items.flatMap((item: unknown) => {
		if (!isRecord(item) || typeof item.text !== "string" || item.text.trim() === "") return [];
		const source = sources[Number(item.source) - 1];
		if (source === undefined) return [];
		const known = new Set(numbersIn(`${source.at.slice(0, 10)} ${source.request} ${source.text}`));
		if (!numbersIn(item.text).every((number) => known.has(number))) return [];
		return [
			{ text: item.text.trim(), quote: source.text, request: source.request, at: source.at, note: source.note },
		];
	});
}

/** 글 속의 숫자들. 1,234와 1234는 같은 수다. */
function numbersIn(text: string): string[] {
	return text.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) ?? [];
}
