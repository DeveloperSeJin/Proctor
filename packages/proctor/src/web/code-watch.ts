// Proctor 코드가 바뀐 것을 알아챈다. 화면 코드(ui/)는 다시 묶고, 나머지는 서버를 다시 켜야 적용된다 (start.mjs가 다시 켠다).
import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join, sep } from "node:path";

/** 화면에 알리는 것. version이 달라지면 화면을 새로 연다. waiting = 새 코드가 있지만 대화 중이라 적용을 기다린다. */
export interface CodeEvent {
	type: "code";
	version: string;
	waiting: boolean;
}

const INTERVAL_MS = 2000;
const CHECK_MS = 60_000;

/** sourceDir을 지켜본다. 고치는 중에 끼어들지 않게, 한 번 볼 동안 더 바뀌지 않으면 알린다. 멈추는 함수를 돌려준다. */
export function watchCode(
	sourceDir: string,
	onChange: (where: "ui" | "server") => Promise<void>,
	intervalMs = INTERVAL_MS,
): () => void {
	let stopped = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let applied: Map<string, string> | undefined;
	let before = "";
	const look = async () => {
		const files = await versions(sourceDir).catch(() => undefined);
		if (stopped) return;
		if (files !== undefined) {
			const now = JSON.stringify([...files]);
			applied ??= files;
			const changed = [...new Set([...applied.keys(), ...files.keys()])].filter(
				(name) => applied?.get(name) !== files.get(name),
			);
			if (changed.length > 0 && now === before) {
				applied = files;
				const uiDir = `${join("web", "ui")}${sep}`;
				await onChange(changed.every((name) => name.startsWith(uiDir)) ? "ui" : "server");
			}
			before = now;
		}
		if (!stopped) timer = setTimeout(() => void look(), intervalMs);
	};
	void look();
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}

async function versions(sourceDir: string): Promise<Map<string, string>> {
	const names = (await readdir(sourceDir, { recursive: true })).filter((name) => /\.(?:ts|css)$/.test(name)).sort();
	return new Map(
		await Promise.all(
			names.map(async (name): Promise<[string, string]> => {
				const { mtimeMs, size } = await stat(join(sourceDir, name));
				return [name, `${mtimeMs}:${size}`];
			}),
		),
	);
}

/** 새 코드가 켜지기는 하는지 따로 켜 본다. 고장 났으면 까닭. 고치다 만 코드로 바꿔 켜서 꺼져 버리지 않게. */
export function checkCode(serverFile: string): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile(
			process.execPath,
			[...process.execArgv, serverFile, "--check"],
			{ timeout: CHECK_MS, windowsHide: true },
			(error, _stdout, stderr) => resolve(error === null ? undefined : stderr.trim() || error.message),
		);
	});
}
