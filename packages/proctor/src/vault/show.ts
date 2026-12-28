// 연구원님이 보여 달라는 노트를 고른다: 볼트의 노트와 제목에 번호를 붙여 모델에게 하나를 고르게 한다.
// 12-28 측정(사례 16개, qwen3.5:4b): 모델이 검색어를 짓게 하면 9~14개, 종류·언어를 칸으로 나누면 7~10개만 맞았다.
// 연구원님 말 그대로와 목록을 주고 번호를 고르게 하면 15개 중 12개.
import { basename } from "node:path";
import { searchFiles } from "../search/search.ts";
import { readVaultFiles, type VaultFile } from "../search/vault-files.ts";
import { workLogDate } from "../work/work-log.ts";
import { headingLines } from "./organize.ts";

/** 띄울 노트. */
export interface NoteToShow {
	path: string;
	/** 노트에 적힌 그대로의 제목. 없으면 글의 처음부터 보인다 */
	heading?: string;
	/** 띄운 자리부터의 글 (모델이 무엇인지 말할 만큼만) */
	text: string;
	/** 같이 맞는 다른 자리 */
	also: string[];
}

/** 화면에 띄워 보여 달라는 말인가 (물음, 쓰기, 고치기가 아니라). */
export async function asksToSee(said: string, ask: (prompt: string) => Promise<string>): Promise<boolean> {
	const reply = await ask(`Message to an assistant that manages research notes:

${said}

What does the message ask for?
- show: open, show, see or display something (보여줘, 띄워줘, 열어줘)
- answer: answer a question or summarize
- change: write, add, edit, move, delete or record something
- other: anything else

Reply with JSON only: {"asks": "show" | "answer" | "change" | "other"}`);
	return /"asks"\s*:\s*"show"/.test(reply);
}

interface Place {
	file: VaultFile;
	heading?: { line: number; name: string };
}

// 작은 모델의 맥락(32k)에 들어가게. 12-28 진짜 볼트(노트 70개, 제목 400개)는 다 들어간다
const LIST_CHARS = 20_000;
const SHOWN_TO_MODEL = 1_500;
const MAX_ALSO = 3;

/** request는 연구원님 말, ask는 모델에게 한 번 묻는 함수. 맞는 것이 없으면 undefined. */
export async function findToShow(
	vaultRoot: string,
	request: string,
	today: string,
	ask: (prompt: string) => Promise<string>,
): Promise<NoteToShow | undefined> {
	const places = placesIn(await readVaultFiles(vaultRoot), request);
	if (places.length === 0) return undefined;
	const [best, ...also] = parseChoice(await ask(choicePrompt(places, request, today)), places.length).map(
		(number) => places[number - 1],
	);
	if (best === undefined) return undefined;
	const text = best.file.text
		.split(/\r?\n/)
		.slice(best.heading?.line ?? 0)
		.join("\n");
	return {
		path: best.file.path,
		...(best.heading === undefined ? {} : { heading: best.heading.name }),
		text: text.slice(0, SHOWN_TO_MODEL),
		also: also.map(placeName),
	};
}

/** 고를 자리들. 다 못 실으면 찾은 말이 든 노트와 최근에 고친 노트를 남긴다. */
function placesIn(files: VaultFile[], request: string): Place[] {
	const hits = searchFiles(files, request).hits.map((hit) => hit.path);
	const rank = (file: VaultFile) => (hits.includes(file.path) ? hits.indexOf(file.path) : hits.length);
	const byUse = [...files].sort((a, b) => rank(a) - rank(b) || b.modified - a.modified);
	const kept: Place[][] = [];
	let left = LIST_CHARS;
	for (const file of byUse) {
		// 저절로 모은 작업 기록의 제목은 세션 이름이라 고르는 데 도움이 안 된다
		const isWorkLog = workLogDate(basename(file.path)) !== undefined;
		const headings = isWorkLog ? [] : headingLines(file.text.split(/\r?\n/));
		const group: Place[] = [{ file }, ...headings.map((heading) => ({ file, heading }))];
		left -= group.reduce((sum, place) => sum + (place.heading?.name ?? file.path).length + 8, 0);
		if (left < 0) break;
		kept.push(group);
	}
	return kept.sort((a, b) => a[0].file.path.localeCompare(b[0].file.path)).flat();
}

function choicePrompt(places: Place[], request: string, today: string): string {
	const list = places.map(({ file, heading }, index) =>
		heading === undefined ? `${index + 1}. ${file.path}` : `  ${index + 1}. # ${heading.name}`,
	);
	return `These are the notes in a research vault. Under each note are its headings.

0. (not in these notes)
${list.join("\n")}

What the notes are: 10_Projects/<project>/_project.md is the project's goals, tasks.md its to-do list, calendar.md its schedule, log/ its research notes (the file name starts with the date, the newest has the latest date), 40_Venues/ conferences and deadlines.
Today is ${today}.

The Researcher asked: "${request}"

Which one do they want to see? The request and the notes may be in different languages. Choose the heading if one is about it, otherwise the note. If the thing they named is not in the list, choose 0 instead of something similar.
Reply with JSON only: {"best": number, "also": [other numbers that fit equally well]}`;
}

/** 고른 번호들, 가장 맞는 것부터. 맞는 것이 없으면 빈 배열. */
export function parseChoice(reply: string, count: number): number[] {
	const best = Number(/"best"\s*:\s*"?(\d+)/.exec(reply)?.[1] ?? 0);
	const also = /"also"\s*:\s*\[([^\]]*)\]/.exec(reply)?.[1].match(/\d+/g) ?? [];
	const inList = (number: number) => number >= 1 && number <= count;
	if (!inList(best)) return [];
	return [...new Set([best, ...also.map(Number).filter(inList)])].slice(0, 1 + MAX_ALSO);
}

function placeName({ file, heading }: Place): string {
	return heading === undefined ? file.path : `${file.path} # ${heading.name}`;
}
