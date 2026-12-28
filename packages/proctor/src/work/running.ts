// 지금 돌고 있는 실험 (오늘 화면): 감시 에이전트 기록에서 끝나지 않은 실행. 이 컴퓨터·다른 홈과, 가져와 둔 서버 기록을 함께 본다.
import { type AgentServer, readServerRuns } from "../servers/agent-runs.ts";
import { exceededLimits } from "../servers/limits.ts";
import { listProjects } from "../vault/project.ts";
import { ranIn } from "./collect.ts";
import { isInside, linkableFolders, vaultFolder } from "./folder.ts";
import { foldersIn, shownFolder, type WorkHome } from "./homes.ts";
import { type RunDigest, readRuns } from "./runs.ts";
import { maskSecrets } from "./secrets.ts";

/** 돌고 있는 실험 하나. */
export interface RunningRun {
	run: string;
	command: string;
	/** ISO 시각 */
	start: string;
	server: string | undefined;
	/** 작업 폴더로 묶인 프로젝트의 이름 */
	project: string | undefined;
	/** 돌고 있는 폴더, 볼트에 적는 꼴로 ("~/x", "gpu1:~/x") */
	folder: string;
	/** 프로젝트가 없으면, _project.md의 code:에 적어 묶을 만한 폴더들 (첫째가 가장 그럴듯한 것) */
	folders: string[];
}

type RunHome = Pick<WorkHome, "homeDir" | "server">;

// 감시가 죽은 채 남은 기록이 끝없이 "도는 중"으로 보이지 않게, 이보다 오래된 것은 뺀다
const MAX_DAYS = 14;

/** 끝 기록이 없는 실행을 최근에 시작한 순서로, 그리고 공유 서버에서 넘은 한도. */
export async function runningRuns(options: {
	vaultRoot: string;
	homes: WorkHome[];
	servers: AgentServer[];
	now: Date;
}): Promise<{ runs: RunningRun[]; limits: string[] }> {
	const projects = await listProjects(options.vaultRoot);
	const oldest = options.now.getTime() - MAX_DAYS * 24 * 60 * 60 * 1000;
	const isRecent = (run: RunDigest) => Date.parse(run.start) >= oldest;
	const isRunning = (run: RunDigest) => run.end === undefined && isRecent(run);
	const inVault = (folder: string, home: RunHome) =>
		home.server === undefined ? vaultFolder(folder, home.homeDir) : shownFolder(folder, home);
	const foldersToLink = (cwd: string, home: RunHome) => {
		const linked = projects.flatMap((project) => foldersIn(project, home));
		return linkableFolders(cwd, home.homeDir, linked).map((folder) => inVault(folder, home));
	};
	const local = options.homes.map(async (home) =>
		(await readRuns(home)).filter(isRunning).map((run) => ({
			run,
			project: projects.find((project) => foldersIn(project, home).some((folder) => isInside(run.cwd, folder))),
			home,
		})),
	);
	const onServers = await Promise.all(
		options.servers.map(async (server) => ({ server, runs: (await readServerRuns(server)).filter(isRecent) })),
	);
	const limits = onServers.flatMap(({ server, runs }) => exceededLimits(server.alias, runs, options.now));
	const remote = onServers.map(({ runs }) =>
		runs.filter(isRunning).map((run) => ({
			run,
			project: projects.find((project) => project.code.some((folder) => ranIn(run, folder))),
			home: { homeDir: run.home ?? "~", server: run.server },
		})),
	);
	const runs = [...(await Promise.all(local)), ...remote]
		.flat()
		.map(({ run, project, home }) => ({
			run: `${run.server ?? ""}/${run.run}`,
			command: maskSecrets(run.command),
			start: run.start,
			server: run.server,
			project: project?.name,
			folder: inVault(run.cwd, home),
			folders: project === undefined ? foldersToLink(run.cwd, home) : [],
		}))
		.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
	return { runs, limits: limits.map(maskSecrets) };
}
