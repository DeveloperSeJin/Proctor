// `--mode json` 출력(JSONL)에서 채점에 필요한 것만 뽑는다: 도구 호출, 마지막 답, 끝까지 갔는지.
// 줄마다 바깥에서 온 JSON이라 모양을 믿지 않고 하나씩 확인한다.

/** 도구 호출 하나와 그 결과 글. */
export interface ToolCallRecord {
	name: string;
	args: unknown;
	resultText: string;
	isError: boolean;
}

/** 한 실행의 요약. */
export interface RunTrace {
	toolCalls: ToolCallRecord[];
	/** 마지막 assistant 메시지의 글 부분 */
	finalAnswer: string;
	/** agent_end까지 나왔는지 */
	finished: boolean;
	/** 모델·연결 오류 글 (있으면) */
	errors: string[];
}

/** JSONL 글 전체를 읽어 RunTrace로. 깨진 줄은 건너뛴다(시간 초과로 끊긴 마지막 줄 등). */
export function parseTrace(jsonl: string): RunTrace {
	const trace: RunTrace = { toolCalls: [], finalAnswer: "", finished: false, errors: [] };
	const byId = new Map<string, ToolCallRecord>();
	for (const line of jsonl.split("\n")) {
		const event = parseLine(line);
		if (event === undefined) continue;
		applyEvent(event, trace, byId);
	}
	return trace;
}

function parseLine(line: string): Record<string, unknown> | undefined {
	if (line.trim() === "") return undefined;
	try {
		const value: unknown = JSON.parse(line);
		return isRecord(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

function applyEvent(event: Record<string, unknown>, trace: RunTrace, byId: Map<string, ToolCallRecord>): void {
	switch (event.type) {
		case "tool_execution_start": {
			const record: ToolCallRecord = {
				name: String(event.toolName),
				args: event.args,
				resultText: "",
				isError: false,
			};
			byId.set(String(event.toolCallId), record);
			trace.toolCalls.push(record);
			return;
		}
		case "tool_execution_end": {
			const record = byId.get(String(event.toolCallId));
			if (record === undefined) return;
			record.resultText = contentText(isRecord(event.result) ? event.result.content : undefined);
			record.isError = event.isError === true;
			return;
		}
		case "message_end": {
			const message = isRecord(event.message) ? event.message : undefined;
			if (message?.role !== "assistant") return;
			trace.finalAnswer = contentText(message.content);
			if (typeof message.errorMessage === "string") trace.errors.push(message.errorMessage);
			return;
		}
		case "agent_end":
			trace.finished = true;
			return;
	}
}

/** content 배열에서 text 부분만 이어 붙인다 (생각·도구 호출 부분은 뺀다). */
function contentText(content: unknown): string {
	if (!Array.isArray(content)) return "";
	return content
		.filter((part): part is { type: "text"; text: string } => isRecord(part) && part.type === "text")
		.map((part) => part.text)
		.join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
