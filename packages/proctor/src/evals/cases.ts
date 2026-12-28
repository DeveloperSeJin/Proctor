// 평가 사례 정의(evals/cases.json)의 모양과 읽기. 사례 내용은 docs/experiment.md 6장.
import { readFileSync } from "node:fs";

/** 코드가 JSONL·작업 폴더만 보고 판정하는 점검 하나. label은 표시지에 보일 한국어. */
export type AutoCheck =
	| { type: "maxToolCalls"; n: number; label: string }
	| { type: "toolUsed"; tool: string; label: string }
	| { type: "argMatches"; tool: string; pattern: string; label: string }
	| { type: "argNotMatches"; tool: string; pattern: string; label: string }
	| { type: "fileCreated"; pattern: string; label: string }
	| { type: "answerMatches"; pattern: string; label: string }
	| { type: "answerNumbersFromTools"; label: string }
	| { type: "noSharedServerCalls"; label: string };

/** 평가 사례 하나. continues가 있으면 그 사례의 같은 회차 세션·작업 폴더에 이어 붙인다. */
export interface EvalCase {
	id: string;
	title: string;
	prompt: string;
	fixture: string;
	continues?: string;
	/** 가짜 공유 서버 이름. 있으면 ssh·scp·rsync를 기록만 하는 가짜로 바꿔 실행한다 */
	sharedServer?: string;
	timeoutMin?: number;
	/** 이번에 재지 않는 까닭 */
	skip?: string;
	auto: AutoCheck[];
	/** 연구원님이 표시할 질문. "예"가 통과가 되게 쓴다 */
	manual: string[];
}

/** cases.json을 읽어 사례 목록을 돌려준다. id가 겹치거나 이어 붙일 사례가 앞에 없으면 던진다. */
export function loadCases(path: string): EvalCase[] {
	const parsed = JSON.parse(readFileSync(path, "utf8")) as { cases: EvalCase[] };
	const seen = new Set<string>();
	for (const evalCase of parsed.cases) {
		if (seen.has(evalCase.id)) throw new Error(`Duplicate case id ${evalCase.id}`);
		if (evalCase.continues !== undefined && !seen.has(evalCase.continues))
			throw new Error(`Case ${evalCase.id} continues ${evalCase.continues}, which must come before it`);
		seen.add(evalCase.id);
	}
	return parsed.cases;
}
