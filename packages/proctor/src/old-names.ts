// 2026-12-28까지 이름은 GLaDOS였다. 그때의 설정 폴더, 환경 변수, 볼트와 세션에 남은 표시를 계속 읽는다.
// 새로 쓰는 것은 모두 Proctor 이름이다. 파일은 저절로 옮기지 않는다.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** 이 프로그램의 폴더 이름. 앞의 것이 지금 이름. */
export const DATA_FOLDERS = [".proctor", ".glados"];
/** 감시 에이전트의 폴더와 파일 이름. 앞의 것이 지금 이름. */
export const WATCHERS = [
	{ folder: ".proctor-agent", file: "proctor_agent.py" },
	{ folder: ".glados-agent", file: "glados_agent.py" },
];

/** 설정과 기록을 두는 폴더: ~/.proctor. 옛 ~/.glados가 있으면 그것을 이어 쓴다 (~/.proctor로 이름을 바꾸면 그쪽을 쓴다). */
export function dataFolder(home = homedir()): string {
	const [now, old] = DATA_FOLDERS.map((name) => join(home, name));
	return existsSync(old) ? old : now;
}

/** GLADOS_X만 있고 PROCTOR_X가 없으면 PROCTOR_X로 넣는다. */
export function continueOldVariables(env: NodeJS.ProcessEnv): void {
	for (const [name, value] of Object.entries(env)) {
		if (name.startsWith("GLADOS_")) env[name.replace("GLADOS_", "PROCTOR_")] ??= value;
	}
}

/** 켤 때 한 번: 옛 환경 변수를 이어받고, Pi도 같은 폴더를 쓰게 한다. */
export function continueOldSetup(env: NodeJS.ProcessEnv, home = homedir()): void {
	continueOldVariables(env);
	env.PROCTOR_CODING_AGENT_DIR ??= join(dataFolder(home), "agent");
}
