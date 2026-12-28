// 모델 도구 search_vault: 볼트 검색 결과를 짧은 영어 글로 준다. 답은 찾은 줄만 근거로 하게 경로와 줄 번호를 붙인다.
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { vaultRootFromEnv } from "../vault/paths.ts";
import { type SearchResult, searchVault } from "./search.ts";

// 작은 모델의 맥락(32k)을 아끼려고 화면보다 적게 준다
const MAX_HITS_FOR_MODEL = 8;

/** search_vault 도구를 등록한다. 볼트 위치는 PROCTOR_VAULT. */
export function registerSearchTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "search_vault",
		label: "Search vault",
		description:
			"Search the Researcher's research vault (notes, work logs, literature, tasks) by keywords. Returns file paths with matching lines. Use it for questions about past work, papers or decisions. Answer only from what it returns, and cite the paths.",
		parameters: Type.Object({
			query: Type.String({ description: "2-4 keywords in the language of the notes (mostly Korean)" }),
		}),
		async execute(_id, params) {
			const vaultRoot = vaultRootFromEnv(process.env);
			const text =
				vaultRoot === undefined
					? "The vault location is unknown: PROCTOR_VAULT is not set."
					: describeSearch(params.query, await searchVault(vaultRoot, params.query), vaultRoot);
			return { content: [{ type: "text", text }], details: {} };
		},
	});
}

/** 검색 결과를 모델이 읽을 글로. 줄은 볼트 글 그대로. 경로는 전체로: read는 지금 폴더 기준이라 볼트 기준 경로를 열지 못한다. */
export function describeSearch(query: string, result: SearchResult, vaultRoot: string): string {
	if (result.hits.length === 0)
		return `No vault file matches "${query}". Try other keywords, or say it is not recorded.`;
	const shown = result.hits.slice(0, MAX_HITS_FOR_MODEL);
	return [
		`Vault files matching "${query}": ${result.total} (showing ${shown.length})`,
		...(result.missing.length === 0 ? [] : [`Not found in any of them: ${result.missing.join(", ")}`]),
		...shown.flatMap((hit) => [
			join(vaultRoot, hit.path),
			...hit.lines.map((line) => `  ${line.line}: ${line.text}`),
		]),
		// 찾은 뒤 화면에 띄우지 않고 말로 옮겨 적었다 (12-28 시험)
		"If the Researcher asked to see one of these, open it on their screen with show_note.",
	].join("\n");
}
