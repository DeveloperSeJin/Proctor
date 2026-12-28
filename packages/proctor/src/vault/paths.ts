// 볼트(Obsidian 마크다운 폴더) 위치와 폴더·파일 이름 규칙. 구조는 Research PM과 같다 (docs/record.md 2장).
import { join } from "node:path";

/** 연구 프로젝트 폴더들이 있는 곳: <볼트>/10_Projects/<프로젝트>/. */
export const PROJECTS_DIR = "10_Projects";

/** 프로젝트 안 실험 폴더: <프로젝트>/experiments/EXP-NN_<이름>/plan.md. */
export const EXPERIMENTS_DIR = "experiments";

/** 프로젝트 속성·목표 노트. 목표는 여기에만 적는다. */
export const PROJECT_FILE = "_project.md";

/** 새 프로젝트의 _project.md 틀 (연구원님이 고쳐 쓰는 파일, 없을 수 있다). */
export const PROJECT_TEMPLATE = "90_Templates/Project.md";

/** 프로젝트 할 일 (Obsidian Tasks 형식). */
export const TASKS_FILE = "tasks.md";

/** 프로젝트 일정. */
export const CALENDAR_FILE = "calendar.md";

/** 프로젝트 연구노트 폴더: log/<YYYY-MM-DD> <제목>.md. */
export const LOG_DIR = "log";

/** 에이전트들의 결과를 모은 한 장 (work/findings.ts). */
export const FINDINGS_FILE = "에이전트 결과.md";

/** 학회·저널 하나에 파일 하나 (venues.ts). */
export const VENUES_DIR = "40_Venues";

/** 볼트 맨 위 폴더 (Research PM 구조). */
export const VAULT_FOLDERS = [PROJECTS_DIR, "20_Reports", "30_Daily", VENUES_DIR, "90_Templates", "99_Archive"];

/** 프로젝트 안 폴더 (Research PM 구조). */
export const PROJECT_FOLDERS = [
	LOG_DIR,
	"attachments",
	EXPERIMENTS_DIR,
	"papers",
	"literature",
	"meetings",
	"notes",
	"drafts",
];

/** 볼트 폴더. 환경 변수 PROCTOR_VAULT에서 읽고, 없으면 undefined (기본 경로를 짐작하지 않는다). */
export function vaultRootFromEnv(env: NodeJS.ProcessEnv): string | undefined {
	const root = env.PROCTOR_VAULT?.trim();
	return root ? root : undefined;
}

/** 프로젝트 하나의 폴더 경로. */
export function projectDir(vaultRoot: string, project: string): string {
	return join(vaultRoot, PROJECTS_DIR, project);
}

/** 프로젝트 하나의 실험 폴더 경로. */
export function experimentsDir(vaultRoot: string, project: string): string {
	return join(projectDir(vaultRoot, project), EXPERIMENTS_DIR);
}
