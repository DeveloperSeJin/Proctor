# 공유 GPU 서버와 감시 에이전트

갱신 2026-11-28 (옛 `shared-servers.md`) · **결정: v0 규칙 전부 유지, 모델이 아니라 코드로 막는다** (다른 사람이 걸린 일이라 "이 컴퓨터의 모든 권한"과 별개). **11-28 바뀜: 감시 에이전트(proctor-agent, Research PM의 rpm-agent를 옮김)를 서버에 상주시킨다** (4장 "감시 에이전트")
출처: v0 문서(인수인계 6장·M4·M5·M5.1~5.3.1, v0 브리프 6장, 11-13에 지움), Research PM(`record.md`). 아래 "v0에서 만든 동작"은 Pi 위에서 다시 만들 요구다. v0 코드는 `C:\Users\User\code\glados\src\glados\`의 `hands/remote.py`·`hands/runner.py`·`safety/fair.py`·`hands/memest.py`·`hands/metrics.py`

## 1. 서버

- 여러 명이 같이 쓰는 GPU 서버, 팀 규칙 없음 → Proctor 기본값을 지킨다
- 서버: **gpu1, gpu2** (문서에서만 쓰는 이름. 진짜 별칭은 `~/.ssh/config`와 환경 변수에) (v0 설정 `C:\Users\User\code\.glados\servers.toml`). 접속 정보는 `~/.ssh/config` 그대로, 키는 ssh-agent에만. Proctor는 비밀번호를 치지 않는다 (Research PM도 BatchMode로 비밀번호를 묻지 않음)
- 연구실 밖에서는 VPN이 필요할 수 있음. 서버에 공개 키 등록이 필요했음 (11-11: 키 로그인 실패 → ssh-keygen → authorized_keys → ssh-agent)
- 서버마다 `<작업 폴더>`와 프로젝트 폴더 `<작업 폴더>/code/` (v0 `projects = "code"`)
- 작업 이름 규칙을 동료에게 미리 알림
- 연구원님은 서버에서 VS Code(Remote-SSH)나 아이패드 VS Code Remote Tunnel로도 직접 실험을 돌린다 → 감시 에이전트가 이것도 기록

## 2. 기본값

| 항목 | 기본값 | 넘으면 |
|---|---|---|
| 빈 GPU 판정 | 다른 사람 프로세스 없음 + 메모리 1GB 미만 + 사용률 5% 미만이 **Proctor가 직접 본 시간으로** 5분 이상 | 대기 (확인되면 자동 시작) |
| 필요 메모리를 알 때 | 남은 메모리(전체 − 사용 중)가 필요량 + 여유(10%, 최소 2GB)를 5분 내내 넘으면 (5분 중 가장 적었던 값 기준). 다른 사람이 쓰는 GPU에도 올라감 — 혼자 쓰는 GPU·많이 남은 GPU 먼저, 같이 쓰면 경고 | 대기 |
| 동시 사용 GPU | 평일 09~19시 1장, 그 외 2장 | 승인 |
| 실험 1개 최대 실행 시간 | 시작이 평일 낮이면 4시간, 아니면 12시간 | 결정 요청 (Proctor가 스스로 멈추지 않음) |
| 하루 GPU 시간 예산 | 서버당 12 GPU시간 | 승인 |
| CPU 작업 | `nice 10`, 워커는 전체 코어의 25% 이하 (25%는 강제 못 함, nice만) | 자동 조정 |
| 디스크 | 작업 폴더가 있는 파일 시스템 90%에서 경고 (원래 안: 내 폴더 200GB·쿼터 80%) | 승인 |
| 체크포인트 보관 | 가장 좋은 것 + 마지막 것 | 나머지 삭제는 승인 |

- 공휴일은 모름 (평일·주말만)

## 3. 늘 지키는 것 (코드로 막음)

| 규칙 | 판정 |
|---|---|
| sudo·su·doas·pkexec, 전역 설치 | 차단 |
| kill·pkill·reboot·shutdown·systemctl·renice, `tmux kill-session` | 차단 (내 실행 멈추기는 정해진 도구로만) |
| 다른 사람 폴더(`/home/남`, `~남`, `/root`) 읽기·쓰기 (실행 폴더 포함) | 차단 |
| 다른 사람 프로세스 정보 | 개수만. 이름·명령·pid를 보여 주지도 기록하지도 않음 (그냥 `nvidia-smi`는 다른 사람 프로세스를 보여 줘서 `--query-gpu`·`--query-compute-apps` + 주인이 나인지만) |
| 지우기·옮기기·덮어쓰기(rm·mv·dd·truncate·chmod·`>`·git reset/clean/push/checkout) | 매번 승인 (되돌릴 수 없음). 예외: 매일 스냅샷 push(`auto/<브랜치>`에만)는 설정에서 켜면 허락 (11-28) |
| 백그라운드로 띄우기(nohup·setsid·screen·at·`&`·tmux new) | 매번 승인, 학습은 정해진 실행 도구로. 예외: 감시 에이전트는 설치 때 한 번 허락 (11-28) |
| 실행 시작 | 매번 승인 (확인 상자: "이 명령어가 맞습니까? 맞으면 서버에서 실행합니다"). 11-28: 실험 계획에 든 실행은 계획 승인 때 한 번에, 실제 명령이 계획과 다르면 다시 (`experiment.md` 8장) |
| 서버 밖으로 데이터 내보내기, 브랜치 병합 | 승인 |
| 로그 읽기 경로가 내 홈·작업 폴더 밖 (심볼릭 링크로 나가는 것 포함) | 차단 |
| 셸 설정·crontab 고치기 | 승인. 감시 에이전트 설치 때의 PATH 한 줄(`.bashrc`·`.zshrc`)과 `crontab @reboot` 한 줄은 설치 때 한 번 허락 (11-28) |

**12-25 만든 것** (`packages/proctor/src/servers/rules.ts`, 서버에는 접속하지 않고 시험만): 위 표의 "차단"을 `PROCTOR_SHARED_SERVERS`의 서버로 가는 ssh·scp·sftp·rsync 명령 글에서 막음. 나머지 명령은 모두 매번 승인
- 내 홈은 `~/`로만 씀: `/home/<이름>`은 내 것인지 알 수 없어 모두 막음
- `nvidia-smi`는 `--query-gpu`만 허용. `--query-compute-apps`는 다른 사람 pid가 보여, 주인을 가리는 도구가 생길 때까지 막음
- 한계: 명령 글만 봄. 별칭 대신 IP를 쓰거나 스크립트 파일 안에 숨은 명령은 알 수 없음 (스크립트를 보내는 것은 승인을 물음)
- **12-28: 서버 안에서 도는 Claude에도** (`judgeOnServer`). 웹에서 서버 세션에 말을 보내면 그 Claude가 쓰는 도구 하나하나에 같은 "차단"을 적용. 홈 안을 읽기만 하는 명령(`ls`, `git status` 등 하나짜리)과 읽기 도구는 묻지 않고, 나머지는 서버의 Claude 설정과 상관없이 매번 승인. 여기서는 내 홈 경로를 알므로 `/home/<나>`는 허용
  - 한계: 심볼릭 링크로 홈을 나가는 것과 스크립트 안의 명령은 모름. 연구원님이 서버에서 직접 켜 둔 Claude에는 걸리지 않음. 켜져 있는 세션에 웹에서 말을 보낼 때도 마찬가지라, 보내기 전 카드에 그렇게 적음
- 2장 한도(`src/servers/limits.ts`): 감시 기록에서 동시 GPU 수, 실행 시간, 하루 GPU시간이 넘으면 오늘 화면에 알림. 멈추지 않음. 빈 GPU 판정·필요 메모리·대기 줄은 Proctor가 실험을 띄울 때의 규칙이라 만들지 않음 (11-30 역할 바뀜)

## 4. v0에서 만든 동작 (다시 만들 요구)

**연결**
- 서버마다 연결 하나 유지(keepalive 30초, 끊기면 한 번 다시). 모르는 서버 키는 받지 않음 (Research PM은 `StrictHostKeyChecking=accept-new` — Proctor는 v0대로 받지 않음, 처음 한 번은 연구원님이 `ssh <별칭>`)
- 오류는 고칠 것을 적어 돌려줌: 서버 키 없음 → 터미널에서 `ssh <별칭>` 한 번 / 키 로그인 실패 → ssh-add·IdentityFile / 연결 안 됨 → VPN / 시간 초과
- ~~서버에 상주 프로그램을 두지 않는다 (11-11)~~ → **11-28: 감시 에이전트를 상주시킨다.** Proctor가 꺼진 동안 일은 다시 켜면 따라잡는다는 원칙은 그대로. Pi의 `packages/env`(SSH로 데몬을 띄움)는 여전히 참고만

**감시 에이전트 (11-28, Research PM의 rpm-agent v2.0.0을 옮김)**
- 서버에 Python 표준 라이브러리 스크립트 하나(+ `run` 도우미). 서버에 Node가 없을 수 있어 Python 그대로
- 5초마다 `/proc`에서 **내 uid 프로세스만** 보고 실험(`python *.py`, torchrun, accelerate, deepspeed, sbatch, GPU 쓰는 Jupyter 커널)을 찾음. VS Code 서버·언어 서버·debugpy는 뺌. GPU는 `nvidia-smi --query-compute-apps`의 pid를 내 프로세스와 맞춰 보는 데만 씀 (다른 사람 pid는 기록하지 않음)
- 시작 기록: 시각·cwd·로그 파일·GPU·git(커밋, 커밋 안 한 변경 diff). 끝 기록: 로그 끝·지표, 종료 코드(정확하게는 `run` 도우미로, 아니면 로그로 추측)
- 쓰는 곳: 내 홈의 에이전트 폴더(기록), 각 저장소의 `refs/heads/auto/*`(스냅샷). 작업 트리·인덱스·지금 브랜치는 건드리지 않음
- Proctor가 켜져 있는 컴퓨터가 10분마다 SSH 한 번으로 기록을 가져가고, 감시가 꺼져 있으면 켬. 재부팅 뒤에는 `crontab @reboot`
- 매일 정한 시각(Research PM 기본 23:30): 볼트에 그날 실험 기록(빠른 모델 요약), 스냅샷 커밋을 `auto/<브랜치>`에 push (설정에서 켰을 때만, 화면에 늘 표시). 스냅샷은 임시 `GIT_INDEX_FILE` + `commit-tree`로 만들어 작업 트리·현재 브랜치를 건드리지 않음. 5MB 넘는 파일·바이너리·체크포인트·로그·`wandb/ outputs/ checkpoints/`는 뺌
- 접속: Research PM은 전용 SSH 키(`data/ssh/`)를 만들어 썼음. Proctor는 v0대로 `~/.ssh/config` + ssh-agent의 키를 씀
- 정할 것: 이름·폴더(`~/.rpm` → Proctor 이름), v0 실행 기록 폴더(`<작업 폴더>/.glados/runs/EXP-NN/`)와 합치기, 이미 설치된 rpm-agent에서 넘어오기(`VERSION` 비교로 업데이트하던 방식)
- 한계: 5초보다 짧게 끝난 실행은 놓칠 수 있음
- **12-25 첫 판:** `packages/proctor/agent/proctor_agent.py`. rpm-agent 원본 없이 위 요구만 보고 새로 씀. **서버에는 설치하지 않음, WSL에서만 시험**
  - 됨: 내 uid 프로세스에서 실험 찾기, 시작(cwd·로그·git diff)·끝(로그 끝·걸린 시간) 기록, `run` 도우미 종료 코드, 비밀 가리기, 감시가 꺼진 동안 끝난 실행 따라잡기, 같은 PC·WSL 기록을 하루 작업 기록에 넣기
  - 딸린 프로세스까지 모두 끝나야 끝으로 봄. 종료 코드를 모르면 로그로 추측하지 않고 모른다고 적음
  - 임시로 정함: 폴더 `~/.proctor-agent` (Proctor 설정 `~/.proctor`와 안 섞이게, `PROCTOR_AGENT_HOME`으로 바꿈)
  - SSH로 가져오기: `PROCTOR_AGENT_SERVERS`에 적은 서버만, 작업을 모을 때마다(켤 때·23:50·버튼·말로)와 10분마다. `PROCTOR_SHARED_SERVERS`(규칙)만 적으면 접속하지 않음. `_project.md`의 `code: [gpu1:~/폴더]`로 프로젝트에 묶음. **가짜 ssh로만 시험**
  - 12-28: 같은 때에 그 서버의 내 Claude Code·Codex 세션 기록도 가져옴. 읽기만, 최근 31일, 늘어난 부분만. 웹에서 에이전트 칸(오늘 화면에도 있음)을 보고 있는 동안은 세션과 실행 기록을 1분마다 (접속하지 못하면 10분 뒤). 서버에는 아무것도 쓰거나 설치하지 않고, 기록 원본은 이 컴퓨터의 `~/.proctor/servers/<별칭>/home`에 남음
  - 스냅샷: `snapshot <폴더>`를 부르면 `auto/<브랜치>`에 커밋. 5MB 넘는 것·바이너리·로그·체크포인트에 더해 `.env`·키가 든 파일도 뺌. push는 만들지 않음. `watch --snapshot-at 23:30 --snapshot <폴더>`로 켜면 매일, 적어 준 저장소에만 (기본 꺼짐)
  - 지표: 끝날 때 로그에서 `이름=숫자`를 코드로 모두 찾아 마지막 값·범위·횟수를 적음 (로그 끝 16MB, 마지막에 나온 12개). 무엇이 진짜 지표인지·높을수록 좋은지는 정하지 않음. 긴 로그에만 씀
  - 12-25 진짜 실험에서 본 것 (WSL, RTX 4090): 실험 찾기·GPU·git·로그 끝은 맞음. 지표는 틀렸음: `train loss 3.7097, dev top-1 0.4127`처럼 =나 :가 없는 꼴을 놓치고, 경고문의 `...cpp:838`을 지표로 적음 → 규칙을 고쳐 진짜 로그 8개로 확인. 표로 찍는 점수는 이름이 줄 머리에 따로 있어 틀림 (`BLEU-1 +0.60`이 점수가 아니라 차이값)
  - 짧은 로그(16KB까지)는 숫자를 뽑지 않고 **전체를 글자 그대로** 작업 기록에 접어 넣음 (12-26). 진짜 평가 로그 7개로 만든 기록에 qwen3.5:4b로 점수를 물음: 숫자만 뽑은 기록 0/6 → 전체를 넣은 기록 5/6. 모델이 패턴을 고르는 방식(`experiment.md` 4장)은 필요하지 않아 만들지 않음. 16KB가 넘는 표 로그는 지금도 숫자만
  - 로그 자리: `> out.log`와 `| tee out.log`
  - 오늘 화면 "돌고 있는 것"에 끝나지 않은 실행을 보임. 진행 막대는 없음
  - **12-27: WSL에서 켬** (연구원님 결정). `~/.glados-agent/glados_agent.py`(옛 이름 그대로)에 복사해 `watch`로 돌림, 스냅샷 없음. WSL의 crontab `@reboot`로 자동으로 켬. cron의 PATH에는 WSL의 `nvidia-smi`(`/usr/lib/wsl/lib`)가 없어 GPU가 조용히 빠지므로 그 줄에 PATH를 적음. 저장소의 에이전트를 고치면 다시 복사하고 껐다 켜야 함
  - 아직: 공유 서버 설치, 꺼진 감시 켜기, 스냅샷 push
- **12-27: gpu2의 옛 기록을 읽음** (연구원님 결정: 서버는 그대로, 설치 없음). 옛 감시 rpm-agent 2.0.0이 `crontab @reboot`로 지금도 돌고 있어서, Proctor가 SSH로 `~/.rpm/events/*.jsonl`을 읽어 같은 모양으로 바꿈 (`packages/proctor/src/servers/rpm-agent.ts`)
  - 12-27에 켬 (Windows 사용자 환경 변수와 볼트). 켜는 법: `PROCTOR_AGENT_SERVERS=gpu2`(기록 읽기), `PROCTOR_SHARED_SERVERS=gpu2`(규칙), `_project.md`의 `code:`에 `gpu2:~/폴더`
  - 진짜 기록으로 확인: 11-03~12-23의 실행 388개를 0.5초에 읽음. GPU는 193개, git 커밋은 341개에 있음
  - 옮기지 않는 것: 종료 코드(387개 모두 로그로 짐작한 값, 60%에서 끊긴 학습도 0으로 적힘)와 지표(이름이 잘림). 대신 로그 끝 25줄을 글자 그대로, 이어진 진행 막대는 마지막 것만
  - 두 감시를 같은 서버에서 함께 켜면 같은 실험이 두 번 적힘. 새 감시로 바꿀 때는 옛 것을 끄고 바꿈
  - 저절로 모으는 것은 지난 30일. 더 앞의 날은 "11월 18일 작업 정리해"처럼 날짜로 부름

**실행 (`remote.run`)**
- 승인을 묻기 전에 GPU·실행 폴더·tmux·git·디스크를 읽어 **실행 카드**를 만듦: EXP-NN · 서버 · GPU(바로/확인되면 자동 시작) · 명령 · 폴더 · 커밋·커밋 안 된 파일 수 · tmux 세션과 `tmux attach -r -t` · 규칙(동시 한도·오늘 GPU시간·최대 시간·nice) · 메모리 추정 · 경고
- 시작할 수 없는 일(tmux 없음, 폴더 없음, 없는 GPU 번호)은 묻지 않고 오류
- 서버 기록 폴더 `<작업 폴더>/.glados/runs/EXP-NN/`: command.sh, run.sh, glados.json, git이면 commit·branch·status·**diff.patch**·untracked 목록
- tmux 세션 `proctor-<사용자>-<실험ID>`, 연구원님 로그인 셸에서 `exec bash run.sh` (.bashrc·conda 그대로)
- run.sh: `CUDA_DEVICE_ORDER=PCI_BUS_ID`(nvidia-smi 번호와 같게), `CUDA_VISIBLE_DEVICES`, `PYTHONUNBUFFERED=1`, `nice 10`, conda hook, `tee -a output.log`, 끝나면 종료 코드·시각 파일, Ctrl+C는 trap으로 종료 코드 130
- 실험 번호는 이 컴퓨터 기록 + 서버 폴더를 보고 다음 번호 (연구실·집 컴퓨터가 같은 서버를 써도 안 겹치게)
- 빈 GPU가 아직 확인되지 않으면 대기 줄 → 1분마다 보고 비면 시작 + 알림 (Proctor가 켜져 있는 동안만). 막 시작한 내 실행의 GPU는 10분 동안 다른 실행에 안 줌

**필요 메모리**
- 순서: 연구원님이 말한 값 > 같은 폴더·같은 명령을 돌린 실행에서 잰 최대 > 코드로 추정 > 모르면 빈 GPU만
- 코드로 추정: 명령의 .py·.sh와 같은 폴더 .py에서 관련 줄(argparse, 모델·배치·정밀도·옵티마이저·LoRA·길이)을 모아 모델이 사실을 채우고 공식이 계산 (전체 학습 Adam 16바이트/파라미터, bf16 12, LoRA는 얼린 가중치 + 1% 학습 상태, 활성값 34·b·s·h·L(체크포인트면 4), ×1.1 + 1.5GB)
- 감시가 1분마다 내 프로세스의 GPU 메모리를 재 다음에 씀 (11-28: 감시 에이전트 기록으로 대신할 수 있음)

**감시**
- 끝남/실패(종료 코드, 마지막 줄, "꺼진 동안 끝남"), 사라짐(세션·pid 둘 다 없음, 시작 45초 유예), 손실 NaN·inf(`loss=nan`, `'loss': nan`, `val_loss=-inf`), 최대 실행 시간, 하루 예산, 디스크 90%(30분마다), 연결 안 됨 → 알림은 한 번씩
- NaN·시간 초과는 결정 요청. 멈출지는 연구원님
- 알림: 화면 + OS 알림 (Windows 토스트, macOS osascript, 리눅스 notify-send)

**보기**
- `remote.gpu`: 판정 문장 그대로 보고 ("GPU 1, 3 빔, 평일 낮이라 1장까지")
- `remote.log`: 파일이면 끝 80줄, 폴더면 최근 20개. `run=EXP-NN`이면 상태 한 줄 + 지표 표 마지막 5줄 + 최고값 + 출력 끝 30줄
- `remote.projects`: `code/` 아래 프로젝트 목록·설명·실행 방법 (README, 진입점, 인자 줄)
- `remote.stop`: 대기면 취소, 실행 중이면 Ctrl+C → 15초 안에 안 끝나면 세션 닫기
- 11-28: 그날 커밋 목록·커밋 diff·실행 당시 커밋 안 된 변경 보기 (Research PM)

**실험 세션** (실험 폴더·지표 뽑기는 `experiment.md` 4장)

## 5. 시험

- v0 실제 서버 시험 목록 (서버 먹통으로 미룸): "GLaDOS 서버 시험 목록" https://claude.ai/artifact/KcrrZsM1dNjFCVXT5S8BsL — 준비·SSH·서버 읽기·프로젝트·실행·메모리·감시·실험 세션 35행 + 이후 행. 새 Proctor에서도 같은 항목으로 확인할 수 있다
- 감시 에이전트: Research PM 시험 `tests/exp.test.ts`, `rpm-agent classify <명령>`(이 명령을 실험으로 보는지 진단)
- Pi에서 붙일 자리: `tool_call` 훅(차단·승인), 원격 도구(`registerTool`), 예시 `examples/extensions/ssh.ts`
