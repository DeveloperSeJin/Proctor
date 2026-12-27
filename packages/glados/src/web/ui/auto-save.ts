// 연구노트 자동 저장 (docs/record.md 2장: 1초 자동 저장 + 충돌 감지). React와 상관없는 상태 기계.
// 저장은 한 번에 하나만 보낸다: 앞 저장이 돌려준 해시로 다음을 저장해야 자기 글과 부딪히지 않는다.
import type { Note } from "../../vault/notes.ts";
import type { SaveResult } from "./api.ts";

/** saved = 볼트와 같음, dirty = 아직 저장 안 함, changed = 볼트에서 바뀌어 저장하지 않음, failed = 저장 오류. */
export type SaveState =
	| { kind: "saved" }
	| { kind: "dirty" }
	| { kind: "changed" }
	| { kind: "failed"; message: string };

/** 노트 하나의 저장을 맡는다. */
export class AutoSaver {
	private text: string;
	private saved: Note;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private running: Promise<void> | undefined;
	private state: SaveState = { kind: "saved" };
	private readonly save: (text: string, baseHash: string) => Promise<SaveResult>;
	private readonly onState: (state: SaveState) => void;
	private readonly delayMs: number;

	constructor(
		note: Note,
		save: (text: string, baseHash: string) => Promise<SaveResult>,
		onState: (state: SaveState) => void,
		delayMs = 1000,
	) {
		this.saved = note;
		this.text = note.content;
		this.save = save;
		this.onState = onState;
		this.delayMs = delayMs;
	}

	/** 저장하지 않은 글이 있는가. */
	get unsaved(): boolean {
		return this.text !== this.saved.content;
	}

	/** 마지막으로 읽거나 저장한 판의 해시. */
	get hash(): string {
		return this.saved.hash;
	}

	/** 글이 바뀜: 잠시 멈추면 저장한다. */
	edit(text: string): void {
		this.text = text;
		if (this.state.kind === "changed") return;
		this.setState({ kind: this.unsaved || this.running !== undefined ? "dirty" : "saved" });
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.flush(), this.delayMs);
	}

	/** 남은 글을 지금 저장한다 (닫을 때, 화면을 떠날 때). 오류가 나면 멈추고 다음 고침이나 다시 저장을 기다린다. */
	async flush(): Promise<void> {
		clearTimeout(this.timer);
		while (this.running !== undefined) await this.running;
		if (!this.unsaved || this.state.kind === "changed") return;
		this.running = this.saveOnce();
		await this.running;
		if (this.state.kind === "dirty") await this.flush();
	}

	private async saveOnce(): Promise<void> {
		const text = this.text;
		try {
			const result = await this.save(text, this.saved.hash);
			if (result.kind === "changed") return this.setState({ kind: "changed" });
			this.saved = { ...this.saved, content: text, hash: result.hash ?? this.saved.hash };
			this.setState({ kind: this.unsaved ? "dirty" : "saved" });
		} catch (error) {
			this.setState({ kind: "failed", message: String(error) });
		} finally {
			this.running = undefined;
		}
	}

	private setState(state: SaveState): void {
		this.state = state;
		this.onState(state);
	}
}
