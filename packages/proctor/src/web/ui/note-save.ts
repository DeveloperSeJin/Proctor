// 연구노트 저장 (docs/record.md 2장). [저장]을 누를 때만 저장한다 (12-28, 전에는 1초 자동 저장). React와 상관없는 상태 기계.
// 저장은 한 번에 하나만 보낸다: 앞 저장이 돌려준 해시로 다음을 저장해야 자기 글과 부딪히지 않는다.
import type { Note } from "../../vault/notes.ts";
import type { SaveResult } from "./api.ts";

/** saved = 볼트와 같음, dirty = 아직 저장 안 함, changed = 볼트에서 바뀌어 저장하지 않음, failed = 저장 오류. */
export type SaveState =
	| { kind: "saved" }
	| { kind: "dirty" }
	| { kind: "saving" }
	| { kind: "changed" }
	| { kind: "failed"; message: string };

/** 저장하지 않은 글과, 그 글을 고치기 시작한 볼트의 판. */
export interface Draft {
	note: Note;
	text: string;
}

/** 노트 하나의 저장을 맡는다. */
export class NoteSaver {
	private text: string;
	private saved: Note;
	private running: Promise<void> | undefined;
	private state: SaveState = { kind: "saved" };
	private readonly send: (text: string, baseHash: string) => Promise<SaveResult>;
	private readonly onState: (state: SaveState) => void;

	constructor(
		note: Note,
		send: (text: string, baseHash: string) => Promise<SaveResult>,
		onState: (state: SaveState) => void,
	) {
		this.saved = note;
		this.text = note.content;
		this.send = send;
		this.onState = onState;
	}

	/** 저장하지 않은 글. 없으면 undefined. */
	get draft(): Draft | undefined {
		return this.text === this.saved.content ? undefined : { note: this.saved, text: this.text };
	}

	/** 마지막으로 읽거나 저장한 판의 해시. */
	get hash(): string {
		return this.saved.hash;
	}

	/** 글이 바뀜. 저장하지는 않는다. */
	edit(text: string): void {
		this.text = text;
		if (this.state.kind !== "changed" && this.running === undefined) this.showDraft();
	}

	/** 지금 글을 저장한다. 볼트에서 바뀐 노트에는 쓰지 않는다. */
	async save(): Promise<void> {
		while (this.running !== undefined) await this.running;
		if (this.draft === undefined || this.state.kind === "changed") return;
		this.running = this.saveOnce();
		await this.running;
	}

	private async saveOnce(): Promise<void> {
		const text = this.text;
		this.setState({ kind: "saving" });
		try {
			const result = await this.send(text, this.saved.hash);
			if (result.kind === "changed") return this.setState({ kind: "changed" });
			this.saved = { ...this.saved, content: text, hash: result.hash ?? this.saved.hash };
			this.showDraft();
		} catch (error) {
			this.setState({ kind: "failed", message: String(error) });
		} finally {
			this.running = undefined;
		}
	}

	private showDraft(): void {
		this.setState({ kind: this.draft === undefined ? "saved" : "dirty" });
	}

	private setState(state: SaveState): void {
		this.state = state;
		this.onState(state);
	}
}

// 고치다가 다른 화면으로 가도 글이 사라지지 않게 이 창에만 둔다. 볼트에는 쓰지 않는다
const drafts = new Map<string, Draft>();
const draftKey = (project: string, file: string) => `${project}/${file}`;

export function draftOf(project: string, file: string): Draft | undefined {
	return drafts.get(draftKey(project, file));
}

/** draft가 undefined면 버린다. */
export function keepDraft(project: string, file: string, draft: Draft | undefined): void {
	if (draft === undefined) drafts.delete(draftKey(project, file));
	else drafts.set(draftKey(project, file), draft);
}

/** 저장하지 않은 연구노트가 하나라도 있는가 (창을 닫거나 새로 열기 전에 본다). */
export function hasDrafts(): boolean {
	return drafts.size > 0;
}
