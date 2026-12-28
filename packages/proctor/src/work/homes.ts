// 작업 기록을 읽을 홈 폴더들: 이 컴퓨터의 홈 + 환경 변수 PROCTOR_OTHER_HOMES의 다른 홈 (예: Windows에서 본 WSL 홈 \\wsl.localhost\<배포판>\home\<이름>).
// 서버에서 켠 에이전트의 세션은 이 컴퓨터에 복사해 둔 것(servers/agent-sessions.ts)을 홈 하나로 본다.
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { DATA_FOLDERS } from "../old-names.ts";
import type { Project } from "../vault/project.ts";
import { localFolder, serverFolder, vaultFolder } from "./folder.ts";

/** 세션 기록이 있는 홈 하나. */
export interface WorkHome {
	/** 이 프로그램이 파일을 읽을 때 쓰는 홈 경로 */
	root: string;
	/** 그 안에서 본 홈 경로. 세션 기록의 cwd와 견준다 (WSL이면 /home/<이름>) */
	homeDir: string;
	/** WSL 홈이면 배포판 이름. git도 그 안에서 돌린다 */
	wslDistro: string | undefined;
	/** 공유 서버의 홈을 복사해 둔 것이면 그 별칭 */
	server?: string;
	claudeProjectsDir: string;
	/** Proctor(옛 이름 GLaDOS)와 나눈 대화의 폴더들 */
	proctorSessionsDirs: string[];
}

/** 이 컴퓨터의 홈과 PROCTOR_OTHER_HOMES(PATH처럼 구분: Windows는 ;, 그 밖은 :). */
export function workHomesFromEnv(env: NodeJS.ProcessEnv): WorkHome[] {
	const own = { ...workHome(homedir()), proctorSessionsDirs: [join(getAgentDir(), "sessions")] };
	const others = (env.PROCTOR_OTHER_HOMES ?? "")
		.split(delimiter)
		.map((root) => root.trim())
		.filter((root) => root !== "");
	return [own, ...others.map(workHome)];
}

/** 홈 폴더 경로 하나를 WorkHome으로. */
export function workHome(root: string): WorkHome {
	const wsl = /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/]([^\\/]+)([\\/].*)$/i.exec(root);
	return {
		root,
		homeDir: wsl === null ? root : wsl[2].replaceAll("\\", "/").replace(/\/+$/, ""),
		wslDistro: wsl?.[1],
		claudeProjectsDir: join(root, ".claude", "projects"),
		proctorSessionsDirs: DATA_FOLDERS.map((name) => join(root, name, "agent", "sessions")),
	};
}

/** 읽은 파일 경로를 그 홈 안에서 본 경로로 (기록에 적을 때). */
export function pathInHome(file: string, home: WorkHome): string {
	const isElsewhere = home.wslDistro !== undefined || home.server !== undefined;
	return !isElsewhere || !file.startsWith(home.root)
		? file
		: home.homeDir + file.slice(home.root.length).replaceAll("\\", "/");
}

/** _project.md의 code: 중 그 홈이 있는 컴퓨터의 폴더만, ~는 홈 폴더로. */
export function foldersIn(project: Project, home: Pick<WorkHome, "homeDir" | "server">): string[] {
	const { homeDir, server } = home;
	return project.code
		.map((folder) => (server === undefined ? localFolder(folder, homeDir) : serverFolder(folder, server, homeDir)))
		.filter((folder) => folder !== undefined);
}

/** 세션의 작업 폴더를 연구원님께 보일 모양으로. 서버면 _project.md에 적는 꼴 ("gpu1:~/x"). */
export function shownFolder(cwd: string, home: Pick<WorkHome, "homeDir" | "server">): string {
	return home.server === undefined ? cwd : `${home.server}:${vaultFolder(cwd, home.homeDir)}`;
}

/** 홈 폴더가 지금 보이는가 (WSL이 꺼졌거나 경로가 틀리면 false). */
export async function isReachable(home: WorkHome): Promise<boolean> {
	try {
		return (await stat(home.root)).isDirectory();
	} catch {
		return false;
	}
}
