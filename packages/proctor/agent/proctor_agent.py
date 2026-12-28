#!/usr/bin/env python3
"""proctor-agent: 이 컴퓨터에서 도는 내 실험을 기록한다 (docs/servers.md 4장 "감시 에이전트").

Python 표준 라이브러리만 쓴다 (서버에 Node가 없을 수 있다). 리눅스 전용 (/proc).
- 내 uid의 프로세스만 연다. 다른 사람 프로세스는 읽지도 적지도 않는다.
- 프로세스를 멈추거나 바꾸지 않는다. 쓰는 곳은 기록 폴더(기본 ~/.proctor-agent, 나만 읽음)와,
  snapshot을 부른 저장소의 refs/heads/auto/* 뿐이다.

  proctor_agent.py watch             5초마다 보고 시작·끝을 기록한다
  proctor_agent.py watch --snapshot-at 23:30 --snapshot <폴더>   매일 그 시각에 그 저장소의 snapshot도 (여럿이면 --snapshot을 되풀이)
  proctor_agent.py run -- <명령>     명령을 그대로 돌리고 종료 코드를 정확히 남긴다
  proctor_agent.py events [--from-day 2026-12-25]   기록을 한 줄에 하나씩 JSON으로 (첫 줄은 감시가 켜져 있는지)
  proctor_agent.py snapshot <폴더>   지금 상태를 refs/heads/auto/<브랜치>에 커밋 (push하지 않음)
  proctor_agent.py classify <명령>   이 명령을 실험으로 보는가
"""
import argparse
import datetime
import fcntl
import json
import math
import os
import re
import shlex
import signal
import subprocess
import sys
import tempfile
import time

VERSION = "0.1.0"
INTERVAL_SECONDS = 5
# 기록이 서버 디스크를 채우지 않게
MAX_DIFF_BYTES = 1024 * 1024
MAX_UNTRACKED = 200
LOG_TAIL_BYTES = 16 * 1024
LOG_TAIL_LINES = 30
MAX_METRIC_LOG_BYTES = 16 * 1024 * 1024
MAX_METRICS = 12


# ---- 실험인가 ----

LAUNCHERS = {"torchrun", "accelerate", "deepspeed", "sbatch"}
LAUNCHER_MODULES = {"torch.distributed.run", "torch.distributed.launch", "accelerate.commands.launch"}
# 편집기와 도구가 스스로 띄우는 Python
TOOL_PATHS = re.compile(r"\.vscode-server|\.cursor-server|\.vscode/|debugpy|site-packages|dist-packages|^/usr/|^/lib/|^/opt/")
PYTHON_OPTIONS_WITH_VALUE = {"-W", "-X", "--check-hash-based-pycs"}


def classify(argv, uses_gpu=False):
    """실험이면 종류(python·launcher·jupyter), 아니면 None. uses_gpu는 노트북 커널과 -m 모듈에만 본다."""
    if not argv:
        return None
    name = os.path.basename(argv[0])
    if name in LAUNCHERS:
        return "launcher"
    if not re.fullmatch(r"python[\d.]*", name):
        return None
    index = 1
    while index < len(argv) and argv[index].startswith("-"):
        option = argv[index]
        if option == "-c":
            return None
        if option == "-m":
            module = argv[index + 1] if index + 1 < len(argv) else ""
            if module in LAUNCHER_MODULES:
                return "launcher"
            if module.startswith("ipykernel"):
                return "jupyter" if uses_gpu else None
            return "python" if uses_gpu and module != "debugpy" else None
        index += 2 if option in PYTHON_OPTIONS_WITH_VALUE else 1
    if index >= len(argv):
        return None
    script = argv[index]
    # torchrun 등은 "python /env/bin/torchrun ..."로 돈다
    if os.path.basename(script) in LAUNCHERS:
        return "launcher"
    if not script.endswith(".py") or TOOL_PATHS.search(script):
        return None
    return None if os.path.basename(script) == os.path.basename(__file__) else "python"


# ---- 비밀 가리기 (src/work/secrets.ts와 같은 규칙) ----

MASK = "[가림]"
KEY_SHAPES = re.compile(
    r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}"
    r"|\bxox[abpsr]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}|\bhf_[A-Za-z0-9]{20,}"
    r"|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"
    r"|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"
)
SECRET_WORD = r"[A-Za-z0-9_-]*(?:key|token|secret|password|passwd|pwd|credential)[A-Za-z0-9_-]*"
NAMED_SECRET = re.compile(rf"""\b({SECRET_WORD}\s*[=:]\s*["']?)[^\s"']{{6,}}""", re.I)
FLAG_SECRET = re.compile(rf"""(\s--?{SECRET_WORD}\s+["']?)[^\s"'-][^\s"']{{5,}}""", re.I)
BEARER = re.compile(r"\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}")
URL_PASSWORD = re.compile(r"(\b[a-z][a-z0-9+.-]*://[^\s:/@]+:)[^\s@/]+@", re.I)


def mask_secrets(text):
    text = KEY_SHAPES.sub(MASK, text)
    text = FLAG_SECRET.sub(rf"\g<1>{MASK}", NAMED_SECRET.sub(rf"\g<1>{MASK}", text))
    text = BEARER.sub(rf"\g<1> {MASK}", text)
    return URL_PASSWORD.sub(rf"\g<1>{MASK}@", text)


# ---- 내 프로세스 ----

def boot_time():
    with open("/proc/stat") as file:
        for line in file:
            if line.startswith("btime "):
                return int(line.split()[1])
    raise RuntimeError("no btime in /proc/stat")


def read_process(pid, uid):
    """내 프로세스 하나. 남의 것이거나 그사이 끝났으면 None."""
    base = f"/proc/{pid}"
    try:
        # 주인을 먼저 본다: 남의 프로세스는 명령도 읽지 않는다
        if os.stat(base).st_uid != uid:
            return None
        with open(f"{base}/stat") as file:
            # 이름에 괄호·띄어쓰기가 있을 수 있어 마지막 괄호 뒤부터 나눈다
            fields = file.read().rpartition(")")[2].split()
        with open(f"{base}/cmdline", "rb") as file:
            argv = [part.decode("utf-8", "replace") for part in file.read().split(b"\0")]
    except OSError:
        return None
    if fields[0] == "Z":
        return None
    if argv and argv[-1] == "":
        argv.pop()
    return {"pid": pid, "ppid": int(fields[1]), "ticks": int(fields[19]), "argv": argv}


def my_processes(uid):
    found = (read_process(int(name), uid) for name in os.listdir("/proc") if name.isdigit())
    return {process["pid"]: process for process in found if process is not None}


def link(path):
    try:
        return os.readlink(path)
    except OSError:
        return None


def gpu_use(pids):
    """pid → 쓰는 GPU 목록. nvidia-smi 출력에서 내 pid가 아닌 줄은 바로 버린다."""
    command = ["nvidia-smi", "--query-compute-apps=pid,gpu_bus_id", "--format=csv,noheader"]
    try:
        output = subprocess.run(command, capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        return {}
    used = {}
    for line in output.splitlines():
        pid, _, gpu = (part.strip() for part in line.partition(","))
        if pid.isdigit() and int(pid) in pids:
            used.setdefault(int(pid), []).append(gpu)
    return used


def children_of(processes, root):
    """root와 그 아래 모든 프로세스의 pid."""
    below = {}
    for process in processes.values():
        below.setdefault(process["ppid"], []).append(process["pid"])
    found, queue = set(), [root]
    while queue:
        pid = queue.pop()
        if pid not in found:
            found.add(pid)
            queue.extend(below.get(pid, []))
    return found


# ---- 기록 폴더 ----

def agent_home():
    """PROCTOR_AGENT_HOME, 없으면 ~/.proctor-agent. 옛 이름(~/.glados-agent)으로 남긴 기록이 있으면 거기에 이어 쓴다."""
    now, old = (os.path.join(os.path.expanduser("~"), name) for name in (".proctor-agent", ".glados-agent"))
    return os.environ.get("PROCTOR_AGENT_HOME") or (old if os.path.isdir(old) else now)


def now_iso(seconds=None):
    moment = time.time() if seconds is None else seconds
    return datetime.datetime.fromtimestamp(moment).astimezone().isoformat(timespec="seconds")


class Store:
    """기록 폴더: events/<날짜>.jsonl, runs/<번호>/, state.json(도는 실험), exits/(run 도우미가 남긴 종료 코드)."""

    def __init__(self, home):
        self.home = home
        for folder in ("events", "runs", "exits"):
            os.makedirs(os.path.join(home, folder), mode=0o700, exist_ok=True)
        os.chmod(home, 0o700)

    def path(self, *parts):
        return os.path.join(self.home, *parts)

    def add_event(self, event):
        # 파일은 적은 날로 나눈다: 지난 날 파일은 더 바뀌지 않아, 가져가는 쪽이 마지막 날부터만 받으면 된다
        event = {**event, "recorded": now_iso()}
        with open(self.path("events", f"{event['recorded'][:10]}.jsonl"), "a", encoding="utf-8") as file:
            file.write(json.dumps(event, ensure_ascii=False) + "\n")

    def load_state(self):
        try:
            with open(self.path("state.json"), encoding="utf-8") as file:
                return json.load(file)
        except (FileNotFoundError, json.JSONDecodeError):
            return {}

    def save_state(self, state):
        temp = self.path("state.json.tmp")
        with open(temp, "w", encoding="utf-8") as file:
            json.dump(state, file, ensure_ascii=False)
        os.replace(temp, self.path("state.json"))

    def take_exit(self, key):
        """run 도우미가 남긴 종료 코드. 도우미로 돌리지 않았으면 None."""
        path = self.path("exits", key)
        if not os.path.exists(path):
            return None
        # 빈 파일이면 도우미가 막 적으려는 참이다. 한 번만 기다린다 (도우미가 죽었으면 모르는 것으로)
        for wait in (0, 0.5):
            time.sleep(wait)
            with open(path) as file:
                text = file.read()
            if text:
                break
        os.unlink(path)
        return int(text) if text else None


# ---- 시작할 때와 끝났을 때 남기는 것 ----

def git(cwd, *args):
    # --no-optional-locks: 돌고 있는 저장소의 index를 건드리지 않는다
    command = ["git", "--no-optional-locks", "-C", cwd, *args]
    try:
        result = subprocess.run(command, capture_output=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout if result.returncode == 0 else None


def git_state(cwd, folder):
    """실행 당시 커밋과, 커밋 안 한 변경(diff.patch). 저장소가 아니면 None."""
    commit = git(cwd, "rev-parse", "HEAD")
    if commit is None:
        return None
    # diff.external·textconv 설정이 다른 프로그램을 부르지 않게
    diff = git(cwd, "diff", "--no-ext-diff", "--no-textconv", "HEAD") or b""
    untracked = (git(cwd, "ls-files", "--others", "--exclude-standard") or b"").decode("utf-8", "replace").splitlines()
    if diff:
        with open(os.path.join(folder, "diff.patch"), "wb") as file:
            # 코드의 key = ... 까지 가리면 쓸 수 없는 diff가 되므로 키 모양만
            file.write(KEY_SHAPES.sub(MASK, diff[:MAX_DIFF_BYTES].decode("utf-8", "replace")).encode())
    return {
        "commit": commit.decode().strip(),
        "branch": (git(cwd, "rev-parse", "--abbrev-ref", "HEAD") or b"").decode().strip(),
        "diff_bytes": len(diff),
        "diff_cut": len(diff) > MAX_DIFF_BYTES,
        "untracked": untracked[:MAX_UNTRACKED],
    }


# 이름=숫자, 이름: 숫자, 'loss': 0.5, 그리고 소수일 때만 띄어 쓴 꼴(train loss 3.71). 이름은 앞 낱말까지 (train loss와 dev loss를 가르려고).
# 시각(eta: 0:12)과 날짜는 숫자 뒤에 : 나 -가 이어져 빠지고, 경고문의 파일:줄(x.cpp:838)은 이름이 확장자로 끝나 빠진다
METRIC = re.compile(
    r"(?<![\w./-])((?:[A-Za-z_][\w-]*[ ])?(?![\w./@-]*\.[a-z]+:\d)[A-Za-z_][\w./@-]*)"
    r"(?:[\"']?\s*[=:]\s*([-+]?(?:\d+(?:\.\d*)?(?:e[-+]?\d+)?|nan|inf))|[ ]([-+]?\d+\.\d+(?:e[-+]?\d+)?|nan|inf))"
    r"(?![\w:%-]|\.\d)",
    re.I,
)


def log_metrics(path):
    """로그에 나온 이름=숫자마다 마지막 값·범위·횟수. 마지막에 나온 이름부터 MAX_METRICS개.

    무엇이 진짜 지표인지, 높을수록 좋은지는 정하지 않는다 (이름 목록을 두지 않으려고).
    """
    found = {}
    try:
        with open(path, "rb") as file:
            size = file.seek(0, os.SEEK_END)
            file.seek(max(0, size - MAX_METRIC_LOG_BYTES))
            text = file.read().decode("utf-8", "replace")
    except OSError:
        return []
    for match in METRIC.finditer(mask_secrets(text)):
        name, last = match[1], match[2] or match[3]
        value = float(last)
        # 다시 넣어 "마지막에 나온 순서"로 둔다
        old = found.pop(name, {"min": None, "max": None, "count": 0})
        seen = [number for number in (old["min"], old["max"], value) if number is not None and math.isfinite(number)]
        found[name] = {"last": last, "min": min(seen, default=None), "max": max(seen, default=None), "count": old["count"] + 1}
    return [{"name": name, **metric} for name, metric in list(found.items())[-MAX_METRICS:]]


def find_log(pid, processes):
    """출력이 가는 파일. 파일로 바로 가거나(> out.log), 내 tee를 거치면(| tee out.log) 그 파일. 아니면 None."""
    for stream in (1, 2):
        output = link(f"/proc/{pid}/fd/{stream}")
        if output is None:
            continue
        if os.path.isfile(output):
            return output
        if not output.startswith("pipe:"):
            continue
        for other in processes.values():
            if os.path.basename(other["argv"][0] if other["argv"] else "") != "tee" or link(f"/proc/{other['pid']}/fd/0") != output:
                continue
            files = (link(f"/proc/{other['pid']}/fd/{number}") for number in range(3, 10))
            found = next((file for file in files if file is not None and os.path.isfile(file)), None)
            if found is not None:
                return found
    return None


# 터미널 색·굵게 표시
TERMINAL_STYLE = re.compile(r"\x1b\[[\d;]*m")


def log_tail(path):
    """(마지막 줄들, 그것이 로그 전체인가). 짧은 로그는 전체를 준다: 평가 결과는 짧게 표로 찍혀, 숫자만 뽑으면 이름이 틀린다."""
    try:
        with open(path, "rb") as file:
            size = file.seek(0, os.SEEK_END)
            file.seek(max(0, size - LOG_TAIL_BYTES))
            text = file.read().decode("utf-8", "replace")
    except OSError:
        return [], False
    # 진행 막대는 \r로 덮어쓰므로 줄마다 마지막 모습만
    whole = size <= LOG_TAIL_BYTES
    lines = text.rstrip().split("\n")
    shown = lines if whole else lines[-LOG_TAIL_LINES:]
    # 여러 줄에 걸친 비밀 키도 가려지게 합친 글에서 가린다
    text = "\n".join(TERMINAL_STYLE.sub("", line.rstrip().rsplit("\r", 1)[-1]) for line in shown)
    return mask_secrets(text).split("\n"), whole


class Watcher:
    """한 번 볼 때마다(tick) 새로 시작한 실험과 끝난 실험을 기록한다."""

    def __init__(self, store):
        self.store = store
        self.uid = os.getuid()
        self.boot = boot_time()
        self.hertz = os.sysconf("SC_CLK_TCK")
        # 도는 실험: "pid-ticks" → 기록. members는 그 실험에 딸린 프로세스.
        # 본 프로세스가 먼저 끝나고 학습만 뒤에서 계속 돌 수 있어, 딸린 것까지 모두 끝나야 끝으로 본다
        self.running = store.load_state()

    def key(self, process):
        # 재부팅하면 pid와 ticks가 다시 나올 수 있어 켜진 시각까지. btime은 1초쯤 흔들려 분으로 자른다
        return f"{self.boot // 60}-{process['pid']}-{process['ticks']}"

    def tick(self):
        processes = my_processes(self.uid)
        gpus = gpu_use(set(processes))
        keys = {self.key(process): process for process in processes.values()}
        changed = False
        for key in [key for key, run in self.running.items() if keys.keys().isdisjoint(run["members"])]:
            self.finish(key, self.running.pop(key))
            changed = True
        known = {member for run in self.running.values() for member in run["members"]}
        for key, process in sorted(keys.items(), key=lambda item: item[1]["ticks"]):
            if key in known or classify(process["argv"], process["pid"] in gpus) is None:
                continue
            if self.has_ancestor_in(known, process, processes):
                continue
            self.running[key] = self.start(key, process, processes)
            known.add(key)
            changed = True
        for run in self.running.values():
            alive = [keys[member]["pid"] for member in run["members"] if member in keys]
            pids = {pid for root in alive for pid in children_of(processes, root)}
            members = {self.key(processes[pid]) for pid in pids}
            used = {gpu for pid in pids for gpu in gpus.get(pid, [])}
            # GPU는 시작하고 한참 뒤에 잡히므로 볼 때마다 더한다
            if not members <= set(run["members"]) or not used <= set(run["gpus"]):
                run["members"] = sorted(members | set(run["members"]))
                if not used <= set(run["gpus"]):
                    run["gpus"] = sorted(used | set(run["gpus"]))
                    self.store.add_event({"event": "gpus", "run": run["run"], "at": now_iso(), "gpus": run["gpus"]})
                changed = True
        if changed:
            self.store.save_state(self.running)

    def has_ancestor_in(self, members, process, processes):
        parent = processes.get(process["ppid"])
        while parent is not None:
            if self.key(parent) in members:
                return True
            parent = processes.get(parent["ppid"])
        return False

    def start(self, key, process, processes):
        started = self.boot + process["ticks"] / self.hertz
        run_id = f"{datetime.datetime.fromtimestamp(started):%Y%m%d-%H%M%S}-{process['pid']}"
        folder = self.store.path("runs", run_id)
        os.makedirs(folder, mode=0o700, exist_ok=True)
        cwd = link(f"/proc/{process['pid']}/cwd")
        event = {
            "event": "start",
            "run": run_id,
            "at": now_iso(started),
            "command": mask_secrets(shlex.join(process["argv"])),
            "cwd": cwd,
            "home": os.path.expanduser("~"),
            "log": find_log(process["pid"], processes),
            "git": None if cwd is None else git_state(cwd, folder),
        }
        self.store.add_event(event)
        return {"run": run_id, "started": started, "log": event["log"], "members": [key], "gpus": []}

    def finish(self, key, run):
        tail, whole = ([], False) if run["log"] is None else log_tail(run["log"])
        self.store.add_event(
            {
                "event": "end",
                "run": run["run"],
                # 끝난 때를 정확히는 모른다: 없어진 것을 알아챈 시각 (감시가 꺼져 있었으면 늦다)
                "at": now_iso(),
                "seconds": round(time.time() - run["started"]),
                "gpus": run["gpus"],
                # run 도우미로 돌렸을 때만 안다. 로그로 추측한 것과 섞지 않는다
                "exit_code": self.store.take_exit(key.split("-", 1)[1]),
                "log_tail": tail,
                "log_whole": whole,
                "metrics": [] if run["log"] is None else log_metrics(run["log"]),
            }
        )


# ---- 스냅샷 ----

MAX_SNAPSHOT_FILE_BYTES = 5 * 1024 * 1024
SKIPPED_FOLDERS = {"wandb", "outputs", "checkpoints", "node_modules", "__pycache__"}
SKIPPED_NAMES = re.compile(r"\.(log|pt|pth|ckpt|safetensors|bin|npy|npz|h5|pkl|pem|key)$|^\.env|^id_(rsa|ed25519|ecdsa)", re.I)


def skip_reason(root, path):
    """스냅샷에 넣지 않을 까닭. 넣어도 되면 None. 나중에 밖으로 push할 수 있으므로 비밀이 든 파일도 뺀다."""
    full = os.path.join(root, path)
    if SKIPPED_FOLDERS & set(path.split("/")[:-1]) or SKIPPED_NAMES.search(os.path.basename(path)):
        return "name"
    if os.path.islink(full) or not os.path.exists(full):
        return None
    if not os.path.isfile(full):
        return "not a file"
    if os.path.getsize(full) > MAX_SNAPSHOT_FILE_BYTES:
        return "over 5 MB"
    with open(full, "rb") as file:
        content = file.read()
    if b"\0" in content[:8192]:
        return "binary"
    return "secret" if KEY_SHAPES.search(content.decode("utf-8", "replace")) else None


def snapshot(folder):
    """커밋 안 한 변경까지 refs/heads/auto/<브랜치>에 커밋한다. 작업 트리·index·지금 브랜치는 건드리지 않는다."""

    def run(*args, stdin=None, env=None):
        command = ["git", "--no-optional-locks", "-C", root, *args]
        result = subprocess.run(command, input=stdin, capture_output=True, env={**os.environ, **(env or {})})
        if result.returncode != 0:
            raise RuntimeError(f"git {args[0]}: {result.stderr.decode('utf-8', 'replace').strip()}")
        return result.stdout

    root = folder
    root = os.fsdecode(run("rev-parse", "--show-toplevel")).rstrip("\n")
    head = run("rev-parse", "HEAD").decode().strip()
    branch = run("rev-parse", "--abbrev-ref", "HEAD").decode().strip()
    ref = f"refs/heads/auto/{'detached' if branch == 'HEAD' else branch}"
    listed = run("diff", "--name-only", "--no-ext-diff", "-z", "HEAD") + run("ls-files", "-o", "--exclude-standard", "-z")
    paths = sorted({os.fsdecode(path) for path in listed.split(b"\0") if path})
    skipped = {path: reason for path in paths if (reason := skip_reason(root, path)) is not None}
    with tempfile.TemporaryDirectory() as temp:
        env = {"GIT_INDEX_FILE": os.path.join(temp, "index")}
        run("read-tree", "HEAD", env=env)
        chosen = b"".join(os.fsencode(path) + b"\0" for path in paths if path not in skipped)
        run("update-index", "--add", "--remove", "-z", "--stdin", stdin=chosen, env=env)
        tree = run("write-tree", env=env).decode().strip()
    old = (git(root, "rev-parse", "--verify", "--quiet", ref) or b"").decode().strip()
    last = old or head
    result = {"ref": ref, "skipped": skipped}
    if tree == run("rev-parse", f"{last}^{{tree}}").decode().strip():
        return {**result, "commit": None}
    parents = [last]
    # 그사이 연구원님이 커밋했으면 그 커밋도 부모로 이어 둔다
    if git(root, "merge-base", "--is-ancestor", head, last) is None:
        parents.append(head)
    who = {f"GIT_{role}_{part}": value for role in ("AUTHOR", "COMMITTER") for part, value in (("NAME", "proctor-agent"), ("EMAIL", "proctor-agent@localhost"))}
    commit = run("commit-tree", tree, *(word for parent in parents for word in ("-p", parent)), "-m", f"Snapshot {now_iso()}", env=who)
    commit = commit.decode().strip()
    # 옛 값을 함께 주어, 그사이 다른 것이 바꿨으면 덮어쓰지 않고 실패한다
    run("update-ref", ref, commit, old or "0" * len(commit))
    return {**result, "commit": commit}


def snapshot_all(store, folders):
    """적어 준 저장소마다 snapshot. 하나가 실패해도 나머지는 한다."""
    for folder in folders:
        try:
            made = snapshot(folder)
        except (RuntimeError, OSError) as error:
            made = {"error": str(error)}
        store.add_event({"event": "snapshot", "run": "", "at": now_iso(), "repo": folder, **made})


class DailySnapshot:
    """정한 시각이 지나면 하루 한 번. 감시를 껐다 켜도 같은 날 두 번 하지 않는다.

    적어 준 저장소에만 한다. 12-25에는 그날 실험을 돌린 저장소 모두에 했는데, 시험 중에 돌고 있던 다른 저장소에도 브랜치가 생겼다.
    """

    def __init__(self, store, clock, folders):
        self.store = store
        self.folders = folders
        self.clock = clock

    def run_if_due(self, now):
        day = now.strftime("%Y-%m-%d")
        if now.strftime("%H:%M") < self.clock:
            return
        path = self.store.path("last-snapshot")
        if os.path.exists(path):
            with open(path) as file:
                if file.read() == day:
                    return
        with open(path, "w") as file:
            file.write(day)
        snapshot_all(self.store, self.folders)


# ---- 명령 ----

def command_watch(store, once, snapshot_at, snapshot_folders):
    lock = open(store.path("watch.lock"), "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("proctor-agent is already watching", file=sys.stderr)
        return 1
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    watcher = Watcher(store)
    daily = None if snapshot_at is None else DailySnapshot(store, snapshot_at, snapshot_folders)
    while True:
        try:
            watcher.tick()
            if daily is not None:
                daily.run_if_due(datetime.datetime.now())
        except OSError as error:
            # 디스크가 잠깐 찬 것 등으로 감시가 멈추지 않게
            print(f"proctor-agent: {error}", file=sys.stderr, flush=True)
        if once:
            return 0
        time.sleep(INTERVAL_SECONDS)


def command_run(store, argv):
    # 터미널의 Ctrl+C는 자식도 받는다. 도우미는 남아서 종료 코드를 적는다
    signal.signal(signal.SIGINT, lambda *_: None)
    try:
        child = subprocess.Popen(argv)
    except OSError as error:
        print(f"proctor-agent: {error}", file=sys.stderr)
        return 127
    signal.signal(signal.SIGTERM, lambda *_: child.terminate())
    process = read_process(child.pid, os.getuid())
    if process is None:
        # 읽기도 전에 끝났다: 감시도 보지 못했으므로 남길 곳이 없다
        code = child.wait()
        return 128 - code if code < 0 else code
    # 감시가 끝난 것을 먼저 알아채도 "종료 코드가 곧 온다"는 것을 알게 빈 파일부터
    with open(store.path("exits", f"{process['pid']}-{process['ticks']}"), "w") as file:
        code = child.wait()
        code = 128 - code if code < 0 else code
        file.write(str(code))
    return code


def is_watching(store):
    with open(store.path("watch.lock"), "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
    return False


def command_events(store, from_day):
    print(json.dumps({"event": "agent", "version": VERSION, "watching": is_watching(store)}))
    for name in sorted(os.listdir(store.path("events"))):
        if name >= (from_day or ""):
            with open(store.path("events", name), encoding="utf-8") as file:
                sys.stdout.write(file.read())
    return 0


def main(argv):
    parser = argparse.ArgumentParser(prog="proctor-agent", description="Record my experiments on this computer.")
    parser.add_argument("--version", action="version", version=VERSION)
    commands = parser.add_subparsers(dest="command", required=True)
    watch = commands.add_parser("watch")
    watch.add_argument("--once", action="store_true")
    watch.add_argument("--snapshot-at", metavar="HH:MM")
    watch.add_argument("--snapshot", metavar="FOLDER", action="append", default=[])
    commands.add_parser("events").add_argument("--from-day")
    commands.add_parser("snapshot").add_argument("folder")
    for name in ("run", "classify"):
        commands.add_parser(name).add_argument("argv", nargs=argparse.REMAINDER)
    options = parser.parse_args(argv)
    rest = getattr(options, "argv", [])
    rest = rest[1:] if rest[:1] == ["--"] else rest
    if options.command in ("run", "classify") and not rest:
        parser.error("a command is needed")
    if options.command == "watch" and options.snapshot_at and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", options.snapshot_at):
        parser.error("--snapshot-at needs HH:MM")
    if options.command == "watch" and bool(options.snapshot_at) != bool(options.snapshot):
        parser.error("--snapshot-at and --snapshot go together")
    if options.command == "classify":
        words = shlex.split(rest[0]) if len(rest) == 1 else rest
        print(classify(words) or "not an experiment")
        return 0
    if options.command == "snapshot":
        print(json.dumps(snapshot(options.folder), ensure_ascii=False))
        return 0
    store = Store(agent_home())
    if options.command == "watch":
        return command_watch(store, options.once, options.snapshot_at, options.snapshot)
    if options.command == "run":
        return command_run(store, rest)
    return command_events(store, options.from_day)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
