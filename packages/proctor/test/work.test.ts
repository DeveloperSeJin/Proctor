// 작업 모으기 시험: 비밀 가리기, 세션 두 형식 읽기, git 출력, 기록 글, 볼트에 쓰기(연구원님이 고친 기록은 그대로), code: 더하기.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { addCodeFolder } from "../src/vault/project.ts";
import { collectWork } from "../src/work/collect.ts";
import { isInside, linkableFolders, localFolder, vaultFolder } from "../src/work/folder.ts";
import { commitsOn, parseLog } from "../src/work/git.ts";
import { pathInHome, workHome } from "../src/work/homes.ts";
import { runningRuns } from "../src/work/running.ts";
import { digestRuns } from "../src/work/runs.ts";
import { hideIdentity, maskSecrets } from "../src/work/secrets.ts";
import { digestClaude, digestProctor } from "../src/work/sessions.ts";
import { renderWorkLog } from "../src/work/work-log.ts";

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
				{ type: "tool_use", name: "Read", input: { file_path: "/home/r/code/eeg/README.md" } },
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

const PROCTOR = [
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

describe("hideIdentity", () => {
	it("removes user names and server addresses but keeps ordinary text", () => {
		const hide = (text: string) => hideIdentity(text, ["/home/r"]);
		assert.equal(hide("cd /home/r/code; ls /home/r"), "cd ~/code; ls ~");
		assert.equal(hide("/home/rose/x"), "/home/rose/x");
		assert.equal(hide("/home/r/.claude/projects/-home-r-code-eeg/a.jsonl"), "~/.claude/projects/*-code-eeg/a.jsonl");
		assert.equal(hide("ssh me_1@10.20.30.40 ls"), "ssh [주소] ls");
		assert.equal(hide("ps -u r -o pid; tail -r x"), "ps -u [이름] -o pid; tail -r x");
		assert.equal(hide("(env) r@LAB:~/code$ ls"), "(env) [주소]:~/code$ ls");
		assert.equal(hide("ping 10.20.30.40, mail a.b@lab.example.org"), "ping [주소], mail [주소]");
		assert.equal(hide("ls /mnt/c/Users/me/x"), "ls /mnt/c/Users/[이름]/x");
		assert.equal(
			hideIdentity("C:\\Users\\me\\.claude\\projects\\C--Users-me-code\\a.jsonl", ["/home/r", "C:\\Users\\me"]),
			"~\\.claude\\projects\\*-code\\a.jsonl",
		);
		const kept =
			"git clone git@github.com:a/b.git; curl 127.0.0.1:8787; pip install torch==2.5.1; @app.get lodash@4.17.21";
		assert.equal(hide(kept), kept);
	});
});

describe("renderWorkLog", () => {
	it("hides an address even where the text is cut, and falls back to the first request as title", () => {
		const session = digestProctor(PROCTOR, "/home/r/s/b.jsonl", DAY);
		assert.ok(session);
		const lastAnswer = `${"가".repeat(490)} someone@10.20.30.40 끝`;
		const log = renderWorkLog("P", DAY, [{ ...session, title: undefined, lastAnswer }], [], [], ["/home/r"]);
		assert.doesNotMatch(log, /someone|10\.2/);
		assert.match(log, /## Proctor · 결과 표 만들어 \(/);
		assert.match(log, /\n\n> \[!note\]- 돌린 명령 \(1\)\n> - `ls`/);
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
				prompts: ["[붙여 넣은 글 4자]\n필터를 0.5-40Hz로 바꿔줘"],
				commands: ["OPENAI_API_KEY=[가림] python train.py"],
				files: ["/home/r/code/eeg/src/filter.py"],
				lastAnswer: "바꿨습니다.",
			},
		);
		assert.equal(digestClaude(CLAUDE, "/s/a.jsonl", "2026-12-25"), undefined);
	});

	it("reads a Proctor session", () => {
		const digest = digestProctor(PROCTOR, "/s/b.jsonl", DAY);
		assert.equal(digest?.title, "평가 정리");
		assert.deepEqual(digest?.files, ["table.md"]);
		assert.deepEqual(digest?.commands, ["ls"]);
		assert.deepEqual(digest?.prompts, ["결과 표 만들어"]);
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

describe("commitsOn", () => {
	it("marks commits a fork merged from its upstream", async () => {
		const repo = await mkdtemp(join(tmpdir(), "proctor-fork-"));
		const git = (...args: string[]) =>
			execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
				env: { ...process.env, GIT_AUTHOR_DATE: at(12), GIT_COMMITTER_DATE: at(12) },
			});
		git("init", "-q");
		git("commit", "-q", "--allow-empty", "-m", "theirs");
		git("update-ref", "refs/remotes/upstream/main", "HEAD");
		git("commit", "-q", "--allow-empty", "-m", "ours");
		const commits = await commitsOn(repo, DAY);
		assert.deepEqual(commits.map((commit) => [commit.subject, commit.fromUpstream === true]).sort(), [
			["ours", false],
			["theirs", true],
		]);
		git("update-ref", "-d", "refs/remotes/upstream/main");
		assert.ok((await commitsOn(repo, DAY)).every((commit) => commit.fromUpstream === undefined));
		await rm(repo, { recursive: true, force: true });
	});
});

describe("linkableFolders", () => {
	const linkable = (cwd: string, linked: string[] = []) => linkableFolders(cwd, "/home/r", linked);
	it("offers the run folder and its parents, but never the home or another project's folder", () => {
		assert.deepEqual(linkable("/home/r/code/x/run1/"), ["/home/r/code/x/run1", "/home/r/code/x", "/home/r/code"]);
		// 묶인 저장소와 나란한 폴더를 먼저
		assert.deepEqual(linkable("/home/r/code/x/run1", ["/home/r/code/eeg"]), [
			"/home/r/code/x",
			"/home/r/code/x/run1",
		]);
		assert.deepEqual(linkable("/home/r/code", ["/home/r/code/eeg"]), []);
		assert.deepEqual(linkable("/home/r"), []);
		assert.deepEqual(linkable("/data/r/x"), ["/data/r/x", "/data/r"]);
	});
});

describe("addCodeFolder", () => {
	it("adds the folder to code: and leaves every other line as it is", () => {
		const text = "---\nname: EEG\ntags: [a]\n---\n본문\n";
		assert.equal(addCodeFolder(text, "~/code/eeg"), "---\nname: EEG\ntags: [a]\ncode: ~/code/eeg\n---\n본문\n");
		const add = (code: string, folder = "~/y") => addCodeFolder(`---\n${code}\ntags: [a] # 메모\n---\n`, folder);
		const wrap = (code: string) => `---\n${code}\ntags: [a] # 메모\n---\n`;
		assert.equal(add("code: ~/x"), wrap("code: [~/x, ~/y]"));
		assert.equal(add("code: [~/x, gpu1:~/z]"), wrap("code: [~/x, gpu1:~/z, ~/y]"));
		assert.equal(add("code:\n  - ~/x\n  - ~/z"), wrap("code:\n  - ~/x\n  - ~/z\n  - ~/y"));
		assert.equal(add("code:"), wrap("code: ~/y"));
		assert.equal(add("code: ~/x", "~/a, b"), wrap('code: [~/x, "~/a, b"]'));
		// 이미 있는 폴더, 안전하게 더할 수 없는 모양(주석)
		assert.equal(add("code: ~/x", "~/x"), undefined);
		assert.equal(add("code: ~/x # 주석"), undefined);
		assert.equal(addCodeFolder("본문만\n", "~/y"), undefined);
	});
});

describe("work folders", () => {
	it("matches Windows and POSIX paths and leaves server folders out", () => {
		const home = "C:\\Users\\me";
		assert.equal(localFolder("~/code/eeg", home), "C:/Users/me/code/eeg");
		assert.equal(localFolder("d:\\code\\eeg\\", home), "D:/code/eeg");
		assert.equal(localFolder("~/code/eeg/", "/home/r"), "/home/r/code/eeg");
		assert.equal(localFolder("gpu1:~/eeg", home), undefined);
		assert.equal(isInside("d:\\code\\eeg\\src", "D:/code/eeg"), true);
		assert.equal(isInside("D:\\code\\eeg2", "D:/code/eeg"), false);
		assert.equal(vaultFolder("C:\\Users\\me\\code\\eeg", home), "~/code/eeg");
		assert.equal(vaultFolder("D:\\code\\eeg", home), "D:/code/eeg");
	});
});

describe("workHome", () => {
	it("sees a WSL home the way sessions inside it do", () => {
		const home = workHome("\\\\wsl.localhost\\Ubuntu\\home\\r");
		assert.equal(home.homeDir, "/home/r");
		assert.equal(home.wslDistro, "Ubuntu");
		assert.equal(
			pathInHome(`${home.root}\\.claude\\projects\\x\\a.jsonl`, home),
			"/home/r/.claude/projects/x/a.jsonl",
		);
		assert.equal(workHome("/home/r").wslDistro, undefined);
	});
});

describe("collectWork", () => {
	let root = "";
	let vault = "";
	let ledger = "";
	const home = "/home/r";
	let options: Parameters<typeof collectWork>[0];

	before(async () => {
		root = await mkdtemp(join(tmpdir(), "proctor-work-"));
		vault = join(root, "vault");
		ledger = join(root, "ledger.json");
		await mkdir(join(vault, "10_Projects", "EEG"), { recursive: true });
		await mkdir(join(vault, "10_Projects", "Idle"), { recursive: true });
		await writeFile(
			join(vault, "10_Projects", "EEG", "_project.md"),
			"---\nname: EEG 감정\ncode: [~/code/eeg, gpu1:~/eeg]\n---\n",
		);
		for (const [dir, text] of [
			["claude/-home-r-code-eeg", CLAUDE],
			["proctor/--home-r-code-nlp--", PROCTOR],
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
			homes: [
				{
					root,
					homeDir: home,
					wslDistro: undefined,
					claudeProjectsDir: join(root, "claude"),
					proctorSessionsDirs: [join(root, "proctor")],
				},
			],
			ledgerPath: ledger,
			servers: [],
			githubDir: join(root, "github"),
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
				["EEG", 1, "written", `10_Projects/EEG/experiments/${DAY} 작업 기록.md`],
				["Idle", 0, "nothing", undefined],
			],
		);
		assert.deepEqual(result.unmatched, [{ cwd: "/home/r/code/nlp", sessions: 1 }]);
		const log = await readFile(join(vault, "10_Projects", "EEG", "experiments", `${DAY} 작업 기록.md`), "utf8");
		assert.match(log, /^---\ndate: 2026-12-01\nproject: EEG\ntype: work-log\ngenerated_by: proctor\n---/);
		assert.match(log, /## Claude Code · 필터 다시/);
		assert.match(log, /- 폴더: `~\/code\/eeg\/src` · 브랜치: `main`/);
		assert.match(log, /`OPENAI_API_KEY=\[가림\] python train.py`/);
		assert.doesNotMatch(log, /sk-abc/);
	});

	it("adds experiment runs the watch agent recorded, by folder and day", async () => {
		const home = await mkdtemp(join(tmpdir(), "proctor-home4-"));
		await mkdir(join(home, ".proctor-agent", "events"), { recursive: true });
		const start = (run: string, cwd: string, time: string) =>
			line({
				event: "start",
				run,
				at: time,
				command: "python train.py --seed 1",
				cwd,
				log: null,
				git: { commit: "abcdef1234", diff_bytes: 9 },
			});
		const events = [
			start("a", "/home/r/code/eeg", at(11)),
			start("b", "/home/r/code/other", at(11)),
			start("c", "/home/r/code/eeg", "2026-11-28T12:00:00.000Z"),
			line({
				event: "end",
				run: "a",
				at: at(12),
				seconds: 3600,
				gpus: ["0"],
				exit_code: null,
				log_tail: ["loss=0.4", ""],
				metrics: [{ name: "loss", last: "0.4", min: 0.4, max: 2, count: 9 }],
			}),
			start("d", "/home/r/code/eeg", at(12)),
			line({
				event: "end",
				run: "d",
				at: at(13),
				seconds: 5,
				log_tail: [
					"[Z] real 18.80/5.94",
					"    noise 17.79/5.61 | BLEU-1 +0.60",
					"saved /home/r/code/eeg/s.json ```",
				],
				log_whole: true,
				metrics: [{ name: "BLEU-1", last: "+0.60", min: 0.6, max: 0.6, count: 1 }],
			}),
			'{"event": "sta',
		];
		await writeFile(join(home, ".proctor-agent", "events", `${DAY}.jsonl`), events.join("\n"));
		const empty = await mkdtemp(join(tmpdir(), "proctor-vault4-"));
		await mkdir(join(empty, "10_Projects", "EEG"), { recursive: true });
		await writeFile(join(empty, "10_Projects", "EEG", "_project.md"), "---\ncode: [~/code/eeg]\n---\n");
		const result = await collectWork({
			...options,
			vaultRoot: empty,
			homes: [{ ...workHome(home), homeDir: "/home/r" }],
		});
		assert.deepEqual([result.projects[0].runs, result.projects[0].outcome], [2, "written"]);
		const log = await readFile(join(empty, "10_Projects", "EEG", "experiments", `${DAY} 작업 기록.md`), "utf8");
		// 짧은 로그는 글자 그대로 접어 넣고, 뽑은 숫자는 적지 않는다
		assert.match(
			log,
			/> \[!note\]- \d\d:\d\d 로그 전체 \(3줄\)\n> ```text\n> \[Z\] real 18\.80\/5\.94\n> {5}noise 17\.79\/5\.61 \| BLEU-1 \+0\.60\n> saved ~\/code\/eeg\/s\.json '''\n> ```\n/,
		);
		assert.doesNotMatch(log, /`BLEU-1`/);
		assert.match(log, /`python train.py --seed 1` · 1시간 0분 · GPU 1장 · 종료 코드 모름/);
		assert.match(log, /커밋 `abcdef1` \+ 커밋 안 한 변경/);
		assert.match(log, /로그 끝: `loss=0.4`/);
		assert.match(log, /로그의 숫자: `loss` 0.4 \(0.4~2\)/);
		const homes = [{ ...workHome(home), homeDir: "/home/r" }];
		const { runs: running } = await runningRuns({ vaultRoot: empty, homes, servers: [], now: new Date(at(13)) });
		assert.deepEqual(
			running.map((run) => [run.run, run.project]),
			[
				["/b", undefined],
				["/c", "EEG"],
			],
		);
		assert.deepEqual([running[1].folder, running[1].folders], ["~/code/eeg", []]);
		assert.equal(digestRuns(events[0])[0].end, undefined);
		await rm(home, { recursive: true, force: true });
		await rm(empty, { recursive: true, force: true });
	});

	it("does not ask to link conversations held in the vault itself", async () => {
		const home = await mkdtemp(join(tmpdir(), "proctor-home3-"));
		const file = join(home, ".proctor", "agent", "sessions", "vault", "g.jsonl");
		await mkdir(join(file, ".."), { recursive: true });
		await writeFile(file, PROCTOR.replaceAll(JSON.stringify("/home/r/code/nlp"), JSON.stringify(vault)));
		await utimes(file, new Date(at(14)), new Date(at(14)));
		const result = await collectWork({ ...options, homes: [workHome(home)] });
		assert.deepEqual(result.unmatched, []);
		await rm(home, { recursive: true, force: true });
	});

	it("reads a second home into the same log and reports a home it cannot open", async () => {
		const second = await mkdtemp(join(tmpdir(), "proctor-home2-"));
		const file = join(second, ".claude", "projects", "-home-w-code-eeg", "w.jsonl");
		await mkdir(join(file, ".."), { recursive: true });
		await writeFile(file, CLAUDE.replaceAll("/home/r/", "/home/w/").replace("필터 다시", "둘째 홈"));
		await utimes(file, new Date(at(14)), new Date(at(14)));
		const homes = [...options.homes, { ...workHome(second), homeDir: "/home/w" }, workHome(join(second, "없음"))];
		const result = await collectWork({ ...options, homes, vaultRoot: vault, ledgerPath: ledger });
		assert.equal(result.projects[0].sessions, 2);
		assert.deepEqual(result.unreachable, [join(second, "없음")]);
		const path = join(vault, "10_Projects", "EEG", "experiments", `${DAY} 작업 기록.md`);
		const log = await readFile(path, "utf8");
		assert.match(log, /둘째 홈/);
		assert.doesNotMatch(log, /\/home\/w/);
		// 다음 시험을 위해 홈 하나짜리 기록으로 되돌린다
		await rm(second, { recursive: true, force: true });
		await rm(path);
		assert.equal((await collectWork(options)).projects[0].outcome, "written");
	});

	it("keeps the earlier log when an original session file is gone", async () => {
		const extra = join(root, "claude", "-home-r-code-eeg", "gone.jsonl");
		await writeFile(extra, CLAUDE);
		await utimes(extra, new Date(at(14)), new Date(at(14)));
		assert.equal((await collectWork(options)).projects[0].outcome, "updated");
		const path = join(vault, "10_Projects", "EEG", "experiments", `${DAY} 작업 기록.md`);
		const full = await readFile(path, "utf8");
		await rm(extra);
		assert.equal((await collectWork(options)).projects[0].outcome, "preserved");
		assert.equal(await readFile(path, "utf8"), full);
		// 다음 시험을 위해 세션 하나짜리 기록으로 되돌린다
		await rm(path);
		assert.equal((await collectWork(options)).projects[0].outcome, "written");
	});

	it("takes a session out of the log only when its folder moved to another project", async () => {
		const moving = await mkdtemp(join(tmpdir(), "proctor-moving-"));
		const link = async (name: string, code: string) => {
			await mkdir(join(moving, "10_Projects", name), { recursive: true });
			await writeFile(join(moving, "10_Projects", name, "_project.md"), `---\ncode: [${code}]\n---\n`);
		};
		const collect = async () => {
			const { projects } = await collectWork({
				...options,
				vaultRoot: moving,
				ledgerPath: join(moving, "ledger.json"),
			});
			return projects.map((project) => project.outcome);
		};
		const log = (name: string) =>
			readFile(join(moving, "10_Projects", name, "experiments", `${DAY} 작업 기록.md`), "utf8");
		await link("A", "~/code/eeg, ~/code/nlp");
		assert.deepEqual(await collect(), ["written"]);
		assert.match(await log("A"), /필터 다시/);
		await link("A", "~/code/nlp");
		assert.deepEqual(await collect(), ["preserved"]);
		await link("B", "~/code/eeg");
		assert.deepEqual(await collect(), ["updated", "written"]);
		assert.doesNotMatch(await log("A"), /필터 다시/);
		assert.match(await log("B"), /필터 다시/);
		await rm(moving, { recursive: true, force: true });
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
