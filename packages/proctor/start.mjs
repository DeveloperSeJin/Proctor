// Proctor를 켠다: 저장소 폴더의 proctor(맥·리눅스)와 proctor.cmd(Windows)가 부른다.
//   proctor          웹 화면을 켜고 브라우저를 연다 (뒤에 붙인 --port 등은 src/web/server.ts로)
//   proctor chat     터미널 대화 (뒤에 붙인 것은 Pi의 옵션)
import { execFileSync, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { continueOldSetup } from "./src/old-names.ts";

const here = dirname(fileURLToPath(import.meta.url));
const codingAgent = join(here, "..", "coding-agent", "src");
const [first, ...rest] = process.argv.slice(2);
const isChat = first === "chat";
const program = isChat
	? [join(codingAgent, "cli.ts"), "-e", here, ...rest]
	: [join(here, "src", "web", "server.ts"), "--open", ...process.argv.slice(2)];
const resolver = pathToFileURL(join(codingAgent, "experimental", "source-resolver.ts")).href;

// Windows에서 환경 변수를 고쳐도 먼저 열어 둔 터미널은 옛 값을 쓴다. 이 터미널에 없는 PROCTOR_(옛 이름 GLADOS_) 변수는 계정에 저장된 값으로 채운다
function savedUserVariables() {
	if (process.platform !== "win32") return {};
	const script =
		"[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariables('User') | ConvertTo-Json";
	try {
		const output = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
			encoding: "utf8",
			windowsHide: true,
		});
		return Object.fromEntries(Object.entries(JSON.parse(output)).filter(([name]) => /^(?:PROCTOR|GLADOS)_/.test(name)));
	} catch {
		return {};
	}
}

const env = { ...savedUserVariables(), ...process.env };
continueOldSetup(env);
// 웹 서버가 이 코드로 끝나면 Proctor 코드가 바뀐 것이다 (src/web/server.ts)
const RESTART_CODE = 75;

/** 켠다. token은 앞서 켰던 웹 서버의 것: 열린 화면이 그대로 이어지게. */
function start(token) {
	let nextToken;
	const child = spawn(process.execPath, ["--import", resolver, ...program], {
		stdio: isChat ? "inherit" : ["inherit", "inherit", "inherit", "ipc"],
		env,
	});
	if (!isChat) {
		child.on("message", (message) => {
			nextToken = message.token;
		});
		child.send({ token }, () => {});
	}
	child.on("exit", (code) => {
		if (code === RESTART_CODE && nextToken !== undefined) start(nextToken);
		else process.exit(code ?? 0);
	});
}
// Ctrl+C는 켜진 프로그램도 함께 받는다. 그쪽이 끝난 뒤에 끝낸다
process.on("SIGINT", () => {});
start();
