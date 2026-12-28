# packages/proctor

Proctor 확장 패키지. Pi에 Proctor 기능을 붙이는 곳이다 (`docs/plan.md` 4장 11번).

## 돌려 보기

저장소 맨 위 폴더에서 (Windows는 `.\proctor`, 맥·리눅스는 `./proctor`):

```bash
npm ci --ignore-scripts && npm run build   # 처음 한 번 (패키지와 모델 데이터)
./proctor            # 웹 화면을 켜고 브라우저를 연다. 끄기는 Ctrl+C
./proctor chat       # 터미널 대화

# 시험 (node:test, 의존성 없음)
cd packages/proctor && npm test
```

## 지금 있는 것

| 파일 | 하는 일 |
|---|---|
| `src/index.ts` | 확장 시작점. 권한·프롬프트·볼트 도구·`/exp`를 Pi에 붙인다 |
| `src/irreversible.ts` | 셸 명령이 되돌릴 수 없는 일(영구 삭제, 밖으로 보내기, 공유 서버 실행 시작)인지 가리는 순수 함수 |
| `src/search/limit.ts` | 기록을 찾는 질문에서 `search_vault` 뒤 도구 부름을 8번으로 제한 (끝없이 뒤지는 것 막기) |
| `src/servers/agent-runs.ts` | 공유 서버의 감시 기록을 SSH로 가져와 `~/.proctor/servers/<별칭>/events`에 둠 (읽기만). `PROCTOR_AGENT_SERVERS`에 적은 서버만 |
| `src/servers/agent-sessions.ts` | 서버에서 켠 Claude Code·Codex의 세션 기록을 SSH로 `~/.proctor/servers/<별칭>/home`에 가져옴. 읽기만 하고, 최근 31일 중 늘어난 부분만 옮김 |
| `src/servers/limits.ts` | 공유 서버 한도(동시 GPU·실행 시간·하루 GPU시간)를 넘으면 오늘 화면에 알림. 멈추지 않음 |
| `src/servers/rules.ts` | 공유 서버 규칙 중 늘 막는 것 (`docs/servers.md` 3장): 관리자 권한·전역 설치·멈추기·다른 사람 폴더와 프로세스. 명령 글만 봄 |
| `src/permissions.ts` | `tool_call` 훅: 위에 걸리는 bash·powershell 명령만 실행 전에 묻는다. 화면이 없으면 막는다. 막으면 모델에게 "NOT EXECUTED"로 돌려줌 |
| `src/persona.ts` | 시스템 프롬프트에 Proctor 섹션(`proctor_persona`: 역할, 답하는 법, 규칙)을 넣는다 (`docs/design.md` 12장) |
| `src/old-names.ts` | 옛 이름 GLaDOS로 남은 설정 폴더(`~/.glados`)와 환경 변수(`GLADOS_…`)를 이어 읽음 |
| `src/vault/paths.ts` | 볼트 위치(`PROCTOR_VAULT`)와 폴더·파일 이름 규칙 |
| `src/vault/project.ts` | 프로젝트 목록, `_project.md` 앞머리(제목·상태·태그·작업 폴더 `code:`) |
| `src/vault/new-project.ts` | 새 프로젝트의 `_project.md` 만들기 (볼트의 `90_Templates/Project.md` 틀이 있으면 그것으로). 웹의 "+ 새 프로젝트" (`#/new`) |
| `src/vault/tasks.ts` | `tasks.md` 읽기 (Obsidian Tasks 형식, 상태 `[ ]` `[/]` `[r]` `[x]` `[-]`) |
| `src/vault/calendar.ts` | `calendar.md` 일정 읽기, 기간 안 날짜별로 펴기 |
| `src/vault/calendar-edit.ts` | `calendar.md`에 일정 한 줄 붙이기·지우기 (다시 읽을 수 있는 줄만 쓴다) |
| `src/vault/venues.ts`, `src/web/venue-routes.ts` | 학회·저널 `40_Venues/<이름>.md`: 앞머리 `deadlines:` 읽기·더하기·빼기 (Research PM의 표도 함께 고침), 프로젝트의 `target:`에 묶기. |
| `src/vault/venue-presets.ts` | 골라 넣는 유명한 학회와 공식 날짜 (확인한 날 `CHECKED`). 해마다 손으로 고친다 |
| `src/vault/venue-page.ts`, `src/vault/venue-update.ts`, `src/web/venue-checks.ts` | 학회 공식 사이트를 하루 한 번(설정에서 끔) 또는 눌러서 읽는다. 모델 없이 페이지에 적힌 날짜만 뽑고, Proctor가 적은 날짜만 바꾼다. 결과는 `~/.proctor/venue-checks.json` |
| `src/vault/frontmatter-list.ts` | 앞머리 목록(`code:`, `target:`)에 항목 하나 더하기·빼기. 다른 줄은 그대로 |
| `src/vault/today.ts` | "오늘" 요약: 모든 프로젝트의 열린 할 일(마감 순·마감 지남), 앞으로 2주 일정. 웹과 도구가 같이 씀 |
| `src/vault/tool.ts` | 모델 도구 `research_today`: 위 요약을 영어 글로 (날짜 계산은 코드가) |
| `src/vault/tracked-write.ts` | 볼트에 쓰는 유일한 길: 새 파일은 없을 때만, 고치기는 읽은 판 그대로일 때만, 임시 파일 → 바꿔치기, 쓴 해시를 `~/.proctor/vault-writes.json`에 |
| `src/vault/organize.ts`, `src/vault/organize-tools.ts` | 노트 정리: 목록·읽기·고치기·덧붙이기·옮기기(링크까지)·버리기 도구. 연구원님 글이 바뀌면 묻고, 앞 글을 `.trash/`에 남김. Pi의 `edit`·`write`가 볼트에 바로 쓰는 것을 막음 |
| `src/vault/activity.ts`, `src/web/ui/activity-section.ts` | 오늘 화면의 잔디: 지난 1년의 날짜별 활동 수를 볼트에서 세고(`GET /api/activity`) 그림 |
| `src/vault/shell.ts` | 셸 명령이 읽기만 하는지 (아니면 볼트에서 돌리기 전에 물음) |
| `src/vault/show.ts`, `src/vault/show-tool.ts` | "보여줘"라고 하면 노트나 제목을 골라 화면에 띄움: 말이 오면 먼저 가리는 훅과 `show_note` 도구 |
| `src/vault/watch.ts` | 화면이 열려 있는 동안 3초마다 볼트가 바뀌었는지 보고 알림 |
| `src/vault/task-edit.ts` | `tasks.md` 고치기: 한 줄 붙이기(`🆔 proctor-N`), 한 줄의 상태 글자만 바꾸기(끝냄이면 `✅ 날짜`), 할 일 하나를 설명까지 고치기·지우기(번호·반복 표시는 지킴) |
| `src/vault/notes.ts` | 연구노트 `log/<날짜> <제목>.md` 목록·읽기·새로 쓰기·고치기·버리기(볼트의 `.trash/`로) (폴더 밖 이름은 거절) |
| `src/vault/attachments.ts` | 붙인 이미지를 `attachments/`에 저장·읽기 (png·jpg·gif·webp, 10MB까지) |
| `src/vault/project-view.ts` | 프로젝트 화면 데이터: 목표·할 일·일정·연구노트 |
| `src/search/vault-files.ts` | 볼트의 마크다운 읽기 (바뀐 파일만 다시), 글 하나 읽기. 볼트 밖·숨은 폴더·링크는 거절 |
| `src/search/search.ts` | 볼트 낱말 검색: 조사를 떼고, 드문 낱말과 제목에 든 낱말을 더 쳐서 고른 파일과 그 줄. 색인·모델 없음 |
| `src/search/tool.ts` | 모델 도구 `search_vault`: 찾은 파일의 전체 경로·줄 번호·글 |
| `src/work/tool.ts` | 모델 도구 `collect_work`: "오늘 한 것 정리해"라고 하면 그날 작업을 모음 |
| `src/work/collect.ts` | 작업 모으기: 그날의 AI 세션, 실험 실행, git 커밋을 프로젝트별 `experiments/<날짜> 작업 기록.md`로. 연구원님이 고친 기록과, 원본 세션이 지워진 날의 기록은 다시 쓰지 않음. 작업 폴더를 다른 프로젝트로 옮기면 그 세션은 옮긴 쪽 기록에만 남음. 포크의 원본(`upstream` remote) 커밋은 뺌 |
| `src/work/sessions.ts`, `git.ts` | Claude Code·Proctor·Codex 세션 파일과 git 커밋에서 그날 한 일 뽑기 (모델 없음) |
| `src/work/codex.ts` | Codex 세션 기록 읽기 (`~/.codex/sessions`, 압축된 `archived_sessions`). 큰 파일은 늘어난 부분만 다시 읽음 |
| `src/servers/rpm-agent.ts` | Research PM의 rpm-agent가 이미 도는 서버면 새로 설치하지 않고 그 기록(`~/.rpm/events`)을 읽음. 짐작한 종료 코드와 이름이 잘린 지표는 버리고, 로그 끝을 글자 그대로 옮김 |
| `src/github/client.ts`, `activity.ts` | GitHub 읽기만 (GET). `_project.md`의 `github: owner/이름`(목록도 됨) 저장소의 모든 브랜치 커밋과 PR을 10분마다 `~/.proctor/github/`에 두고, 이 컴퓨터에 없는 커밋과 PR이 열리고 닫힌 일을 하루 작업 기록에 넣음. 환경 변수 `PROCTOR_GITHUB_TOKEN`이 있을 때만 켜짐. 웹 프로젝트 화면의 "GitHub" 칸, 설정 화면에 보낸 횟수 |
| `src/work/findings.ts`, `turns.ts`, `blocks.ts` | 에이전트들의 답에서 결과가 든 부분만 `10_Projects/<프로젝트>/에이전트 결과.md` 한 장에 모음. 모델은 조각 번호만 고르고 글은 코드가 원문 그대로 옮겨 숫자를 지어낼 수 없음. 연구원님이 표시 줄 안을 고치면 그대로 둠. 웹 프로젝트 화면의 [새로 요약], 모델이 이 컴퓨터에서 돌고 도는 실험이 없으면 10분마다 |
| `src/work/progress.ts` | 개요의 "진행 사항": 최근 연구노트(3문장까지)와 고른 결과 조각(4문장까지)을 모델이 따로 요약. 일정·할 일은 모델 없이 화면이 바로 씀. 문장마다 근거 조각 하나, 그 조각에 없는 숫자가 든 문장은 버림. `~/.proctor/agent-progress/<프로젝트>.json`에 |
| `src/work/agent-turns.ts`, `agent-turn.ts` | 웹에서 적은 말을 Claude Code와 Codex 세션에 보냄 (WSL이면 그 안에서, 서버 세션이면 승인받고 ssh로). 허락 요청을 카드로 받고, 명령마다 `rules.ts`·`irreversible.ts`를 적용. 모델은 부를 수 없음 |
| `src/work/claude-turn.ts` | Claude Code: 꺼진 세션은 `claude -p --resume`. 켜져 있는 세션이면 새로 켜지 않고 그 세션의 입력함(inbox socket)에 넣음: 답과 허락은 그 세션에서 |
| `src/work/codex-turn.ts` | Codex: `codex app-server`로 이어받음. 다른 창에 열려 있는 세션이면 그 대기 줄에 넣음: 답과 허락은 그 창에서 |
| `src/web/code-watch.ts`, `ui/code-update.ts` | Proctor 코드가 바뀌면 화면은 다시 묶고 서버는 다시 켬 (켜지지 않는 코드면 앞의 것으로 계속). 적던 글이나 대화가 있으면 [적용] 단추 |
| `src/web/agent-routes.ts` | 에이전트 칸 API: 목록, 고를 세션과 폴더, 말 보내기, 허락 답하기, 멈추기 |
| `src/web/ui/agent-picker.ts` | 에이전트 옆의 [+]: 서버 » 프로그램 » 세션(또는 새 세션 » 폴더, 직접 적기)을 옆으로 차례로 골라 말을 보냄 |
| `src/work/agents.ts` | 켜 둔 AI 에이전트(Claude Code 세션)의 상태(연구원님 차례·도는 중·답함·꺼짐), 최근 시킨 일, 마지막 답, 지금 도는 명령(Claude만). 읽기만 함. 모델 도구 `list_agents`, 웹 오늘 화면의 칸과 프로젝트의 "에이전트" 탭 |
| `src/work/runs.ts` | 감시 에이전트가 남긴 실험 실행 기록 읽기 (`<홈>/.proctor-agent/events`) |
| `agent/proctor_agent.py` | 감시 에이전트 첫 판 (Python 표준 라이브러리, 리눅스): 5초마다 내 프로세스에서 실험을 찾아 시작·끝, git, 로그 끝(16KB까지는 전체)을 기록. `run -- <명령>`이면 종료 코드까지. `snapshot <폴더>`는 `auto/<브랜치>`에 커밋 (push 없음), `watch --snapshot-at 23:30 --snapshot <폴더>`이면 그 저장소에 매일. 시험은 리눅스에서 `cd agent && python3 -m unittest` |
| `src/work/running.ts` | 오늘 화면과 프로젝트 에이전트 탭의 "돌고 있는 것": 감시 기록에서 끝나지 않은 실행 (14일 안). 프로젝트가 없는 실행은 묶을 만한 폴더도 함께 주고, 화면의 [프로젝트 지정]이 고른 폴더를 `_project.md`의 `code:`에 더함 |
| `src/work/homes.ts` | 세션 기록을 읽을 홈 폴더들: 이 컴퓨터 + `PROCTOR_OTHER_HOMES` (Windows에서 WSL 홈 등) |
| `src/work/folder.ts` | 작업 폴더 경로 맞추기 (Windows의 `D:\a`와 `D:/a`, 홈 폴더 `~`) |
| `src/work/work-log.ts` | 기록 글: 요청·마지막 답·바꾼 파일·원본·커밋, 돌린 명령은 접어 둠 |
| `src/work/secrets.ts` | 기록에 옮기기 전에 키·비밀번호와 사용자 이름·서버 주소를 가림 |
| `src/web/work-routes.ts` | 모으기 API와 매일 23:50 모으기. 켤 때 지난 30일을 따라잡음 (`--no-daily`로 끔) |
| `src/web/server.ts` | 웹 서버 (127.0.0.1, 화면 + API). 저장소 맨 위의 `proctor`로 켬. 저장한 설정을 끄지 않고 적용함 |
| `start.mjs` (+ 맨 위 `proctor`, `proctor.cmd`) | 짧은 실행 명령. Windows에서는 터미널이 모르는 `PROCTOR_` 환경 변수를 계정에서 읽어 채움. 코드가 바뀌어 웹 서버가 끝나면 같은 토큰으로 다시 켬 |
| `src/settings-file.ts`, `src/web/settings.ts` | 설정 화면에서 바꾼 것을 `~/.proctor/settings.json`에 저장하고 읽기. 틀린 값(없는 볼트 폴더 등)은 저장하지 않음 |
| `src/web/http.ts` | 응답·본문 도구 (보안 머리글, JSON 본문 크기 제한) |
| `src/web/project-routes.ts` | 프로젝트 API: 읽기, 할 일 추가·상태, 연구노트 읽기·쓰기·고치기. 그사이 볼트에서 바뀌었으면 409 |
| `src/web/security.ts` | 접근 규칙: 토큰(주소 → 쿠키) + Host·Origin 검사 (`docs/design.md` 10장) |
| `src/web/engine.ts` | 서버 안의 Pi 세션 하나 + Proctor 확장. 답·도구·허락 요청을 화면 사건으로 |
| `src/web/settings.ts` | 설정 화면 데이터 (보기만) |
| `src/web/ui/` | 화면 (React, JSX 없이 `createElement`). `app.ts` 뼈대·대화, `today-screen.ts` 오늘, `project*.ts` 프로젝트 탭, `search-screen.ts` 검색, `document-screen.ts` 볼트의 글 읽기, `settings-screen.ts` 설정, `note-save.ts` 연구노트 저장([저장]을 누를 때만)과 저장하지 않은 글, `screen-move.ts` 화면이 넘어가는 움직임, `unfold.ts` 칸이 열리고 닫히는 움직임, `route.ts` 주소(`#/p/<프로젝트>/<탭>`, `#/s/<검색어>`, `#/f/<글>`, `#/settings`), `markdown.ts` 답의 마크다운을 요소로만, `math.ts` 수식(`$…$`, `$$…$$`)을 Temml로 읽어 MathML로. 서버가 켤 때 esbuild로 묶음 |
| `src/language.ts`, `src/english.ts` | 화면 글의 언어. 코드에는 한국어를 적고 t`…`로 감싸면 영어를 고른 때 `english.ts`의 글로 바뀜. 빠진 글은 `test/language.test.ts`가 찾음 |
| `src/web/ui/sidebar-toggle.ts` | 왼쪽 메뉴 접고 펴기 (단추, Ctrl+B). 접은 것은 브라우저가 기억함 |
| `src/web/ui/screensaver.ts`, `eye.ts` | 화면 보호기: 처음 열 때 잠깐, 그리고 설정한 시간(기본 5분, 0 = 끔) 동안 아무것도 하지 않으면 Proctor의 눈을 보임. 여기저기를 보고 깜박이며, Proctor가 일할 때는 고리가 빨리 돎 |
| `src/web/ui/markdown.ts`, `math.ts`, `latex.ts` | 화면의 모든 글에 적용: 마크다운, 수식(`$…$`, `\(…\)`, `\[…\]`, `equation` 등, `$` 없이 적은 `\lambda=0`), LaTeX 표(`table`·`tabular`). 읽지 못하면 쓰인 그대로 보임 |
| `src/evals/`, `evals/` | 평가 도구 (`evals/README.md`) |
| `src/experiment/plan-file.ts` | 실험 `plan.md` 읽기·쓰기 (`docs/experiment.md` 8-1) |
| `src/experiment/command.ts` | `/exp`: 볼트의 실험 목록과 진행 |
| `test/*.test.ts` | 시험 (`npm test`) |

## 웹 켜기

```bash
./proctor            # Windows: .\proctor
# 브라우저가 열리지 않으면 터미널에 나온 http://127.0.0.1:8787/?token=... 을 연다 (켤 때마다 새 토큰)
# 뒤에 붙일 수 있는 것: --port, --model, --thinking, --no-engine(대화 없이 화면만), --no-daily(작업을 모으지 않음)
```

처음 켜면 **설정** 화면에서 볼트 폴더를 정한다. 화면 글의 언어(한국어·English), 모델, WSL 등 더 읽을 홈 폴더, 매일 모으기, 서버, 접속 주소도 여기서 바꾸고, 저장하면 다시 켜지 않아도 적용된다. `~/.proctor/settings.json`에 저장되고 터미널 대화도 같은 것을 쓴다.

환경 변수(`PROCTOR_VAULT`, `PROCTOR_MODEL`, `PROCTOR_OTHER_HOMES`, `PROCTOR_DAILY=off`, `PROCTOR_VENUE_CHECK=off`, `PROCTOR_AGENT_SERVERS`, `PROCTOR_SHARED_SERVERS`, `PROCTOR_WEB_HOSTS`, `PROCTOR_SCREENSAVER`, `PROCTOR_LANGUAGE=en`)로 정해 둘 수도 있다. 화면에서 한 번 저장하면 저장한 것이 먼저다. GitHub 토큰은 파일에 두지 않으므로 환경 변수 `PROCTOR_GITHUB_TOKEN`에만 넣는다.

서버를 켜면 지난 30일 작업을 볼트에 기록한다. 기록하지 않고 켜려면 `--no-daily`

## 알아 둘 것

- 첫 판이다. `irreversible.ts`의 규칙은 평가 사례로 재고 고친다 (실수마다 규칙 한 줄 붙이기 금지, `docs/lessons.md` 2장)
- 서버 이름·경로·사용자 이름은 코드에 박지 않고 환경 변수·설정으로 (공개 저장소)
- 허락 창의 "뜬 뒤 0.8초는 누름을 받지 않음"(`docs/design.md` 7장)은 아직 없음
- 확장으로 안 되는 일(루프 고치기 등)은 Pi 코어를 고치고, 고친 곳을 `docs/plan.md`에 적는다
- 일정의 반복 끝 표기 `~until YYYY-MM-DD`는 Research PM 원본에서 확인하지 못하고 정함 (`src/vault/calendar.ts` 머리말)
- 웹: 오늘, 프로젝트(개요 · 할 일 · 연구노트), 검색, 작업 기록 읽기, 설정 바꾸기, 대화. PDF 검색은 아직 없음
