// 모델 도구 collect_work: 연구원님이 "오늘 한 것 정리해"라고 하면 그날 작업을 볼트에 기록한다 (docs/plan.md 4장 13번 "부를 때").
// 기록 글은 코드가 만들고, 모델은 결과만 전한다.
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { defaultGitHubDir, fetchGitHub } from "../github/activity.ts";
import { githubFromEnv } from "../github/client.ts";
import { agentServersFromEnv } from "../servers/agent-runs.ts";
import { fetchFromServers } from "../servers/agent-sessions.ts";
import { vaultRootFromEnv } from "../vault/paths.ts";
import { localDate } from "../vault/today.ts";
import { defaultLedgerPath } from "../vault/tracked-write.ts";
import { describeAgents, listAgents } from "./agents.ts";
import { type CollectResult, collectWork, type ProjectCollect } from "./collect.ts";
import { workHomesFromEnv } from "./homes.ts";

/** collect_work 도구를 등록한다. 볼트는 PROCTOR_VAULT, 다른 홈은 PROCTOR_OTHER_HOMES. */
export function registerWorkTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "collect_work",
		label: "Collect work",
		description:
			"Record one day's work (AI coding sessions, experiment runs, git commits and GitHub pull requests) into the research vault, one work log per project. Use it only when the Researcher asks to record, collect or organize a day's work.",
		parameters: Type.Object({
			date: Type.Optional(Type.String({ description: "YYYY-MM-DD. Omit for today." })),
		}),
		async execute(_id, params) {
			const vaultRoot = vaultRootFromEnv(process.env);
			if (vaultRoot === undefined) throw new Error("The vault location is unknown: PROCTOR_VAULT is not set.");
			const date = params.date ?? localDate(new Date());
			if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Bad date: ${date}. Use YYYY-MM-DD.`);
			const homes = workHomesFromEnv(process.env);
			const servers = agentServersFromEnv(process.env);
			const githubDir = defaultGitHubDir();
			const problems = [
				...(await fetchFromServers(servers)),
				...(await fetchGitHub({ client: githubFromEnv(process.env), dir: githubDir, vaultRoot, now: new Date() })),
			];
			const ledgerPath = defaultLedgerPath();
			const result = await collectWork({ vaultRoot, date, ledgerPath, homes, servers, githubDir });
			result.unreachable.push(...problems);
			return { content: [{ type: "text", text: describeCollect(result, vaultRoot) }], details: {} };
		},
	});
}

/** list_agents 도구를 등록한다. 읽기만 한다. */
export function registerAgentsTool(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "list_agents",
		label: "List agents",
		description:
			"List the AI agents (Claude Code and Codex sessions, here and on servers) the Researcher has open now or closed in the last day: project, state, what they were asked, and their last answer. Use it for questions about what the agents are doing or found, or to compare their results. It only reads; you cannot message them.",
		parameters: Type.Object({
			project: Type.Optional(Type.String({ description: "Project folder name. Omit for all projects." })),
		}),
		async execute(_id, params) {
			const vaultRoot = vaultRootFromEnv(process.env);
			if (vaultRoot === undefined) throw new Error("The vault location is unknown: PROCTOR_VAULT is not set.");
			const list = await listAgents({
				vaultRoot,
				homes: workHomesFromEnv(process.env),
				servers: agentServersFromEnv(process.env),
				now: new Date(),
			});
			const agents = list.agents.filter((agent) => params.project === undefined || agent.project === params.project);
			return { content: [{ type: "text", text: describeAgents({ ...list, agents }) }], details: {} };
		},
	});
}

const OUTCOME: Record<ProjectCollect["outcome"], string> = {
	written: "work log written",
	updated: "work log updated",
	same: "work log already up to date",
	kept: "left as is: the Researcher edited this log",
	preserved: "left as is: the original sessions were deleted",
	nothing: "no work that day",
};

/** 모으기 결과를 모델이 읽을 글로. 모델이 바로 열 수 있게 기록 파일은 전체 경로로. */
export function describeCollect(result: CollectResult, vaultRoot: string): string {
	return [
		`Work on ${result.date}:`,
		...result.projects.map((project) =>
			[
				`- ${project.title}: ${OUTCOME[project.outcome]}`,
				`${project.sessions} sessions, ${project.runs} experiment runs, ${project.commits} commits, ${project.pulls} pull request events`,
				...(project.file === undefined ? [] : [join(vaultRoot, project.file)]),
			].join(" | "),
		),
		...result.unmatched.map(
			(folder) =>
				`- Not recorded: ${folder.cwd} (${folder.sessions} sessions) belongs to no project. The Researcher can link it on the Today screen.`,
		),
		...result.unreachable.map((root) => `- Not read, its work may be missing: ${root}`),
	].join("\n");
}
