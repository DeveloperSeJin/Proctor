// 연구원님이 웹에서 적은 말을 Claude Code와 Codex 세션에 보낸다 (12-28 결정, docs/plan.md 4장 21번).
// Proctor의 모델은 이것을 부를 수 없다: 보내는 것은 연구원님이 화면에서 누를 때뿐이다.
import { type AgentTurn, type Launch, launchThere, type Reread, type TurnTarget, type TurnView } from "./agent-turn.ts";
import { ClaudeTurn } from "./claude-turn.ts";
import { CodexTurn } from "./codex-turn.ts";

// 끝난 것은 이만큼만 기억한다
const MAX_TURNS = 20;

/** 보낸 말들. 세션 하나에는 한 번에 하나만 돈다. */
export class AgentTurns {
	private turns: AgentTurn[] = [];
	private readonly launch: Launch;
	private readonly sharedServers: () => string[];

	constructor(sharedServers: () => string[], launch: Launch = launchThere) {
		this.sharedServers = sharedServers;
		this.launch = launch;
	}

	/** 말을 보낸다. 그 세션에서 앞 말이 아직 돌면 보내지 않고 false. */
	send(target: TurnTarget, text: string, reread: Reread = async () => target): boolean {
		if (this.runningOn(target.id) !== undefined) return false;
		const options = { target, text, reread, launch: this.launch, sharedServers: this.sharedServers };
		const turn = target.tool === "Codex" ? new CodexTurn(options) : new ClaudeTurn(options);
		// 같은 세션의 앞 말은 기록에 있다. 새로 켜려다 끝난 것도 다시 켜면 볼 일이 없다
		const isOver = ({ view }: AgentTurn) =>
			view.agentId === target.id ||
			(target.isNew === true && view.target.isNew === true && view.state !== "running");
		this.turns = [...this.turns.filter((earlier) => !isOver(earlier)), turn].filter(
			({ view }, index, all) => view.state === "running" || index >= all.length - MAX_TURNS,
		);
		turn.begin();
		return true;
	}

	/** 도는 것이 있는가. */
	get busy(): boolean {
		return this.turns.some(({ view }) => view.state === "running");
	}

	/** 허락 카드의 답. 기다리던 것이 없으면 false. */
	answer(askId: string, choice: string): boolean {
		return this.turns.some((turn) => turn.answer(askId, choice));
	}

	/** 그 세션에서 도는 일을 멈춘다. */
	stop(agentId: string): boolean {
		const turn = this.runningOn(agentId);
		turn?.stop();
		return turn !== undefined;
	}

	list(): TurnView[] {
		return this.turns.map((turn) => turn.view);
	}

	dispose(): void {
		for (const turn of this.turns) turn.stop();
	}

	private runningOn(id: string): AgentTurn | undefined {
		return this.turns.find(({ view }) => view.state === "running" && view.agentId === id);
	}
}
