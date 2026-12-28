"""proctor-agent 시험: 진짜 프로세스를 띄우고 감시를 한 번씩 돌려 본다. 리눅스(WSL)에서: python3 -m unittest"""
import datetime
import json
import os
import signal
import stat
import subprocess
import sys
import tempfile
import time
import unittest

import proctor_agent as agent

SCRIPT = os.path.abspath(agent.__file__)


class Classify(unittest.TestCase):
    def test_experiments(self):
        for command, kind in [
            ("python train.py --lr 1e-3", "python"),
            ("/env/bin/python3.11 -u -W ignore src/train.py", "python"),
            ("torchrun --nproc 2 train.py", "launcher"),
            ("/env/bin/python /env/bin/torchrun train.py", "launcher"),
            ("python -m torch.distributed.run train.py", "launcher"),
        ]:
            self.assertEqual(agent.classify(command.split()), kind, command)

    def test_not_experiments(self):
        for command in [
            "",
            "bash train.sh",
            "python",
            "python -c pass",
            "python -m pip install x",
            "python -m ipykernel_launcher -f k.json",
            "python /home/me/.vscode-server/extensions/x/server.py",
            "/usr/bin/python3 /usr/bin/networkd-dispatcher.py",
            "vim train.py",
        ]:
            self.assertIsNone(agent.classify(command.split()), command)

    def test_notebook_kernel_only_with_gpu(self):
        kernel = "python -m ipykernel_launcher -f k.json".split()
        self.assertEqual(agent.classify(kernel, uses_gpu=True), "jupyter")


class Watch(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.work = os.path.join(self.folder.name, "work")
        os.mkdir(self.work)
        self.store = agent.Store(os.path.join(self.folder.name, "home"))
        self.children = []
        self.addCleanup(self.stop_children)

    def stop_children(self):
        for child in self.children:
            if child.poll() is None:
                child.kill()
            child.wait()

    def write(self, name, text):
        with open(os.path.join(self.work, name), "w") as file:
            file.write(text)

    def spawn(self, *argv, **options):
        child = subprocess.Popen(argv, cwd=self.work, **options)
        self.children.append(child)
        time.sleep(0.5)
        return child

    def events(self):
        """이 시험이 띄운 실행의 기록만 (이 컴퓨터에서 다른 실험이 돌 수 있다)."""
        found = []
        for name in sorted(os.listdir(self.store.path("events"))):
            with open(self.store.path("events", name)) as file:
                found += [json.loads(line) for line in file]
        mine = {event["run"] for event in found if event.get("cwd") == self.work}
        return [event for event in found if event["run"] in mine]

    def git(self, *args):
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        return subprocess.run(["git", *identity, *args], cwd=self.work, check=True, capture_output=True).stdout

    def test_start_and_end_with_git_and_log(self):
        self.write("train.py", "import sys, time\nprint('loss=0.5', flush=True)\nsys.stdin.read()\n")
        self.git("init", "-q")
        self.git("add", ".")
        self.git("commit", "-qm", "first")
        self.write("train.py", "import sys\nprint('loss=0.4', flush=True)\nsys.stdin.read()\n")
        self.write("new.py", "")
        index = os.stat(os.path.join(self.work, ".git", "index")).st_mtime_ns
        watcher = agent.Watcher(self.store)
        with open(os.path.join(self.work, "out.log"), "w") as log:
            child = self.spawn(sys.executable, "train.py", stdin=subprocess.PIPE, stdout=log)
        watcher.tick()
        watcher.tick()
        (start,) = self.events()
        self.assertEqual(start["event"], "start")
        self.assertTrue(start["command"].endswith("train.py"))
        self.assertEqual(start["log"], os.path.join(self.work, "out.log"))
        self.assertEqual(start["git"]["commit"], self.git("rev-parse", "HEAD").decode().strip())
        self.assertEqual(start["git"]["untracked"], ["new.py", "out.log"])
        with open(self.store.path("runs", start["run"], "diff.patch")) as file:
            self.assertIn("+print('loss=0.4'", file.read())
        self.assertEqual(os.stat(os.path.join(self.work, ".git", "index")).st_mtime_ns, index)
        child.communicate(b"")
        watcher.tick()
        end = self.events()[-1]
        self.assertEqual((end["event"], end["run"], end["exit_code"]), ("end", start["run"], None))
        self.assertEqual(end["log_tail"], ["loss=0.4"])

    def test_a_run_ends_when_all_its_processes_end(self):
        self.write("worker.py", "import time\ntime.sleep(30)\n")
        self.write("main.py", "import subprocess, sys\nsubprocess.Popen([sys.executable, 'worker.py'])\nsys.stdin.read()\n")
        child = self.spawn(sys.executable, "main.py", stdin=subprocess.PIPE)
        watcher = agent.Watcher(self.store)
        watcher.tick()
        worker = next(p for p in agent.my_processes(os.getuid()).values() if p["argv"][-1:] == ["worker.py"])
        child.communicate(b"")
        watcher.tick()
        watcher.tick()
        self.assertEqual([event["event"] for event in self.events()], ["start"])
        os.kill(worker["pid"], signal.SIGKILL)
        time.sleep(0.3)
        watcher.tick()
        self.assertEqual([event["event"] for event in self.events()], ["start", "end"])

    def test_notices_what_ended_while_the_watcher_was_off(self):
        self.write("train.py", "import sys\nsys.stdin.read()\n")
        child = self.spawn(sys.executable, "train.py", stdin=subprocess.PIPE)
        agent.Watcher(self.store).tick()
        agent.Watcher(self.store).tick()
        self.assertEqual(len(self.events()), 1)
        child.communicate(b"")
        agent.Watcher(self.store).tick()
        self.assertEqual([event["event"] for event in self.events()], ["start", "end"])

    def test_finds_the_log_behind_tee(self):
        self.write("train.py", "import sys\nprint('loss=0.5', flush=True)\nsys.stdin.read()\n")
        command = f"{sys.executable} train.py 2>&1 | tee run.txt"
        self.spawn("bash", "-c", command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL)
        agent.Watcher(self.store).tick()
        self.assertEqual(self.events()[0]["log"], os.path.join(self.work, "run.txt"))
        self.children[0].communicate(b"")

    def test_records_gpus_when_they_appear(self):
        self.write("train.py", "import sys\nsys.stdin.read()\n")
        child = self.spawn(sys.executable, "train.py", stdin=subprocess.PIPE)
        watcher = agent.Watcher(self.store)
        real = agent.gpu_use
        self.addCleanup(setattr, agent, "gpu_use", real)
        for used in ({}, {child.pid: ["g0"]}, {child.pid: ["g0"]}, {child.pid: ["g1"]}):
            agent.gpu_use = lambda pids, used=used: used
            watcher.tick()
        self.assertEqual([event.get("gpus") for event in self.events()], [None, ["g0"], ["g0", "g1"]])

    def test_run_helper_keeps_the_exit_code(self):
        self.write("fail.py", "import sys\nsys.stdin.read()\nsys.exit(3)\n")
        environment = {**os.environ, "PROCTOR_AGENT_HOME": self.store.home}
        child = self.spawn(
            sys.executable, SCRIPT, "run", "--", sys.executable, "fail.py", stdin=subprocess.PIPE, env=environment
        )
        watcher = agent.Watcher(self.store)
        watcher.tick()
        child.communicate(b"")
        self.assertEqual(child.returncode, 3)
        watcher.tick()
        start, end = self.events()
        self.assertTrue(start["command"].endswith("fail.py"))
        self.assertEqual(end["exit_code"], 3)

    def test_reads_only_my_processes(self):
        self.assertIsNone(agent.read_process(os.getpid(), os.getuid() + 1))
        uid = os.getuid()
        for pid in agent.my_processes(uid):
            if os.path.exists(f"/proc/{pid}"):
                self.assertEqual(os.stat(f"/proc/{pid}").st_uid, uid)

    def test_only_i_can_read_the_records(self):
        self.assertEqual(stat.S_IMODE(os.stat(self.store.home).st_mode), 0o700)

    def test_one_watcher_at_a_time(self):
        environment = {**os.environ, "PROCTOR_AGENT_HOME": self.store.home}
        self.spawn(sys.executable, SCRIPT, "watch", env=environment)
        second = subprocess.run([sys.executable, SCRIPT, "watch"], env=environment, capture_output=True, timeout=10)
        self.assertEqual(second.returncode, 1)


class Snapshot(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = folder.name
        self.git("init", "-q", "-b", "main")
        self.write("train.py", "lr = 1\n")
        self.write("old.py", "")
        self.git("add", ".")
        self.git("commit", "-qm", "first")

    def write(self, name, text):
        os.makedirs(os.path.dirname(os.path.join(self.root, name)), exist_ok=True)
        with open(os.path.join(self.root, name), "w") as file:
            file.write(text)

    def git(self, *args):
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        result = subprocess.run(["git", *identity, *args], cwd=self.root, check=True, capture_output=True, text=True)
        return result.stdout.strip()

    def test_commits_changes_without_touching_the_work(self):
        self.write("train.py", "lr = 2\n")
        self.git("add", "train.py")
        self.write("train.py", "lr = 3\n")
        self.write("sub/새 파일.py", "x = 1\n")
        os.unlink(os.path.join(self.root, "old.py"))
        before = (self.git("status", "--porcelain"), self.git("diff", "--cached"), self.git("rev-parse", "HEAD"))
        made = agent.snapshot(os.path.join(self.root, "sub"))
        self.assertEqual(made["ref"], "refs/heads/auto/main")
        self.assertEqual(self.git("show", "auto/main:train.py"), "lr = 3")
        self.assertEqual(self.git("-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", "auto/main").split("\n"), ["sub/새 파일.py", "train.py"])
        after = (self.git("status", "--porcelain"), self.git("diff", "--cached"), self.git("rev-parse", "HEAD"))
        self.assertEqual(after, before)
        self.assertIsNone(agent.snapshot(self.root)["commit"])

    def test_leaves_out_big_binary_and_secret_files(self):
        self.write("big.txt", "a" * (agent.MAX_SNAPSHOT_FILE_BYTES + 1))
        self.write("data.dat", "\0")
        self.write(".env", "A=1")
        self.write("key.py", "k = 'sk-" + "a" * 30 + "'")
        self.write("wandb/x.txt", "x")
        self.write("ok.py", "")
        made = agent.snapshot(self.root)
        self.assertEqual(set(made["skipped"]), {"big.txt", "data.dat", ".env", "key.py", "wandb/x.txt"})
        self.assertIn("ok.py", self.git("ls-tree", "-r", "--name-only", "auto/main"))
        self.assertNotIn("key.py", self.git("ls-tree", "-r", "--name-only", "auto/main"))

    def test_daily_only_after_the_hour_and_once(self):
        with tempfile.TemporaryDirectory() as home:
            store = agent.Store(home)
            day = agent.now_iso()[:10]
            self.write("train.py", "lr = 2\n")
            made = lambda: len(self.git("branch", "--list", "auto/*")) > 0
            at = lambda clock: datetime.datetime.fromisoformat(f"{day}T{clock}")
            agent.DailySnapshot(store, "23:30", ["/gone", self.root]).run_if_due(at("23:29"))
            self.assertFalse(made())
            agent.DailySnapshot(store, "23:30", ["/gone", self.root]).run_if_due(at("23:31"))
            self.assertTrue(made())
            tip = self.git("rev-parse", "auto/main")
            self.write("train.py", "lr = 3\n")
            agent.DailySnapshot(store, "23:30", ["/gone", self.root]).run_if_due(at("23:45"))
            self.assertEqual(self.git("rev-parse", "auto/main"), tip)

    def test_needs_the_repositories_named(self):
        command = [sys.executable, SCRIPT, "watch", "--once", "--snapshot-at", "23:30"]
        self.assertEqual(subprocess.run(command, capture_output=True).returncode, 2)

    def test_joins_new_commits(self):
        self.write("train.py", "lr = 2\n")
        first = agent.snapshot(self.root)["commit"]
        self.git("commit", "-qam", "second")
        self.write("train.py", "lr = 3\n")
        agent.snapshot(self.root)
        self.assertEqual(self.git("rev-list", "--parents", "-n1", "auto/main").split()[1:], [first, self.git("rev-parse", "HEAD")])


class Secrets(unittest.TestCase):
    def test_masks_values_but_keeps_names(self):
        for text, masked in [
            ("python t.py --api-key abcdef123", "python t.py --api-key [가림]"),
            ("python t.py --hf_token=abcdef123", "python t.py --hf_token=[가림]"),
            ("git https://me:pass@host/x", "git https://me:[가림]@host/x"),
            ("curl -H 'Authorization: Bearer abcdefghijklmnop'", "curl -H 'Authorization: Bearer [가림]'"),
            ("python t.py --lr 0.001 --tokenizer t5", "python t.py --lr 0.001 --tokenizer t5"),
        ]:
            self.assertEqual(agent.mask_secrets(text), masked)


class Log(unittest.TestCase):
    def test_metrics(self):
        with tempfile.NamedTemporaryFile() as file:
            file.write(b"2026-12-25 10:00:01 epoch 1: loss=1.0, eta: 0:12\r loss=0.25\n{'loss': 0.5, 'val/bleu': 3.1e-1}\ngrad: nan\nTest BLEU: 0.31.\n")
            file.flush()
            found = {metric.pop("name"): metric for metric in agent.log_metrics(file.name)}
        self.assertEqual(
            found,
            {
                "loss": {"last": "0.5", "min": 0.25, "max": 1.0, "count": 3},
                "val/bleu": {"last": "3.1e-1", "min": 0.31, "max": 0.31, "count": 1},
                "grad": {"last": "nan", "min": None, "max": None, "count": 1},
                "Test BLEU": {"last": "0.31", "min": 0.31, "max": 0.31, "count": 1},
            },
        )

    def test_metrics_written_with_a_space(self):
        with tempfile.NamedTemporaryFile() as file:
            file.write("x/methods.cpp:838.\n[f0] epoch 1: train loss 3.7097, dev loss 2.5, dev top-1 0.4127 (93초)\n 62%| 213/341 [00:42<00:23,  5.49it/s]\n".encode())
            file.flush()
            found = {metric["name"]: metric["last"] for metric in agent.log_metrics(file.name)}
        self.assertEqual(found, {"train loss": "3.7097", "dev loss": "2.5", "dev top-1": "0.4127"})

    def test_progress_bars_keep_their_last_state(self):
        with tempfile.NamedTemporaryFile() as file:
            file.write(b"start\n 10%\r 50%\r100%\ndone\n")
            file.flush()
            self.assertEqual(agent.log_tail(file.name), (["start", "100%", "done"], True))

    def test_a_private_key_in_a_log_is_masked_across_lines(self):
        with tempfile.NamedTemporaryFile() as file:
            file.write(b"start\n-----BEGIN PRIVATE KEY-----\nabcd\nefgh\n-----END PRIVATE KEY-----\ndone\n")
            file.flush()
            tail, _ = agent.log_tail(file.name)
        self.assertEqual((tail[0], tail[-1]), ("start", "done"))
        self.assertNotIn("abcd", "\n".join(tail))

    def test_short_logs_are_kept_whole(self):
        lines = [f"noise {number}  17.79/5.61 | +1.01[+0.35,+1.62]" for number in range(100)]
        with tempfile.NamedTemporaryFile() as file:
            file.write(("\x1b[1m" + "\n".join(lines) + "\x1b[0m\n").encode())
            file.flush()
            self.assertEqual(agent.log_tail(file.name), (lines, True))
            file.write(b"x" * agent.LOG_TAIL_BYTES + b"\nend\n")
            file.flush()
            tail, whole = agent.log_tail(file.name)
        self.assertEqual((tail[-1], whole), ("end", False))
        self.assertLessEqual(len(tail), agent.LOG_TAIL_LINES)


if __name__ == "__main__":
    unittest.main()
