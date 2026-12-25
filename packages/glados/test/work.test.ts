// 작업 모으기 시험: 비밀 가리기, 세션 두 형식 읽기, git 출력, 기록 글, 볼트에 쓰기(연구원님이 고친 기록은 그대로), code: 더하기.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { addCodeFolder } from "../src/vault/project.ts";
import { collectWork } from "../src/work/collect.ts";
import { parseLog } from "../src/work/git.ts";
import { maskSecrets } from "../src/work/secrets.ts";
import { digestClaude, digestGlados } from "../src/work/sessions.ts";

const line = (value: object) => JSON.stringify(value);
// 시험 날짜의 낮 (어느 시간대에서 돌려도 같은 날짜가 되게 정오 근처 UTC)
const DAY = "2026-12-01";
const at = (hour: number) => `${DAY}T${String(hour).padStart(2, "0")}:00:00.000Z`;

const CLAUDE = [
	line({ type: "ai-title", aiTitle: "필터 다시", sessionId: "s" }),
	line({
		type: "user",
		timestamp: at(11),
		cwd: "/home/r/code/eeg/src",
		gitBranch: "main",
		origin: { kind: "human" },
		message: {
			role: "user",
			content: '\n<pasted_content id="x">긴 로그</pasted_content id="x">\n필터를 0.5-40Hz로 바꿔줘',
		},
	}),
	line({
		type: "user",
		timestamp: at(11),
		cwd: "/home/r/code/eeg/src",
		message: { role: "user", content: "<command-name>/clear</command-name>" },
	}),
	line({
		type: "assistant",
		timestamp: at(12),
		cwd: "/home/r/code/eeg/src",
		message: {
			content: [
				{
					type: "tool_use",
					name: "Bash",
					input: { command: "OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwx python train.py" },
				},
				{ type: "tool_use", name: "Edit", input: { file_path: "/home/r/code/eeg/src/filter.py" } },
				{ type: "text", text: "바꿨습니다." },
			],
		},
	}),
	line({
		type: "user",
		timestamp: "2026-11-29T12:00:00.000Z",
		cwd: "/home/r/code/eeg",
		message: { role: "user", content: "다른 날" },
	}),
	"{깨진 줄",
].join("\n");

const GLADOS = [
	line({ type: "session", version: 3, id: "x", timestamp: at(13), cwd: "/home/r/code/nlp" }),
	line({ type: "session_info", id: "i", timestamp: at(13), name: "평가 정리" }),
	line({ type: "message", id: "a", timestamp: at(13), message: { role: "user", content: "결과 표 만들어" } }),
	line({
		type: "message",
		id: "b",
		timestamp: at(13),
		message: {
			role: "assistant",
			content: [
				{ type: "toolCall", name: "write", arguments: { path: "table.md" } },
				{ type: "toolCall", name: "bash", arguments: { command: "ls" } },
				{ type: "text", text: "표를 썼습니다." },
			],
		},
	}),
].join("\n");

describe("maskSecrets", () => {
	it("masks key shapes, named secrets, bearer tokens and URL passwords", () => {
		assert.equal(maskSecrets("export HF_TOKEN=hf_abcdefghijklmnopqrstuvwxyz"), "export HF_TOKEN=[가림]");
		assert.equal(
			maskSecrets("curl -H 'Authorization: Bearer abc.def-ghi_jkl123'"),
			"curl -H 'Authorization: Bearer [가림]'",
		);
		assert.equal(
			maskSecrets("git clone https://me:hunter2@example.com/r.git"),
			"git clone https://me:[가림]@example.com/r.git",
		);
		assert.equal(maskSecrets("mysql --password supersecret1"), "mysql --password [가림]");
		assert.equal(maskSecrets("python train.py --lr 3e-4 --epochs 5"), "python train.py --lr 3e-4 --epochs 5");
		assert.equal(maskSecrets("offline tokenizer error in pretrain"), "offline tokenizer error in pretrain");
		assert.equal(maskSecrets("hf download --token abcdef123 x"), "hf download --token [가림] x");
	});
});

describe("session digests", () => {
	it("reads a Claude Code session for one day, masks secrets, skips command wrappers", () => {
		const digest = digestClaude(CLAUDE, "/s/a.jsonl", DAY);
		assert.deepEqual(
			{ ...digest, start: undefined, end: undefined },
			{
				tool: "Claude Code",
				file: "/s/a.jsonl",
				cwd: "/home/r/code/eeg/src",
				branch: "main",
				title: "필터 다시",
				start: undefined,
				end: undefined,
				firstPrompt: "[붙여 넣은 글 4자]\n필터를 0.5-40Hz로 바꿔줘",
				commands: ["OPENAI_API_KEY=[가림] python train.py"],
				files: ["/home/r/code/eeg/src/filter.py"],
				lastAnswer: "바꿨습니다.",
			},
		);
		assert.equal(digestClaude(CLAUDE, "/s/a.jsonl", "2026-12-25"), undefined);
	});

	it("reads a GLaDOS session", () => {
		const digest = digestGlados(GLADOS, "/s/b.jsonl", DAY);
		assert.equal(digest?.title, "평가 정리");
		assert.deepEqual(digest?.files, ["table.md"]);
		assert.deepEqual(digest?.commands, ["ls"]);
		assert.equal(digest?.firstPrompt, "결과 표 만들어");
	});
});

describe("parseLog", () => {
	it("splits commits and their files", () => {
		const out =
			"\u001eabc1234 2026-12-01T10:00:00+09:00 Fix filter\nsrc/filter.py\n\n\u001edef5678 2026-12-01T11:00:00+09:00 token=abcdef123 note\n";
		assert.deepEqual(parseLog(out), [
			{ hash: "abc1234", time: "2026-12-01T10:00:00+09:00", subject: "Fix filter", files: ["src/filter.py"] },
			{ hash: "def5678", time: "2026-12-01T11:00:00+09:00", subject: "token=[가림] note", files: [] },
		]);
	});
});

describe("addCodeFolder", () => {
	it("adds one line at the end of the front matter and only fills an empty field", () => {
		const text = "---\nname: EEG\ntags: [a]\n---\n본문\n";
		assert.equal(addCodeFolder(text, "~/code/eeg"), "---\nname: EEG\ntags: [a]\ncode: ~/code/eeg\n---\n본문\n");
		assert.equal(addCodeFolder("---\ncode: ~/x\n---\n", "~/y"), undefined);
		assert.equal(addCodeFolder("본문만\n", "~/y"), undefined);
	});
});

describe("collectWork", () => {
	let root = "";
	let vault = "";
	let ledger = "";
	const home = "/home/r";
	let options: Parameters<typeof collectWork>[0];

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "glados-work-"));
		vault = join(root, "vault");
		ledger = join(root, "ledger.json");
		await mkdir(join(vault, "10_Projects", "EEG"), { recursive: true });
		await mkdir(join(vault, "10_Projects", "Idle"), { recursive: true });
		await writeFile(
			join(vault, "10_Projects", "EEG", "_project.md"),
			"---\nname: EEG 감정\ncode: [~/code/eeg, temp:~/eeg]\n---\n",
		);
		for (const [dir, text] of [
			["claude/-home-r-code-eeg", CLAUDE],
			["glados/--home-r-code-nlp--", GLADOS],
		]) {
			await mkdir(join(root, dir), { recursive: true });
			const file = join(root, dir, "s.jsonl");
			await writeFile(file, text);
			// 파일 시각을 그날로 (그날 전에 바뀐 파일은 읽지 않으므로)
			await utimes(file, new Date(at(14)), new Date(at(14)));
		}
		options = {
			vaultRoot: vault,
			date: DAY,
			sources: { claudeProjectsDir: join(root, "claude"), gladosSessionsDir: join(root, "glados") },
			ledgerPath: ledger,
			homeDir: home,
		};
	});

	after(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("writes the day's log for the matched project and reports the other folder", async () => {
		const result = await collectWork(options);
		assert.deepEqual(
			result.projects.map((project) => [project.project, project.sessions, project.outcome, project.file]),
			[
				["EEG", 1, "written", `experiments/${DAY} 작업 기록.md`],
				["Idle", 0, "nothing", undefined],
			],
		);
		assert.deepEqual(result.unmatched, [{ cwd: "/home/r/code/nlp", sessions: 1 }]);
		const log = await readFile(join(vault, "10_Projects", "EEG", "experiments", `${DAY} 작업 기록.md`), "utf8");
		assert.match(log, /^---\ndate: 2026-12-01\nproject: EEG\ntype: work-log\ngenerated_by: glados\n---/);
		assert.match(log, /## Claude Code · 필터 다시/);
		assert.match(log, /- 폴더: `~\/code\/eeg\/src` · 브랜치: `main`/);
		assert.match(log, /`OPENAI_API_KEY=\[가림\] python train.py`/);
		assert.doesNotMatch(log, /sk-abc/);
	});

	it("leaves an unchanged log alone and never overwrites one the Researcher edited", async () => {
		assert.equal((await collectWork(options)).projects[0].outcome, "same");
		const path = join(vault, "10_Projects", "EEG", "experiments", `${DAY} 작업 기록.md`);
		await writeFile(path, `${await readFile(path, "utf8")}\n연구원님 메모\n`);
		await writeFile(
			join(root, "claude", "-home-r-code-eeg", "s.jsonl"),
			`${CLAUDE}\n${line({ type: "user", timestamp: at(15), cwd: "/home/r/code/eeg", message: { role: "user", content: "하나 더" } })}`,
		);
		await utimes(join(root, "claude", "-home-r-code-eeg", "s.jsonl"), new Date(at(15)), new Date(at(15)));
		assert.equal((await collectWork(options)).projects[0].outcome, "kept");
		assert.match(await readFile(path, "utf8"), /연구원님 메모/);
	});
});
