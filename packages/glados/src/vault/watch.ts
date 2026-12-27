// 볼트가 바뀌면 알린다 (Obsidian·다른 컴퓨터에서 고친 것을 화면에 바로 보이려고). 3초마다 파일 시각을 견준다 (docs/record.md 2장):
// 볼트가 Google Drive 같은 네트워크 폴더일 수 있어 fs.watch에 기대지 않는다.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { markdownPaths } from "../search/vault-files.ts";

const INTERVAL_MS = 3000;

/** 볼트를 지켜본다. 처음 본 상태는 알리지 않는다. 멈추는 함수를 돌려준다. */
export function watchVault(vaultRoot: string, onChange: () => void, intervalMs = INTERVAL_MS): () => void {
	let stopped = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let before: string | undefined;
	const look = async () => {
		// 볼트가 잠깐 안 보이면(드라이브 끊김) 다음에 다시 본다
		const now = await fingerprint(vaultRoot).catch(() => undefined);
		if (stopped) return;
		if (now !== undefined) {
			if (before !== undefined && now !== before) onChange();
			before = now;
		}
		timer = setTimeout(() => void look(), intervalMs);
	};
	void look();
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}

async function fingerprint(vaultRoot: string): Promise<string> {
	const lines = await Promise.all(
		(await markdownPaths(vaultRoot)).map(async (path) => {
			const found = await stat(join(vaultRoot, path)).catch(() => undefined);
			return `${path} ${found?.size} ${found?.mtimeMs}`;
		}),
	);
	return lines.sort().join("\n");
}
