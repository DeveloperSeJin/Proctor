// 웹에서 적은 말을 Codex 세션에 보내고, 답·도구·허락 요청을 받는다 (docs/plan.md 4장 21번).
// `codex app-server`를 켜서 표준 입출력의 JSON 줄로 말한다 (Codex의 편집기 확장과 같은 방식, github.com/openai/codex의 codex-rs/app-server).
// 다른 곳(Codex 앱·터미널)에 열려 있는 세션이면 Codex가 이어받기를 거절한다. 그때는 그 세션의 대기 줄에 넣는다.

import { randomUUID } from "node:crypto";
import { t } from "../language.ts";
import { isPlainRead } from "../servers/rules.ts";
import { AgentTurn, isSlashCommand, marked, oneLine, SKIP } from "./agent-turn.ts";
import { isRecord, parts } from "./sessions.ts";

type Reply = { result: Record<string, unknown> } | { error: string };

export class CodexTurn extends AgentTurn {
	private readonly calls = new Map<number, (reply: Reply) => void>();
	/** 파일 바꾸기의 내용 (항목 id → 바꿀 것들). 허락 요청에는 id만 온다 */
	private readonly changes = new Map<string, Record<string, unknown>[]>();
	private turnId: string | undefined;

	protected serverNotice(alias: string): string {
		if (this.target.isNew === true) return t`공유 서버 ${alias}에 접속해 새 Codex 세션을 켭니다.`;
		return t`공유 서버 ${alias}에 접속해 이 Codex 세션을 다시 켭니다. 다른 창에 열려 있으면 그 세션에 넣고, 그때는 허락을 그 창에서 하고 Proctor의 서버 규칙은 걸리지 않습니다.`;
	}

	protected start(): void {
		if (isSlashCommand(this.text)) {
			this.finish("failed", t`Codex에는 /로 시작하는 명령을 보낼 수 없습니다. Codex 창에서 적어 주세요`);
			return;
		}
		this.open(["codex", "app-server"], (line) => this.read(line));
		void this.converse();
	}

	private async converse(): Promise<void> {
		await this.call("initialize", {
			clientInfo: { name: "proctor", title: "Proctor", version: "1" },
			capabilities: { experimentalApi: true },
		});
		this.write({ method: "initialized" });
		// 읽기가 아닌 명령은 모두 묻게 해야 Proctor의 규칙이 걸린다
		const asking = { approvalPolicy: "untrusted", approvalsReviewer: "user" };
		const resumed =
			this.target.isNew === true
				? await this.call("thread/start", { cwd: this.target.cwd, ...asking })
				: await this.call("thread/resume", { threadId: this.target.id, excludeTurns: true, ...asking });
		if (this.target.isNew === true && "result" in resumed && isRecord(resumed.result.thread)) {
			this.target = { ...this.target, id: String(resumed.result.thread.id) };
			this.view.agentId = this.target.id;
		}
		const threadId = this.target.id;
		if (this.stopping) return void this.end("done");
		const input = [{ type: "text", text: marked(this.text), text_elements: [] }];
		if ("error" in resumed) {
			if (!resumed.error.includes("active writer")) return void this.end("failed", resumed.error);
			const queued = await this.call("thread/queue/add", { threadId, input, clientUserMessageId: randomUUID() });
			if ("error" in queued) return void this.end("failed", queued.error);
			this.view.delivered = true;
			return void this.end("done");
		}
		const started = await this.call("turn/start", { threadId, input });
		if ("error" in started) return void this.end("failed", started.error);
		if (isRecord(started.result.turn)) this.turnId = String(started.result.turn.id);
		if (this.stopping) this.interrupt();
	}

	protected interrupt(): void {
		if (this.turnId !== undefined)
			void this.call("turn/interrupt", { threadId: this.target.id, turnId: this.turnId });
	}

	private call(method: string, params: object): Promise<Reply> {
		const id = this.calls.size + 1;
		return new Promise((resolve) => {
			this.calls.set(id, resolve);
			this.write({ id, method, params });
		});
	}

	private read(line: string): void {
		let message: unknown;
		try {
			message = JSON.parse(line);
		} catch {
			return;
		}
		if (!isRecord(message)) return;
		const { id, method, result, error } = message;
		const params = isRecord(message.params) ? message.params : {};
		if (typeof method === "string" && id !== undefined) void this.respond(id, method, params);
		else if (typeof method === "string") this.notice(method, params);
		else if (typeof id === "number")
			this.calls.get(id)?.(
				isRecord(error) ? { error: String(error.message) } : { result: isRecord(result) ? result : {} },
			);
	}

	/** Codex가 알려 주는 것. */
	private notice(method: string, params: Record<string, unknown>): void {
		if (method === "serverRequest/resolved") this.cancelAsk(String(params.requestId));
		// 하위 세션의 일은 빼고, 이 세션이 직접 한 것만
		if (params.threadId !== this.target.id) return;
		const { item, turn } = params;
		if (method === "item/started" && isRecord(item)) {
			if (item.type === "commandExecution")
				this.addLine("tool", t`명령 · ${oneLine(unwrapShell(String(item.command)))}`);
			if (item.type === "fileChange") {
				const changes = parts(item.changes);
				this.changes.set(String(item.id), changes);
				this.addLine("tool", t`파일 · ${changes.map(({ path }) => String(path)).join(", ")}`);
			}
		}
		if (method === "item/completed" && isRecord(item) && item.type === "agentMessage")
			this.addLine("say", String(item.text));
		if (method === "turn/completed" && isRecord(turn)) {
			// 이어받을 때 대기 줄에 있던 앞 말이 먼저 돌 수 있다
			if (this.turnId !== undefined && turn.id !== this.turnId) return;
			const why = isRecord(turn.error) ? String(turn.error.message) : String(turn.status);
			void this.end(turn.status === "completed" ? "done" : "failed", why);
		}
	}

	/** Codex가 묻는 것. */
	private async respond(id: unknown, method: string, params: Record<string, unknown>): Promise<void> {
		const requestId = String(id);
		const answer = (result: object) => this.write({ id, result });
		const decide = (accepted: boolean) => answer({ decision: accepted ? "accept" : "decline" });
		switch (method) {
			case "item/commandExecution/requestApproval":
				return decide(await this.permitCommand(requestId, params));
			case "item/fileChange/requestApproval":
				return decide(await this.permitChanges(requestId, String(params.itemId)));
			case "item/permissions/requestApproval": {
				const detail = t`더 넓은 권한\n${JSON.stringify(params.permissions, null, 2)}`;
				const reason = t`Codex가 권한을 더 달라고 합니다. ${params.reason ?? ""}`;
				const granted = await this.allows(requestId, "Codex", detail, reason);
				return answer({ permissions: granted ? params.permissions : {}, scope: "turn" });
			}
			case "item/tool/requestUserInput":
				return answer({ answers: await this.question(requestId, params) });
			case "mcpServer/elicitation/request":
				this.addLine("error", t`MCP 도구가 묻는 것은 웹에서 답할 수 없어 거절했습니다`);
				return answer({ action: "decline", content: null, _meta: null });
			default:
				this.write({ id, error: { code: -32601, message: `unsupported: ${method}` } });
		}
	}

	private permitCommand(requestId: string, params: Record<string, unknown>): Promise<boolean> | boolean {
		const cwd = typeof params.cwd === "string" ? params.cwd : this.target.cwd;
		const isCommand = params.kind === undefined || params.kind === "command";
		const command = typeof params.command === "string" ? unwrapShell(params.command) : undefined;
		if (command === undefined || !isCommand) {
			// 도는 터미널에 글 넣기, 인터넷 접속 등. 무엇을 하는지 규칙으로는 모른다
			const { kind, reason, networkApprovalContext: network } = params;
			return this.allows(
				requestId,
				"Codex",
				JSON.stringify({ kind, command, reason, network }, null, 2),
				t`무엇을 하는지 직접 확인해 주세요`,
			);
		}
		const judged = this.judge("Bash", { command }, cwd);
		if (judged !== undefined && "block" in judged) {
			this.blocked(judged.block, oneLine(command));
			return false;
		}
		// 묻게 해 둔 것 중, 작업 폴더 안을 읽기만 하는 명령은 그냥 둔다
		if (judged === undefined && isPlainRead(command) && !/(?:^|[\s'"=:/])(?:~|\.\.)/.test(command)) return true;
		const why = typeof params.reason === "string" ? t`\n\nCodex의 설명: ${params.reason}` : "";
		return this.allows(requestId, "Codex", t`폴더: ${cwd}\n${command}${why}`, judged?.ask);
	}

	private permitChanges(requestId: string, itemId: string): Promise<boolean> | boolean {
		const changes = this.changes.get(itemId) ?? [];
		let reason = changes.length === 0 ? t`어떤 파일을 바꾸는지 알 수 없습니다` : undefined;
		for (const { path, kind } of changes) {
			const moved = isRecord(kind) ? kind.move_path : undefined;
			for (const file of [path, moved].filter((name) => typeof name === "string")) {
				const judged = this.judge("Edit", { file_path: file }, this.target.cwd);
				if (judged !== undefined && "block" in judged) {
					this.blocked(judged.block, file);
					return false;
				}
				reason ??= judged?.ask;
			}
			if (isRecord(kind) && kind.type === "delete") reason = t`되돌릴 수 없는 일입니다. 파일을 지웁니다`;
		}
		const detail = changes
			.map(({ path, kind, diff }) => `${isRecord(kind) ? kind.type : ""} ${path}\n${diff}`)
			.join("\n\n");
		return this.allows(requestId, "Codex", t`파일 바꾸기\n${detail}`, reason);
	}

	/** 고르기 질문을 하나씩 카드로. 답하지 않은 것은 뺀다. */
	private async question(
		requestId: string,
		params: Record<string, unknown>,
	): Promise<Record<string, { answers: string[] }>> {
		const answers: Record<string, { answers: string[] }> = {};
		for (const { id, question, options } of parts(params.questions)) {
			const choices = parts(options).filter(({ label }) => typeof label === "string");
			if (choices.length === 0) {
				this.addLine("error", t`글로 답할 질문은 웹에서 답할 수 없습니다: ${String(question)}`);
				continue;
			}
			const details = choices.map(({ label, description }) => `- ${label}: ${description ?? ""}`).join("\n");
			const labels = choices.map(({ label }) => String(label));
			const choice = await this.ask(requestId, `${String(question)}\n\n${details}`, [SKIP, ...labels]);
			if (choice !== undefined && choice !== SKIP) answers[String(id)] = { answers: [choice] };
		}
		return answers;
	}
}

/** Codex는 명령을 셸로 감싸 적는다 (/bin/bash -lc 'rm a'). 규칙은 안의 명령을 봐야 한다. */
export function unwrapShell(command: string): string {
	const inner = /^(?:"[^"]+"|'[^']+'|\S+)\s+(?:-NoProfile\s+)?-(?:l?c|Command)\s+([\s\S]+)$/i
		.exec(command)?.[1]
		.trim();
	if (inner === undefined) return command;
	if (/^'[\s\S]*'$/.test(inner)) return inner.slice(1, -1).replaceAll("'\\''", "'").replaceAll("''", "'");
	if (/^"[\s\S]*"$/.test(inner)) return inner.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
	return inner;
}
