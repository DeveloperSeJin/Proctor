// 에이전트 칸의 API: 켜 둔 에이전트들, 그 세션에 말 보내기·허락 답하기·멈추기.
//   GET  /api/agents         에이전트들
//   GET  /api/agents/turns   웹에서 보낸 말들의 지금 모습
//   POST /api/agents/send    {id, text}
//   POST /api/agents/answer  {id, choice}  id = 허락 카드
//   POST /api/agents/stop    {id}
import type { IncomingMessage, ServerResponse } from "node:http";
import { fetchAgentSessions } from "../servers/agent-sessions.ts";
import { listAgents } from "../work/agents.ts";
import type { ClaudeTurns } from "../work/claude-turns.ts";
import { readJson, sendJson, stringField } from "./http.ts";
import type { WorkContext } from "./work-routes.ts";

/** /api/agents와 그 아래 요청. context가 없으면(볼트 없음) 에이전트도 없다. */
export async function handleAgents(
	request: IncomingMessage,
	response: ServerResponse,
	path: string,
	context: WorkContext | undefined,
	turns: ClaudeTurns,
): Promise<void> {
	const list = async () =>
		context === undefined
			? { agents: [], unreachable: [], servers: [] }
			: await listAgents({ ...context, now: new Date() });
	const key = `${request.method} ${path.slice("/api/agents".length)}`;
	if (key === "GET ") return sendJson(response, 200, await list());
	if (key === "GET /turns") return sendJson(response, 200, turns.list());
	if (request.method !== "POST") return sendJson(response, 404, { error: "not found" });
	const body = await readJson(request);
	const id = stringField(body, "id") ?? "";
	switch (key) {
		case "POST /send": {
			const text = stringField(body, "text")?.trim() ?? "";
			if (text === "") return sendJson(response, 400, { error: "empty message" });
			// 폴더와 상태는 화면이 보낸 것이 아니라 지금 읽은 것을 쓴다
			const agent = (await list()).agents.find((candidate) => candidate.id === id);
			if (agent === undefined) return sendJson(response, 404, { error: "no such agent" });
			const { server } = agent;
			const reread = async () => {
				if (server !== undefined) {
					const source = context?.servers.find(({ alias }) => alias === server.alias);
					const failure =
						source === undefined ? `${server.alias}: 설정에 없는 서버입니다` : await fetchAgentSessions(source);
					if (failure !== undefined) throw new Error(failure);
				}
				return (await list()).agents.find((candidate) => candidate.id === id);
			};
			const problem = turns.send(agent, text, reread);
			return sendJson(response, problem === undefined ? 202 : 409, { ok: problem === undefined, error: problem });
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
