// 작업 폴더 경로 맞추기: 세션 기록의 cwd와 _project.md의 code:를 같은 모양으로 견준다 (Windows는 D:\a\b와 D:/a/b가 같은 폴더).

/** 구분자는 /로, 드라이브 글자는 대문자로, 끝의 /는 뺀다. 드라이브 경로가 아니면 역슬래시를 그대로 둔다 (맥·리눅스에서는 이름에 쓸 수 있는 글자). */
export function normalizeFolder(path: string): string {
	const windows = /^[A-Za-z]:[\\/]/.test(path);
	const unified = windows ? `${path[0].toUpperCase()}${path.slice(1).replaceAll("\\", "/")}` : path;
	return unified.replace(/\/+$/, "");
}

/** _project.md에 적은 폴더를 이 컴퓨터의 경로로 (~는 홈 폴더). "gpu1:~/x" 같은 서버 폴더면 undefined. */
export function localFolder(folder: string, homeDir: string): string | undefined {
	if (folder === "~" || folder.startsWith("~/")) return normalizeFolder(homeDir) + normalizeFolder(folder.slice(1));
	return /^(?:\/|[A-Za-z]:[\\/])/.test(folder) ? normalizeFolder(folder) : undefined;
}

/** _project.md에 적은 폴더가 그 서버 것("<별칭>:~/x")이면 서버 안의 경로로. */
export function serverFolder(folder: string, alias: string, homeDir: string): string | undefined {
	return folder.startsWith(`${alias}:`) ? localFolder(folder.slice(alias.length + 1), homeDir) : undefined;
}

/** 이 컴퓨터의 경로를 _project.md에 적을 모양으로: 홈 폴더 아래는 ~로 (볼트는 여러 컴퓨터에서 쓰고, 사용자 이름을 남기지 않으려고). */
export function vaultFolder(path: string, homeDir: string): string {
	const folder = normalizeFolder(path);
	const home = normalizeFolder(homeDir);
	return isInside(folder, home) ? `~${folder.slice(home.length)}` : folder;
}

/**
 * 프로젝트에 묶을 만한 폴더들: cwd와 그 위. 첫째가 가장 그럴듯한 것이다. 다른 프로젝트의 폴더(linked)까지 들어가는 폴더와 홈은 뺀다.
 * 위로 가다 묶인 폴더를 만나면, 그 바로 아래가 묶인 폴더와 나란한 저장소일 때가 많아 넓은 것부터, 아니면 cwd부터.
 */
export function linkableFolders(cwd: string, homeDir: string, linked: string[]): string[] {
	const home = normalizeFolder(homeDir);
	const found: string[] = [];
	let folder = normalizeFolder(cwd);
	// 맨 위 폴더(/data, D:/data)는 너무 넓다
	while (!isInside(home, folder) && folder.split("/").length > 2) {
		if (linked.some((other) => isInside(other, folder))) return found.reverse();
		found.push(folder);
		folder = folder.slice(0, folder.lastIndexOf("/"));
	}
	return found;
}

/** cwd가 folder이거나 그 안인가. */
export function isInside(cwd: string, folder: string): boolean {
	const path = normalizeFolder(cwd);
	return path === folder || path.startsWith(`${folder}/`);
}
