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
}

const run = promisify(execFile);

// 한 커밋의 머리줄을 파일 목록과 나누는 표시 (커밋 제목에 나올 일이 없는 글자)
const MARK = "\u001e";

/** folder의 date(YYYY-MM-DD, 이 컴퓨터 시간대) 커밋을 시각 순으로. git 저장소가 아니면 빈 목록. */
export async function commitsOn(folder: string, date: string): Promise<CommitDigest[]> {
	let stdout: string;
	try {
		({ stdout } = await run(
			"git",
			[
				"-C",
				folder,
				"log",
				"--all",
				`--since=${date}T00:00:00`,
				`--until=${addDays(date, 1)}T00:00:00`,
				`--pretty=format:${MARK}%h %cI %s`,
				"--name-only",
				"--no-renames",
			],
			{ maxBuffer: 16 * 1024 * 1024 },
		));
	} catch {
		return [];
	}
	return parseLog(stdout).sort((a, b) => a.time.localeCompare(b.time));
}

/** git log 출력(MARK로 시작하는 머리줄 + 파일 줄)을 커밋으로. */
export function parseLog(stdout: string): CommitDigest[] {
	return stdout
		.split(MARK)
		.filter((block) => block.trim() !== "")
		.map((block) => {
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
