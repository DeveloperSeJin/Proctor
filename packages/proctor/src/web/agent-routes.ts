// 에이전트 칸의 API: 켜 둔 에이전트들, 그 세션에 말 보내기·허락 답하기·멈추기.
//   GET  /api/agents         에이전트들
//   GET  /api/agents/turns   웹에서 보낸 말들의 지금 모습
//   GET  /api/agents/places  고를 수 있는 곳들
//   GET  /api/agents/choices?place=&tool=  그곳의 세션들과 새 세션을 켤 폴더들
//   POST /api/agents/send    {id, text}, 새 세션이면 {place, tool, cwd, text}
//   POST /api/agents/answer  {id, choice}  id = 허락 카드
//   POST /api/agents/stop    {id}

import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { t } from "../language.ts";
import { fetchAgentSessions } from "../servers/agent-sessions.ts";
import type { TurnTarget } from "../work/agent-turn.ts";
import type { AgentTurns } from "../work/agent-turns.ts";
import {
	type AgentChoices,
	type AgentStatus,
	agentChoices,
	agentPlaces,
	findAgent,
	listAgents,
	newSessionAt,
} from "../work/agents.ts";
import { readJson, sendJson, stringField } from "./http.ts";
import type { WorkContext } from "./work-routes.ts";

function toolNamed(name: string | null | undefined): AgentStatus["tool"] {
	return name === "Codex" ? "Codex" : "Claude Code";
}

/** /api/agents와 그 아래 요청. context가 없으면(볼트 없음) 에이전트도 없다. */
export async function handleAgents(
	request: IncomingMessage,
	response: ServerResponse,
	path: string,
	context: WorkContext | undefined,
	turns: AgentTurns,
): Promise<void> {
	const list = async () =>
		context === undefined
			? { agents: [], unreachable: [], servers: [] }
			: await listAgents({ ...context, now: new Date() });
	const key = `${request.method} ${path.slice("/api/agents".length)}`;
	if (key === "GET ") return sendJson(response, 200, await list());
	if (key === "GET /turns") return sendJson(response, 200, turns.list());
	if (key === "GET /places")
		return sendJson(response, 200, context === undefined ? [] : agentPlaces(context.homes, context.servers));
	if (key === "GET /choices") {
		const query = new URL(request.url ?? "/", "http://local").searchParams;
		const only = { place: query.get("place") ?? "", tool: toolNamed(query.get("tool")) };
		const none: AgentChoices = { sessions: [], folders: [] };
		return sendJson(
			response,
			200,
			context === undefined ? none : await agentChoices({ ...context, now: new Date() }, only),
		);
	}
	if (request.method !== "POST") return sendJson(response, 404, { error: "not found" });
	const body = await readJson(request);
	const id = stringField(body, "id") ?? "";
	switch (key) {
		case "POST /send": {
			const text = stringField(body, "text")?.trim() ?? "";
			if (text === "") return sendJson(response, 400, { error: "empty message" });
			if (context === undefined) return sendJson(response, 404, { error: "no such agent" });
			const find = async (): Promise<TurnTarget | undefined> => {
				const now = new Date();
				// 폴더와 상태는 화면이 보낸 것이 아니라 지금 읽은 것을 쓴다
				if (id !== "") return findAgent(id, { ...context, now });
				const only = { place: stringField(body, "place") ?? "", tool: toolNamed(stringField(body, "tool")) };
				const folder = await newSessionAt({ ...context, now }, only, stringField(body, "cwd") ?? "");
				return folder === undefined ? undefined : { ...folder, id: randomUUID(), state: "closed", isNew: true };
			};
			const agent = await find();
			if (agent === undefined) return sendJson(response, 404, { error: id === "" ? "bad folder" : "no such agent" });
			const { server } = agent;
			const reread = async () => {
				if (server !== undefined) {
					const source = context.servers.find(({ alias }) => alias === server.alias);
					const failure =
						source === undefined ? t`${server.alias}: 설정에 없는 서버입니다` : await fetchAgentSessions(source);
					if (failure !== undefined) throw new Error(failure);
				}
				return agent.isNew === true ? agent : await find();
			};
			const sent = turns.send(agent, text, reread);
			return sendJson(response, sent ? 202 : 409, sent ? { ok: true } : { ok: false, error: "already running" });
		}
		case "POST /answer": {
			const answered = turns.answer(id, stringField(body, "choice") ?? "");
			return sendJson(response, answered ? 200 : 404, { ok: answered });
		}
		case "POST /stop": {
			const stopped = turns.stop(id);
			return sendJson(response, stopped ? 200 : 404, { ok: stopped });
		}
		default:
			return sendJson(response, 404, { error: "not found" });
	}
}
