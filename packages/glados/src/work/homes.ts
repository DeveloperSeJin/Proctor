// 작업 기록을 읽을 홈 폴더들: 이 컴퓨터의 홈 + 환경 변수 GLADOS_OTHER_HOMES의 다른 홈 (예: Windows에서 본 WSL 홈 \\wsl.localhost\<배포판>\home\<이름>).
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

/** 세션 기록이 있는 홈 하나. */
export interface WorkHome {
	/** 이 프로그램이 파일을 읽을 때 쓰는 홈 경로 */
	root: string;
	/** 그 안에서 본 홈 경로. 세션 기록의 cwd와 견준다 (WSL이면 /home/<이름>) */
	homeDir: string;
	/** WSL 홈이면 배포판 이름. git도 그 안에서 돌린다 */
	wslDistro: string | undefined;
	claudeProjectsDir: string;
	gladosSessionsDir: string;
}

/** 이 컴퓨터의 홈과 GLADOS_OTHER_HOMES(PATH처럼 구분: Windows는 ;, 그 밖은 :). */
export function workHomesFromEnv(env: NodeJS.ProcessEnv): WorkHome[] {
	const own = { ...workHome(homedir()), gladosSessionsDir: join(getAgentDir(), "sessions") };
	const others = (env.GLADOS_OTHER_HOMES ?? "")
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
		gladosSessionsDir: join(root, ".glados", "agent", "sessions"),
	};
}

/** 읽은 파일 경로를 그 홈 안에서 본 경로로 (기록에 적을 때). */
export function pathInHome(file: string, home: WorkHome): string {
	return home.wslDistro === undefined || !file.startsWith(home.root)
		? file
		: home.homeDir + file.slice(home.root.length).replaceAll("\\", "/");
}

/** 홈 폴더가 지금 보이는가 (WSL이 꺼졌거나 경로가 틀리면 false). */
export async function isReachable(home: WorkHome): Promise<boolean> {
	try {
		return (await stat(home.root)).isDirectory();
	} catch {
		return false;
	}
}
