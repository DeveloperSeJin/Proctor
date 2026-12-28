// 볼트 낱말 검색 (docs/record.md 2장 "검색·질문"의 첫 판): 검색어의 낱말이 든 파일과 그 줄을 찾는다. 모델·색인 없음.
// 볼트가 커져 느려지면 색인(SQLite FTS5)으로 바꾼다. PDF와 임베딩 검색은 아직 없다.
import { PROJECTS_DIR } from "../vault/paths.ts";
import { readVaultFiles, titleOf, type VaultFile } from "./vault-files.ts";

/** 찾은 줄. line은 1부터. */
export interface SearchLine {
	line: number;
	text: string;
}

/** 찾은 파일 하나. */
export interface SearchHit {
	/** 볼트 안 경로 */
	path: string;
	title: string;
	/** 프로젝트 폴더 이름. 프로젝트 밖 파일이면 undefined */
	project: string | undefined;
	lines: SearchLine[];
}

/** 검색 결과. total은 자르기 전 수. missing은 찾은 파일 어디에도 없는 낱말. */
export interface SearchResult {
	hits: SearchHit[];
	total: number;
	missing: string[];
}

const MAX_HITS = 30;
const LINES_PER_HIT = 3;
const LINE_CHARS = 200;

/** 볼트에서 찾는다. project를 주면 그 프로젝트 안에서만. */
export async function searchVault(vaultRoot: string, query: string, project?: string): Promise<SearchResult> {
	return searchFiles(await readVaultFiles(vaultRoot), query, project);
}

// 가장 잘 맞은 파일 점수의 이 비율보다 낮으면 뺀다 (흔한 낱말 하나만 맞은 파일)
const KEEP_RATIO = 0.5;

/**
 * 파일들에서 찾는다. 드문 낱말일수록, 파일 이름이나 글 속 제목에 있으면 두 배로 친다:
 * 12-25 시험에서 모델이 "2026-12-24 work log entry"로 찾자, 맞은 낱말 수만 세던 때는 날짜가 다른 파일이 이겼다.
 */
export function searchFiles(files: VaultFile[], query: string, project?: string): SearchResult {
	const terms = searchTerms(query);
	if (terms.length === 0) return { hits: [], total: 0, missing: [] };
	const scored = files
		.filter((file) => project === undefined || projectOf(file.path) === project)
		.map((file) => score(file, terms))
		.filter((file) => file.matched.length > 0);
	const weights = new Map(
		terms.map((term) => [
			term,
			Math.log(1 + files.length / Math.max(1, scored.filter((file) => file.matched.includes(term)).length)),
		]),
	);
	const points = (file: ReturnType<typeof score>) =>
		file.matched.reduce((sum, term) => sum + (weights.get(term) ?? 0) * (file.inTitle.includes(term) ? 2 : 1), 0);
	const ranked = scored
		.map((file) => ({ ...file, points: points(file) }))
		.sort((a, b) => b.points - a.points || b.lines.length - a.lines.length || b.file.modified - a.file.modified);
	const best = ranked.filter((file) => file.points >= ranked[0].points * KEEP_RATIO);
	const found = new Set(best.flatMap((file) => file.matched));
	return {
		hits: best.slice(0, MAX_HITS).map(({ file, lines }) => ({
			path: file.path,
			title: titleOf(file.path).normalize("NFC"),
			project: projectOf(file.path),
			lines: bestLines(lines),
		})),
		total: best.length,
		missing: best.length === 0 ? [] : terms.filter((term) => !found.has(term)),
	};
}

// 낱말 끝에 붙는 조사. 떼면 "전처리를"로 "전처리"를 찾는다 (긴 것부터)
const PARTICLES = /(?:에서|으로|까지|부터|은|는|이|가|을|를|의|에|로|와|과|도)$/;
// 조사를 뗀 뒤 남아야 하는 글자 수 ("회의"에서 "의"를 떼지 않게)
const MIN_STEM = 2;

/** 검색어를 낱말로: 띄어쓰기로 나누고, 앞뒤 문장 부호와 한국어 조사를 뗀다. */
export function searchTerms(query: string): string[] {
	const words = fold(query)
		.split(/\s+/)
		.map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
		.filter((word) => word !== "")
		.map((word) => {
			const stem = word.replace(PARTICLES, "");
			return stem.length >= MIN_STEM ? stem : word;
		});
	return [...new Set(words)];
}

interface ScoredLine extends SearchLine {
	matches: number;
}

function score(file: VaultFile, terms: string[]) {
	const path = fold(file.path);
	const title = fold(titleOf(file.path));
	const matched = new Set(terms.filter((term) => path.includes(term)));
	const inTitle = new Set(terms.filter((term) => title.includes(term)));
	const lines: ScoredLine[] = [];
	for (const [index, text] of file.text.split("\n").entries()) {
		const folded = fold(text);
		const inLine = terms.filter((term) => folded.includes(term));
		if (inLine.length === 0) continue;
		const isHeading = /^#{1,6}\s/.test(text);
		for (const term of inLine) {
			matched.add(term);
			if (isHeading) inTitle.add(term);
		}
		// 같은 수가 맞았으면 제목 줄을 먼저 보인다
		const matches = inLine.length + (isHeading ? 0.5 : 0);
		lines.push({ line: index + 1, text: clip(text, folded.indexOf(inLine[0])), matches });
	}
	return { file, matched: [...matched], inTitle: [...inTitle], lines };
}

/** 낱말이 많이 든 줄을 골라 파일 순서대로. */
function bestLines(lines: ScoredLine[]): SearchLine[] {
	return [...lines]
		.sort((a, b) => b.matches - a.matches || a.line - b.line)
		.slice(0, LINES_PER_HIT)
		.sort((a, b) => a.line - b.line)
		.map(({ line, text }) => ({ line, text }));
}

/** 긴 줄은 찾은 낱말 둘레만. */
function clip(text: string, at: number): string {
	const start = Math.max(0, at - LINE_CHARS / 4);
	const part = text.slice(start, start + LINE_CHARS);
	return `${start > 0 ? "…" : ""}${part.trim()}${start + LINE_CHARS < text.length ? "…" : ""}`;
}

function projectOf(path: string): string | undefined {
	const [top, project, rest] = path.split("/");
	return top === PROJECTS_DIR && rest !== undefined ? project : undefined;
}

// 대소문자와 한글 자모 분리(맥에서 만든 파일 이름)를 맞춘다
function fold(text: string): string {
	return text.normalize("NFC").toLowerCase();
}
