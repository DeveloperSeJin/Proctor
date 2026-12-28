// "intro 쓴 거 보여줘"라고 하면 볼트에서 찾아 화면에 띄운다. 무엇을 띄울지는 show.ts가 고른다.
// 모델이 도구를 부르기를 기다리지 않고, 말이 오면 먼저 보여 달라는 말인지 가린다:
// 도구만 있을 때는 작은 모델이 화면에 띄우지 않고 말로 옮겨 적는 일이 잦았다 (12-28 측정, 사례 16개 중 8~12개만 맞음).
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { vaultRootFromEnv } from "./paths.ts";
import { asksToSee, findToShow, type NoteToShow } from "./show.ts";
import { localDate } from "./today.ts";

/** 띄운 노트를 알리는 대화 줄의 이름 (web/engine.ts가 화면에 보낸다). */
export const SHOWN_MESSAGE = "proctor_shown";

// 번호 몇 개만 답한다. 생각하는 모델이 생각할 자리까지
const ANSWER_TOKENS = 2000;
const MAX_REQUEST = 500;
const SCREEN_LINE = /^\[The Researcher's screen shows [^\n]*\]\n/;

/** 연구원님 말 앞에 붙여 모델에게 보내는, 지금 보는 화면. */
export function screenLine(screen: string): string {
	return `[The Researcher's screen shows ${screen}. If they ask to see something else, open it there with show_note.]\n`;
}

/** 보여 달라는 말에 노트를 띄우는 훅과, 앞 대화를 알아야 하는 말("그거 띄워줘")에 모델이 쓰는 show_note 도구를 등록한다. */
export function registerShowTool(pi: ExtensionAPI): void {
	// 이번 답에서 이미 띄운 노트. 모델이 다시 골라 화면을 바꾸지 않게
	let shown: NoteToShow | undefined;
	pi.on("before_agent_start", async (event, ctx) => {
		shown = undefined;
		const vaultRoot = vaultRootFromEnv(process.env);
		// 화면 줄은 웹에서 온 말에만 있다. 터미널에는 띄울 화면이 없다
		if (vaultRoot === undefined || !("prompt" in event) || !SCREEN_LINE.test(event.prompt)) return undefined;
		const said = event.prompt.replace(SCREEN_LINE, "").slice(0, MAX_REQUEST);
		try {
			const ask = asker(ctx);
			if (!(await asksToSee(said, ask))) return undefined;
			shown = await findToShow(vaultRoot, said, localDate(new Date()), ask);
		} catch {
			// 못 가렸으면 보통 말처럼 답한다. 모델 연결 오류는 답할 때 다시 나서 화면에 보인다
			return undefined;
		}
		const content =
			shown === undefined
				? "[No note in the vault seems to be about this. If they mean something from earlier in this conversation, call show_note. Otherwise say it is not recorded.]"
				: `[${report(shown, true)}]`;
		const details = shown === undefined ? {} : place(shown);
		return { message: { customType: SHOWN_MESSAGE, content, display: false, details } };
	});

	pi.registerTool({
		name: "show_note",
		label: "Show note",
		description:
			"Open a note, a section of a paper draft, a to-do list or a schedule on the Researcher's screen. Use it when they ask to see, show or open something (보여줘, 띄워줘, 열어줘). It finds the right note in the vault by itself.",
		parameters: Type.Object({
			request: Type.String({ description: "What they want to see, in the Researcher's own words, not translated" }),
		}),
		async execute(_id, params, signal, _update, ctx) {
			const vaultRoot = vaultRootFromEnv(process.env);
			if (vaultRoot === undefined) throw new Error("The vault location is unknown: PROCTOR_VAULT is not set.");
			const found =
				shown ?? (await findToShow(vaultRoot, params.request, localDate(new Date()), asker(ctx, signal)));
			if (found === undefined)
				throw new Error(
					"NOTHING SHOWN. No note in the vault is about this. Tell the Researcher it is not recorded.",
				);
			shown = found;
			return { content: [{ type: "text", text: report(found, ctx.mode === "rpc") }], details: place(found) };
		},
	});
}

/** 고른 모델에게 대화와 따로 한 번 묻는 함수. */
function asker(ctx: ExtensionContext, signal?: AbortSignal): (prompt: string) => Promise<string> {
	return async (prompt) => {
		if (ctx.model === undefined) throw new Error("No model is selected.");
		const messages = [{ role: "user" as const, content: prompt, timestamp: Date.now() }];
		const answer = await ctx.modelRegistry
			.streamSimple(ctx.model, { messages }, { maxTokens: ANSWER_TOKENS, temperature: 0, signal })
			.result();
		if (answer.errorMessage !== undefined) throw new Error(answer.errorMessage);
		return answer.content.map((part) => (part.type === "text" ? part.text : "")).join("");
	};
}

function place({ path, heading }: NoteToShow): { path: string; heading?: string } {
	return heading === undefined ? { path } : { path, heading };
}

/** 무엇을 띄웠는지 모델에게. 딱 맞는 글이 없으면 가까운 글이 골라지므로 그것도 말하게 한다. */
function report({ path, heading, text, also }: NoteToShow, hasScreen: boolean): string {
	const where = hasScreen ? "is now open on the Researcher's screen" : "was found, but there is no web screen here";
	return [
		`${path}${heading === undefined ? "" : ` (section "${heading}")`} ${where}. They can read it there.`,
		...(also.length === 0 ? [] : [`Also about this: ${also.join(", ")}`]),
		"Say in one or two sentences what was opened. If it is not what they asked for, say that it is only the closest note and that what they asked for is not recorded. It reads:",
		"",
		text,
	].join("\n");
}
