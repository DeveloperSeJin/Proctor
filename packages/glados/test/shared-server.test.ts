// 공유 서버 규칙 시험 (docs/servers.md 3장): 막는 것, 묻는 것, 그냥 두는 것. 명령을 실행하지 않고 글만 본다.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyCommand } from "../src/irreversible.ts";
import { blockedOnSharedServer } from "../src/servers/rules.ts";

const HOSTS = ["gpu1", "gpu.lab"];
const blocked = (command: string) => blockedOnSharedServer(command, HOSTS) !== undefined;

describe("blockedOnSharedServer", () => {
	it("blocks admin rights, stopping things, other people's folders and processes", () => {
		for (const command of [
			"ssh gpu1 sudo apt install htop",
			"ssh gpu1 'apt-get -y install x'",
			"ssh gpu1 npm install -g x",
			"ssh gpu1 kill -9 123",
			"ssh gpu1 'cd run && /usr/bin/pkill python'",
			'ssh -p 22 me@gpu.lab "tmux kill-session -t a"',
			"ssh gpu1 systemctl restart docker",
			"ssh gpu1 ls /home/other",
			"ssh gpu1 ls ~other/data",
			"ssh gpu1 'ls ~/../other'",
			"ssh gpu1 cat /root/x",
			"scp gpu1:/home/other/model.pt .",
			"ssh gpu1 nvidia-smi",
			"ssh gpu1 nvidia-smi --query-compute-apps=pid,name --format=csv",
			"ssh gpu1 ps aux",
			"ssh gpu1 ps -ef",
			"ssh gpu1 top -b -n1",
			"echo 'kill 1' | ssh gpu1",
			"ssh gpu1 <<'EOF'\nkill 1\nEOF",
			"ssh GPU1 kill 1",
		])
			assert.equal(blocked(command), true, command);
	});

	it("lets allowed work through to the approval question", () => {
		for (const command of [
			"ssh gpu1 ls ~/code",
			'ssh gpu1 "cd ~/code/eeg && python train.py -w 4"',
			"ssh gpu1 nvidia-smi --query-gpu=index,memory.used --format=csv",
			'ssh gpu1 ps -u "$USER"',
			"ssh gpu1 < setup.sh",
			"cat run.sh | ssh gpu1",
			"scp model.py gpu1:~/code/",
		]) {
			assert.equal(blocked(command), false, command);
			assert.notEqual(classifyCommand(command, HOSTS), undefined, command);
		}
	});

	it("leaves this computer and other servers alone", () => {
		for (const command of [
			"kill 123",
			"ps aux",
			"nvidia-smi",
			"ls /home/other",
			"ssh gpu1",
			"ssh gpu10 kill 1",
			"cat ~/.ssh/config",
			"ssh-add -l",
			"echo gpu1",
		])
			assert.equal(blocked(command), false, command);
	});
});
