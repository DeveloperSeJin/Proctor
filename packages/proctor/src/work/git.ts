// 작업 폴더의 그날 git 커밋: 해시·시각·제목·바뀐 파일. AI를 쓰지 않은 작업도 여기서 잡힌다.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { addDays } from "../vault/calendar.ts";
import { maskSecrets } from "./secrets.ts";

/** 커밋 하나. */
export interface CommitDigest {
	hash: string;
	time: string;
	subject: string;
	files: string[];
	/** 이 컴퓨터에 없고 GitHub에서 읽은 커밋이면 그 브랜치 (바뀐 파일은 모른다) */
	githubBranch?: string;
	/** 포크의 원본(upstream remote)에서 온 커밋. 연구원님이 한 일이 아니라 기록에 넣지 않는다 */
	fromUpstream?: boolean;
}

const run = promisify(execFile);

// 한 커밋의 머리줄을 파일 목록과 나누는 표시 (커밋 제목에 나올 일이 없는 글자)
const MARK = "\u001e";

/** folder의 date(YYYY-MM-DD, 이 컴퓨터 시간대) 커밋을 시각 순으로. git 저장소가 아니면 빈 목록. WSL 폴더면 그 배포판의 git을 쓴다. */
export async function commitsOn(folder: string, date: string, wslDistro?: string): Promise<CommitDigest[]> {
	// Windows git으로 WSL 폴더를 열면 소유자가 달라 거절된다
	const [command, ...prefix] = wslDistro === undefined ? ["git"] : ["wsl.exe", "-d", wslDistro, "--exec", "git"];
	const log = async (...options: string[]) => {
		const { stdout } = await run(
			command,
			[
				...prefix,
				"-C",
				folder,
				"log",
				...options,
				`--since=${date}T00:00:00`,
				`--until=${addDays(date, 1)}T00:00:00`,
				`--pretty=format:${MARK}%h %cI %s`,
				// 해시 길이를 고정해 다른 홈에 있는 같은 저장소의 커밋을 하나로 센다
				"--abbrev=9",
			],
			{ maxBuffer: 16 * 1024 * 1024, windowsHide: true },
		);
		return parseLog(stdout);
	};
	try {
		// 감시 에이전트의 스냅샷은 연구원님이 한 커밋이 아니다
		const commits = await log("--exclude=refs/heads/auto/*", "--all", "--name-only", "--no-renames");
		if (commits.length === 0) return [];
		const upstream = new Set((await log("--remotes=upstream")).map((commit) => commit.hash));
		return commits
			.map((commit) => (upstream.has(commit.hash) ? { ...commit, fromUpstream: true } : commit))
			.sort((a, b) => a.time.localeCompare(b.time));
	} catch {
		return [];
	}
}

/** git log 출력(MARK로 시작하는 머리줄 + 파일 줄)을 커밋으로. */
export function parseLog(stdout: string): CommitDigest[] {
	return stdout
		.split(MARK)
		.filter((block) => block.trim() !== "")
		.map((block): CommitDigest => {
			const [head, ...files] = block.split("\n");
			const [hash, time, ...subject] = head.split(" ");
			return {
				hash,
				time,
				subject: maskSecrets(subject.join(" ")),
				files: files.filter((file) => file.trim() !== ""),
			};
		});
}
