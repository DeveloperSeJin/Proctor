// 모델 도구: 볼트의 마크다운을 정리한다 (organize.ts). Pi의 edit·write는 앞 글을 남기지도 묻지도 않으므로 볼트에는 쓰지 못하게 한다.
import { type ExtensionAPI, type ExtensionContext, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { classifyCommand, sharedServersFromEnv } from "../irreversible.ts";
import { t } from "../language.ts";
import {
	addToNote,
	editNote,
	insideVault,
	listNotes,
	moveNote,
	type Organizer,
	readVaultNote,
	trashVaultNote,
} from "./organize.ts";
import { vaultRootFromEnv } from "./paths.ts";
import { onlyReads } from "./shell.ts";
import { defaultLedgerPath } from "./tracked-write.ts";

const PATH =
	"Path in the vault, e.g. 10_Projects/Name/log/2026-12-01 Title.md. The name alone works for an existing note.";
const USE_NOTE_TOOLS =
	"NOT EXECUTED. Files in the vault are changed only with edit_note, add_to_note, move_note and delete_note, so that the Researcher's text is kept safe. Use one of them.";

/** 볼트 정리 도구들과, 볼트에 바로 쓰는 것을 막는 훅을 등록한다. */
export function registerOrganizeTools(pi: ExtensionAPI): void {
	let allowAll = false;
	let kept = new Set<string>();
	pi.on("agent_start", async () => {
		allowAll = false;
		kept = new Set();
	});
	pi.on("tool_call", async (event, ctx) => {
		if (!isToolCallEventType("edit", event) && !isToolCallEventType("write", event)) return undefined;
		const vaultRoot = vaultRootFromEnv(process.env);
		if (vaultRoot === undefined) return undefined;
		// 상대 경로는 지금 폴더 기준이다
		const isAbsolute = insideVault(ctx.cwd, event.input.path) === undefined;
		const base = isAbsolute ? event.input.path : `${ctx.cwd}/${insideVault(ctx.cwd, event.input.path)}`;
		return insideVault(vaultRoot, base) === undefined ? undefined : { block: true, reason: USE_NOTE_TOOLS };
	});

	// 셸로 노트를 고치면 앞 글이 남지 않는다. 읽기만 하는 명령이 아니면 묻는다
	pi.on("tool_call", async (event, ctx) => {
		if (!isToolCallEventType("bash", event) && !isToolCallEventType("powershell", event)) return undefined;
		const vaultRoot = vaultRootFromEnv(process.env);
		const { command } = event.input;
		if (vaultRoot === undefined || onlyReads(command)) return undefined;
		const slashes = (text: string) => text.replaceAll("\\", "/");
		if (insideVault(vaultRoot, ctx.cwd) === undefined && !slashes(command).includes(slashes(vaultRoot)))
			return undefined;
		// 되돌릴 수 없는 명령은 permissions.ts가 이미 물었다
		if (classifyCommand(command, sharedServersFromEnv(process.env)) !== undefined) return undefined;
		if (!ctx.hasUI) return { block: true, reason: USE_NOTE_TOOLS };
		const run = t`실행`;
		const choice = await ctx.ui.select(
			t`볼트에서 명령을 실행합니다. 노트가 바뀔 수 있고, 바뀌기 전의 글은 남지 않습니다.\n\n  ${command}\n\n실행할까요?`,
			[t`실행하지 않음`, run],
		);
		return choice === run ? undefined : { block: true, reason: USE_NOTE_TOOLS };
	});

	const organizer = (ctx: ExtensionContext): Organizer => ({
		vaultRoot: knownVault(),
		ledgerPath: defaultLedgerPath(),
		kept,
		approve: async (title, canAllowAll) => {
			if (canAllowAll && allowAll) return true;
			if (!ctx.hasUI) return false;
			// 처음 자리는 바꾸지 않는 것 (docs/design.md 7장 허락 카드)
			const [no, all, yes] = [t`바꾸지 않음`, t`이번 답 동안 모두 허락`, t`허락`];
			const choice = await ctx.ui.select(title, canAllowAll ? [no, all, yes] : [no, yes]);
			if (choice === all && canAllowAll) allowAll = true;
			return choice === yes || (choice === all && canAllowAll);
		},
	});

	pi.registerTool({
		name: "list_notes",
		label: "List notes",
		description: "List the markdown notes in the vault or in one folder of it. Use it before organizing notes.",
		parameters: Type.Object({
			folder: Type.Optional(Type.String({ description: "e.g. 10_Projects/Name. Omit for the whole vault." })),
		}),
		execute: async (_id, params) => reply(await listNotes(knownVault(), params.folder)),
	});
	pi.registerTool({
		name: "read_note",
		label: "Read note",
		description: "Read one vault note yourself. The Researcher does not see it; to show them a note, use show_note.",
		parameters: Type.Object({ path: Type.String({ description: PATH }) }),
		execute: async (_id, params) => reply(await readVaultNote(knownVault(), params.path)),
	});

	pi.registerTool({
		name: "edit_note",
		label: "Edit note",
		description:
			"Replace one piece of text in a vault note. Read the note first and copy oldText exactly. The Researcher approves changes to existing text, and the old version is kept.",
		parameters: Type.Object({
			path: Type.String({ description: PATH }),
			oldText: Type.String({ description: "Exact text now in the note. Must appear once." }),
			newText: Type.String({ description: "Text to put there. Empty to remove it." }),
		}),
		executionMode: "sequential",
		execute: async (_id, params, _signal, _update, ctx) =>
			reply(await editNote(organizer(ctx), params.path, params.oldText, params.newText)),
	});
	pi.registerTool({
		name: "add_to_note",
		label: "Add to note",
		description:
			"Add text to a vault note, at the end or under a heading. The Researcher approves new notes. Existing text stays as it is.",
		parameters: Type.Object({
			path: Type.String({ description: PATH }),
			text: Type.String({ description: "Markdown, in the language of the notes. Plain facts only, no wit." }),
			heading: Type.Optional(
				Type.String({ description: "Add at the end of this section. Omit for the end of the note." }),
			),
		}),
		executionMode: "sequential",
		execute: async (_id, params, _signal, _update, ctx) =>
			reply(await addToNote(organizer(ctx), params.path, params.text, params.heading)),
	});
	pi.registerTool({
		name: "move_note",
		label: "Move note",
		description: "Move or rename a vault note. Links to it in other notes are updated.",
		parameters: Type.Object({
			from: Type.String({ description: PATH }),
			to: Type.String({ description: "New path in the vault. A name alone renames it in the same folder." }),
		}),
		executionMode: "sequential",
		execute: async (_id, params, _signal, _update, ctx) =>
			reply(await moveNote(organizer(ctx), params.from, params.to)),
	});
	pi.registerTool({
		name: "delete_note",
		label: "Delete note",
		description: "Delete a vault note: moves it to the vault's .trash folder after the Researcher approves.",
		parameters: Type.Object({ path: Type.String({ description: PATH }) }),
		executionMode: "sequential",
		execute: async (_id, params, _signal, _update, ctx) => reply(await trashVaultNote(organizer(ctx), params.path)),
	});
}

function knownVault(): string {
	const vaultRoot = vaultRootFromEnv(process.env);
	if (vaultRoot === undefined) throw new Error("The vault location is unknown: PROCTOR_VAULT is not set.");
	return vaultRoot;
}

function reply(text: string) {
	return { content: [{ type: "text" as const, text }], details: {} };
}
