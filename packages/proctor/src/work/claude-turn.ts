// 웹에서 적은 말을 Claude Code 세션에 보내고, 답·도구·허락 요청을 받는다 (12-28 결정, docs/plan.md 4장 21번).
// 켜져 있는 세션에는 그 세션의 입력함(inbox socket, code.claude.com/docs/en/cross-session-messaging)에 넣는다. 답은 그 세션이 한다.
// 꺼진 세션이면 `claude -p --resume`을 켜고 답이 끝나면 닫는다. 표준 입출력의 JSON 줄로 말한다 (Claude Agent SDK와 같은 방식).

import { randomUUID } from "node:crypto";
import { t } from "../language.ts";
import { AgentTurn, isSlashCommand, marked, oneLine, SKIP, type TurnTarget } from "./agent-turn.ts";
import { isRecord, parts, replyHere, saidText } from "./sessions.ts";

export class ClaudeTurn extends AgentTurn {
	/** 매번 묻게 한 도구 호출과 그 까닭 */
	private readonly alwaysAsk = new Map<string, string>();

	protected serverNotice(alias: string): string {
		if (this.target.isNew === true) return t`공유 서버 ${alias}에 접속해 새 Claude 세션을 켭니다.`;
		return this.target.state === "closed"
			? t`공유 서버 ${alias}에 접속해 이 세션을 다시 켭니다.`
			: t`공유 서버 ${alias}에 접속해, 켜져 있는 세션에 보냅니다. 그 뒤의 허락은 그 세션의 창에서 하고, Proctor의 서버 규칙은 걸리지 않습니다.`;
	}

	protected start(): void {
		// 켜져 있는 세션을 또 켜면 두 프로그램이 한 기록에 함께 써서 대화가 엉킨다
		if (this.target.state !== "closed") {
			this.deliver();
			return;
		}
		const flags =
			"-p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio";
		const session = this.target.isNew === true ? "--session-id" : "--resume";
		// 서버의 Claude 설정이 묻지 않게 되어 있어도 승인 규칙이 걸리게
		const mode = this.target.server === undefined ? [] : ["--permission-mode", "default"];
		this.open(["claude", ...flags.split(" "), session, this.target.id, ...mode], (line) => this.read(line));
		this.write({
			type: "control_request",
			request_id: randomUUID(),
			request: { subtype: "initialize", hooks: { PreToolUse: [{ matcher: "*", hookCallbackIds: ["gate"] }] } },
		});
		this.write({
			type: "user",
			message: { role: "user", content: marked(this.text) },
			parent_tool_use_id: null,
			session_id: "",
		});
	}

	/** 켜져 있는 세션의 입력함에 넣는다. */
	private deliver(): void {
		const problem = undeliverable(this.target, this.text);
		if (problem !== undefined) {
			this.finish("failed", problem);
			return;
		}
		this.open(
			["python3", "-I", "-", this.target.id],
			() => {},
			() => {
				this.view.delivered = true;
				void this.end("done");
			},
		);
		this.child?.stdin.end(deliverScript(`${marked(this.text)}\n\n${replyHere()}`));
	}

	protected interrupt(): void {
		this.write({ type: "control_request", request_id: randomUUID(), request: { subtype: "interrupt" } });
	}

	private read(line: string): void {
		let message: unknown;
		try {
			message = JSON.parse(line);
		} catch {
			return;
		}
		if (!isRecord(message)) return;
		if (message.type === "control_request") void this.control(message);
		if (message.type === "control_cancel_request") this.cancelAsk(String(message.request_id));
		if (message.type === "result") {
			const failed = message.is_error === true || message.subtype !== "success";
			const why = typeof message.result === "string" ? message.result : String(message.subtype);
			void this.end(failed ? "failed" : "done", why);
		}
		// 하위 에이전트의 말은 빼고, 세션이 직접 한 것만
		if (message.parent_tool_use_id != null || !isRecord(message.message)) return;
		for (const part of parts(message.message.content)) {
			const said = message.type === "assistant" ? saidText(message, part) : undefined;
			if (said !== undefined) this.addLine("say", said);
			if (message.type === "assistant" && part.type === "tool_use")
				this.addLine("tool", `${String(part.name)} · ${oneLine(part.input)}`);
			if (message.type === "user" && part.type === "tool_result" && part.is_error === true)
				this.addLine("error", oneLine(part.content));
		}
	}

	/** Claude가 묻는 것: 도구를 쓰기 전의 규칙 확인(gate)과 허락. */
	private async control(message: Record<string, unknown>): Promise<void> {
		const { request_id: requestId, request } = message;
		if (typeof requestId !== "string" || !isRecord(request)) return;
		let response: object;
		if (request.subtype === "hook_callback") response = this.gate(request.input);
		else if (request.subtype === "can_use_tool") response = await this.permit(requestId, request);
		else {
			const error = `unsupported: ${String(request.subtype)}`;
			return this.write({ type: "control_response", response: { subtype: "error", request_id: requestId, error } });
		}
		this.write({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
	}

	/** 도구를 쓰기 전에 Proctor의 규칙을 본다. */
	private gate(input: unknown): object {
		if (!isRecord(input) || !isRecord(input.tool_input)) return {};
		const judged = this.judge(
			String(input.tool_name),
			input.tool_input,
			typeof input.cwd === "string" ? input.cwd : this.target.cwd,
		);
		if (judged === undefined) return {};
		const decide = (permissionDecision: "deny" | "ask", permissionDecisionReason: string) => ({
			hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason },
		});
		if ("block" in judged) return decide("deny", this.blocked(judged.block, oneLine(input.tool_input)));
		this.alwaysAsk.set(String(input.tool_use_id), judged.ask);
		return decide("ask", "Proctor asks the Researcher every time for this");
	}

	private async permit(requestId: string, request: Record<string, unknown>): Promise<object> {
		const input = isRecord(request.input) ? request.input : {};
		const allow = { behavior: "allow", updatedInput: input };
		const deny = {
			behavior: "deny",
			message: "NOT EXECUTED. The Researcher did not approve it. Do not try to do it another way.",
		};
		if (request.tool_name === "AskUserQuestion") return this.question(requestId, input);
		if (request.tool_name === "ExitPlanMode") {
			const plan = typeof input.plan === "string" ? input.plan : detailOf(input);
			return (await this.ask(requestId, t`이 계획대로 할까요?\n\n${plan}`, ["승인하지 않음", "승인"])) === "승인"
				? allow
				: deny;
		}
		// Claude가 스스로 위험하다고 본 것도 "모두 허락"에 넣지 않는다
		const risky = request.decision_reason_type === "safetyCheck" ? t`Claude가 위험할 수 있다고 봅니다` : undefined;
		const reason = this.alwaysAsk.get(String(request.tool_use_id)) ?? risky;
		const detail = `${String(request.tool_name)}\n${detailOf(input)}`;
		return (await this.allows(requestId, "Claude", detail, reason)) ? allow : deny;
	}

	/** 고르기 질문을 하나씩 카드로. 하나라도 답하지 않으면 답하지 않은 것으로 돌려준다. */
	private async question(requestId: string, input: Record<string, unknown>): Promise<object> {
		const answers: Record<string, string> = {};
		for (const { question, options } of parts(input.questions)) {
			if (typeof question !== "string") continue;
			const choices = parts(options).filter(({ label }) => typeof label === "string");
			const details = choices.map(({ label, description }) => `- ${label}: ${description ?? ""}`).join("\n");
			const labels = choices.map(({ label }) => String(label));
			const choice = await this.ask(requestId, `${question}\n\n${details}`, [SKIP, ...labels]);
			if (choice === undefined || choice === SKIP)
				return {
					behavior: "deny",
					message: "The Researcher did not answer. Stop and wait for their next message.",
				};
			answers[question] = choice;
		}
		return { behavior: "allow", updatedInput: { ...input, answers } };
	}
}

/** 켜져 있는 이 세션에 보낼 수 없는 까닭. */
function undeliverable({ place, server }: TurnTarget, text: string): string | undefined {
	if (isSlashCommand(text))
		return t`켜져 있는 세션에는 /로 시작하는 명령을 보낼 수 없습니다. 그 세션의 창에서 적어 주세요`;
	// Windows의 입력함은 세션의 비밀 키가 있어야 열린다. 그 파일은 읽지 않는다
	return place === undefined && server === undefined && process.platform === "win32"
		? t`Windows에서 켜져 있는 세션에는 보낼 수 없습니다. 그 창에서 직접 적거나, 세션을 닫고 보내 주세요`
		: undefined;
}

/** 켜져 있는 세션을 찾아 입력함에 한 줄 넣는 Python. 표준 입력으로 보내므로 셸의 따옴표를 걱정하지 않는다. */
function deliverScript(text: string): string {
	const line = `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;
	const notFound = t`이 세션의 입력함을 찾지 못했습니다. 세션이 꺼졌거나 Claude Code가 2.1.224보다 옛 버전입니다`;
	return `
import base64, glob, json, os, socket, sys
# 이름이 숫자인 .json만 연다 (.key는 비밀)
for path in glob.glob(os.path.expanduser("~/.claude/sessions/[0-9]*.json")):
    try:
        with open(path) as file:
            entry = json.load(file)
        if entry.get("sessionId") != sys.argv[1]:
            continue
        inbox = socket.socket(socket.AF_UNIX)
        inbox.settimeout(5)
        inbox.connect(entry["messagingSocketPath"])
    except (OSError, ValueError, KeyError):
        continue
    inbox.sendall(base64.b64decode("${Buffer.from(line).toString("base64")}"))
    inbox.shutdown(socket.SHUT_WR)
    sys.exit(0)
sys.exit(${JSON.stringify(notFound)})
`;
}

/** 허락 카드에 보일 내용: 무엇을 하는지 그대로 (명령, 파일 글). 줄이지 않는다. */
function detailOf(input: Record<string, unknown>): string {
	return Object.entries(input)
		.map(([name, value]) => {
			const text = typeof value === "string" ? value : JSON.stringify(value);
			return name === "command" ? text : `${name}: ${text}`;
		})
		.join("\n");
}
