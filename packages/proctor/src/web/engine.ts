// 웹 서버 안의 Pi 엔진 세션 하나: 입력창의 말을 보내고, 답·도구 호출·허락 요청을 화면용 사건으로 바꿔 흘려보낸다.
import { randomUUID } from "node:crypto";
import {
	type AgentSession,
	type AgentSessionEvent,
	type CreateAgentSessionOptions,
	createAgentSession,
	DefaultResourceLoader,
	type ExtensionUIContext,
	getAgentDir,
	ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { SHOWN_MESSAGE, screenLine } from "../vault/show-tool.ts";

/** 화면으로 보내는 사건. 모두 JSON으로 SSE에 실린다. */
export type EngineEvent =
	| { type: "busy" }
	| { type: "idle" }
	| { type: "user"; text: string }
	| { type: "text"; delta: string }
	| { type: "tool"; name: string; summary: string }
	| { type: "tool_end"; name: string; isError: boolean; summary: string }
	| { type: "ask"; id: string; title: string; options: string[] }
	/** Proctor가 띄운 노트 (show_note). 물어본 화면만 넘어간다 */
	| { type: "show"; path: string; heading?: string }
	| { type: "notify"; level: "info" | "warning" | "error"; message: string }
	| { type: "error"; message: string };

/** 엔진 시작 설정. */
export interface EngineOptions {
	/** 엔진의 작업 폴더 (볼트) */
	cwd: string;
	/** 불러올 Proctor 확장 폴더 */
	extensionPath: string;
	/** "provider/model". 없으면 Proctor 설정의 기본 모델 */
	model: string | undefined;
	thinking: CreateAgentSessionOptions["thinkingLevel"];
}

/** 화면이 쓰는 엔진. */
export interface Engine {
	/** 입력창의 말을 보낸다. screen은 연구원님이 보고 있는 화면 (design.md 8-1: 보는 화면이 대화 맥락). 답하는 중이면 끝난 뒤 이어서 */
	send(text: string, screen: string | undefined): void;
	/** 허락 카드의 답. 기다리던 요청이 없으면 false */
	answer(id: string, choice: string | undefined): boolean;
	subscribe(listener: (event: EngineEvent) => void): () => void;
	/** 대화와 따로 한 번 묻는다 (도구 없음). 고른 모델을 그대로 쓴다 */
	ask(prompt: string): Promise<string>;
	/** 모델이 이 컴퓨터에서 도는가 (아니면 묻는 글이 밖으로 나간다) */
	isLocal(): boolean;
	/** 지금 기다리는 허락 요청 (새로 붙은 화면에 다시 보여 주려고) */
	pendingAsks(): EngineEvent[];
	dispose(): void;
}

/** Pi 세션을 만들고 Proctor 확장을 붙인다. */
export async function startEngine(options: EngineOptions): Promise<Engine> {
	const modelRuntime = await ModelRuntime.create();
	const model = options.model === undefined ? undefined : findModel(modelRuntime, options.model);
	const resourceLoader = new DefaultResourceLoader({
		cwd: options.cwd,
		agentDir: getAgentDir(),
		additionalExtensionPaths: [options.extensionPath],
	});
	await resourceLoader.reload();
	const { session } = await createAgentSession({
		cwd: options.cwd,
		modelRuntime,
		model,
		thinkingLevel: options.thinking,
		resourceLoader,
	});
	return new WebEngine(session);
}

/** 지금 쓸 수 있는 모델들 ("provider/model"). */
export async function availableModels(): Promise<string[]> {
	const models = await (await ModelRuntime.create()).getAvailable();
	return models.map((model) => `${model.provider}/${model.id}`);
}

function findModel(modelRuntime: ModelRuntime, name: string): CreateAgentSessionOptions["model"] {
	const slash = name.indexOf("/");
	const model = slash < 0 ? undefined : modelRuntime.getModel(name.slice(0, slash), name.slice(slash + 1));
	if (model === undefined) throw new Error(`Model not found: ${name} (use provider/model, e.g. ollama/qwen3.5:4b)`);
	return model;
}

// 따로 묻는 답은 짧다 (번호 고르기 등). 생각하는 모델이 생각할 자리까지
const ASK_TOKENS = 2000;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

interface PendingAsk {
	event: Extract<EngineEvent, { type: "ask" }>;
	resolve: (choice: string | undefined) => void;
}

/** Pi 세션 하나를 화면 사건으로 감싼다. */
class WebEngine implements Engine {
	private readonly session: AgentSession;
	private readonly listeners = new Set<(event: EngineEvent) => void>();
	private readonly asks = new Map<string, PendingAsk>();
	private readonly unsubscribe: () => void;

	constructor(session: AgentSession) {
		this.session = session;
		this.unsubscribe = session.subscribe((event) => {
			const converted = toEngineEvent(event);
			if (converted !== undefined) this.emit(converted);
			const shown = shownNote(event);
			if (shown !== undefined) this.emit(shown);
		});
		void session.bindExtensions({ uiContext: this.uiContext(), mode: "rpc" });
	}

	send(text: string, screen: string | undefined): void {
		this.emit({ type: "user", text });
		// 화면에는 연구원님 말 그대로, 모델에게는 보고 있는 화면을 한 줄 앞에 붙인다.
		const prompt = screen === undefined ? text : `${screenLine(screen)}${text}`;
		this.session.prompt(prompt, { streamingBehavior: "followUp" }).catch((error: unknown) => {
			this.emit({ type: "error", message: error instanceof Error ? error.message : String(error) });
		});
	}

	answer(id: string, choice: string | undefined): boolean {
		const ask = this.asks.get(id);
		if (ask === undefined) return false;
		this.asks.delete(id);
		ask.resolve(choice);
		return true;
	}

	subscribe(listener: (event: EngineEvent) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async ask(prompt: string): Promise<string> {
		const { model, modelRuntime } = this.session;
		if (model === undefined) throw new Error("No model is selected.");
		const reply = await modelRuntime.completeSimple(
			model,
			{ messages: [{ role: "user", content: prompt, timestamp: Date.now() }] },
			{ maxTokens: ASK_TOKENS, temperature: 0 },
		);
		if (reply.errorMessage !== undefined) throw new Error(reply.errorMessage);
		return reply.content.map((part) => (part.type === "text" ? part.text : "")).join("");
	}

	isLocal(): boolean {
		const baseUrl = this.session.model?.baseUrl;
		return baseUrl !== undefined && URL.canParse(baseUrl) && LOCAL_HOSTS.has(new URL(baseUrl).hostname);
	}

	pendingAsks(): EngineEvent[] {
		return [...this.asks.values()].map((ask) => ask.event);
	}

	dispose(): void {
		for (const ask of this.asks.values()) ask.resolve(undefined);
		this.asks.clear();
		this.unsubscribe();
		this.session.dispose();
	}

	private emit(event: EngineEvent): void {
		for (const listener of this.listeners) listener(event);
	}

	/** 화면이 하나도 붙어 있지 않으면 묻지 않고 undefined (= 확장 쪽에서 실행하지 않음). */
	private askResearcher(title: string, options: string[]): Promise<string | undefined> {
		if (this.listeners.size === 0) return Promise.resolve(undefined);
		const id = randomUUID();
		return new Promise((resolve) => {
			const event = { type: "ask" as const, id, title, options };
			this.asks.set(id, { event, resolve });
			this.emit(event);
		});
	}

	/** 확장이 쓰는 화면 기능. 묻기와 알림만 웹으로 보내고 터미널 전용 기능은 하지 않는다 (RPC 모드와 같은 방식). */
	private uiContext(): ExtensionUIContext {
		return {
			select: (title, options) => this.askResearcher(title, options),
			confirm: async (title, message) =>
				(await this.askResearcher(`${title}\n\n${message}`, ["아니요", "예"])) === "예",
			input: async () => undefined,
			notify: (message, level) => this.emit({ type: "notify", level: level ?? "info", message }),
			onTerminalInput: () => () => {},
			setStatus: () => {},
			setWorkingMessage: () => {},
			setWorkingVisible: () => {},
			setWorkingIndicator: () => {},
			setHiddenThinkingLabel: () => {},
			setWidget: () => {},
			setFooter: () => {},
			setHeader: () => {},
			setTitle: () => {},
			custom: async () => undefined as never,
			pasteToEditor: () => {},
			setEditorText: () => {},
			getEditorText: () => "",
			editor: async () => undefined,
			addAutocompleteProvider: () => {},
			setEditorComponent: () => {},
			getEditorComponent: () => undefined,
			theme: NO_THEME,
			getAllThemes: () => [],
			getTheme: () => undefined,
			setTheme: () => ({ success: false, error: "The web UI has no terminal theme" }),
			getToolsExpanded: () => false,
			setToolsExpanded: () => {},
		};
	}
}

// 웹에는 터미널 테마가 없다. Pi가 연결부를 복사할 때 값은 있어야 해서, 속성을 읽을 때만 알린다
const NO_THEME = new Proxy({} as ExtensionUIContext["theme"], {
	get(): never {
		throw new Error("The web UI has no terminal theme");
	},
});

/** 노트를 띄웠으면(말을 받자마자, 또는 show_note로) 그 노트. */
function shownNote(event: AgentSessionEvent): EngineEvent | undefined {
	const details =
		event.type === "message_end" && event.message.role === "custom" && event.message.customType === SHOWN_MESSAGE
			? event.message.details
			: event.type === "tool_execution_end" && event.toolName === "show_note" && !event.isError
				? event.result.details
				: undefined;
	const { path, heading } = (details ?? {}) as { path?: string; heading?: string };
	return path === undefined ? undefined : { type: "show", path, heading };
}

// 도구 인자를 화면 한 줄로 보일 때의 상한
const SUMMARY_LIMIT = 160;

/** Pi 사건 중 화면에 필요한 것만 바꾼다. 나머지는 undefined. */
function toEngineEvent(event: AgentSessionEvent): EngineEvent | undefined {
	switch (event.type) {
		case "agent_start":
			return { type: "busy" };
		case "agent_settled":
			return { type: "idle" };
		case "message_update":
			return event.assistantMessageEvent.type === "text_delta"
				? { type: "text", delta: event.assistantMessageEvent.delta }
				: undefined;
		case "message_end":
			return event.message.role === "assistant" && event.message.errorMessage !== undefined
				? { type: "error", message: event.message.errorMessage }
				: undefined;
		case "tool_execution_start":
			return { type: "tool", name: event.toolName, summary: summarize(event.args) };
		case "tool_execution_end":
			return { type: "tool_end", name: event.toolName, isError: event.isError, summary: summarize(event.result) };
		default:
			return undefined;
	}
}

/** 도구 인자·결과를 한 줄로: bash는 명령, 결과는 글 부분, 그 밖은 JSON. 바깥에서 온 값이라 모양을 하나씩 확인한다. */
function summarize(value: unknown): string {
	const text = commandOf(value) ?? pathsOf(value) ?? contentText(value) ?? JSON.stringify(value) ?? "";
	const oneLine = text.replace(/\s+/g, " ").trim();
	return oneLine.length > SUMMARY_LIMIT ? `${oneLine.slice(0, SUMMARY_LIMIT)}…` : oneLine;
}

function commandOf(value: unknown): string | undefined {
	return typeof value === "object" && value !== null && "command" in value && typeof value.command === "string"
		? value.command
		: undefined;
}

/** 볼트 도구의 인자: 어느 노트인지만 (바꿀 글은 허락 카드에 있다). */
function pathsOf(value: unknown): string | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { path, from, to } = value as Record<string, unknown>;
	if (typeof from === "string" && typeof to === "string") return `${from} → ${to}`;
	return typeof path === "string" ? path : undefined;
}

function contentText(value: unknown): string | undefined {
	if (typeof value !== "object" || value === null || !("content" in value) || !Array.isArray(value.content))
		return undefined;
	return value.content
		.filter((part): part is { type: "text"; text: string } => typeof part?.text === "string")
		.map((part) => part.text)
		.join(" ");
}
