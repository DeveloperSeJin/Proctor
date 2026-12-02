# packages/glados

GLaDOS 확장 패키지. Pi에 GLaDOS 기능을 붙이는 곳이다 (`docs/plan.md` 4장 11번).

## 돌려 보기

```bash
# 저장소 맨 위에서. 처음 한 번: npm install --ignore-scripts && npm run build (모델 데이터)
export GLADOS_VAULT=~/research-vault            # Obsidian 볼트 폴더 (/exp가 읽음)
export GLADOS_SHARED_SERVERS=temp,affctiv       # 공유 서버 별칭 (ssh로 명령을 보내면 묻는다)
./pi-test.sh -e packages/glados

# 시험 (node:test, 의존성 없음)
cd packages/glados && npm test
```

## 지금 있는 것

| 파일 | 하는 일 |
|---|---|
| `src/index.ts` | 확장 시작점. 권한·말투·볼트 도구·`/exp`를 Pi에 붙인다 |
| `src/irreversible.ts` | 셸 명령이 되돌릴 수 없는 일(영구 삭제, 밖으로 보내기, 공유 서버 실행 시작)인지 가리는 순수 함수 |
| `src/permissions.ts` | `tool_call` 훅: 위에 걸리는 bash·powershell 명령만 실행 전에 묻는다. 화면이 없으면 막는다. 막으면 모델에게 "NOT EXECUTED"로 돌려줌 |
| `src/persona.ts` | 시스템 프롬프트에 GLaDOS 말투 섹션(`glados_persona`)을 넣는다 (`docs/design.md` 12장) |
| `src/vault/paths.ts` | 볼트 위치(`GLADOS_VAULT`)와 폴더·파일 이름 규칙 |
| `src/vault/project.ts` | 프로젝트 목록, `_project.md` 앞머리(제목·상태·태그·작업 폴더 `code:`) |
| `src/vault/tasks.ts` | `tasks.md` 읽기 (Obsidian Tasks 형식, 상태 `[ ]` `[/]` `[r]` `[x]` `[-]`) |
| `src/vault/calendar.ts` | `calendar.md` 일정 읽기, 기간 안 날짜별로 펴기 |
| `src/vault/today.ts` | "오늘" 요약: 모든 프로젝트의 열린 할 일(마감 순·마감 지남), 앞으로 2주 일정. 웹과 도구가 같이 씀 |
| `src/vault/tool.ts` | 모델 도구 `research_today`: 위 요약을 영어 글로 (날짜 계산은 코드가) |
| `src/vault/tracked-write.ts` | 볼트에 쓰는 유일한 길: 새 파일은 없을 때만, 고치기는 읽은 판 그대로일 때만, 임시 파일 → 바꿔치기, 쓴 해시를 `~/.glados/vault-writes.json`에 |
| `src/vault/task-edit.ts` | `tasks.md` 고치기: 한 줄 붙이기(`🆔 glados-N`), 한 줄의 상태 글자만 바꾸기(끝냄이면 `✅ 날짜`) |
| `src/vault/notes.ts` | 연구노트 `log/<날짜> <제목>.md` 목록·읽기·새로 쓰기·고치기 (폴더 밖 이름은 거절) |
| `src/vault/project-view.ts` | 프로젝트 화면 데이터: 목표·할 일·일정·연구노트 |
| `src/web/server.ts` | 웹 서버 (127.0.0.1, 화면 + API). `npm run web`으로 켬 |
| `src/web/http.ts` | 응답·본문 도구 (보안 머리글, JSON 본문 크기 제한) |
| `src/web/project-routes.ts` | 프로젝트 API: 읽기, 할 일 추가·상태, 연구노트 읽기·쓰기·고치기. 그사이 볼트에서 바뀌었으면 409 |
| `src/web/security.ts` | 접근 규칙: 토큰(주소 → 쿠키) + Host·Origin 검사 (`docs/design.md` 10장) |
| `src/web/engine.ts` | 서버 안의 Pi 세션 하나 + GLaDOS 확장. 답·도구·허락 요청을 화면 사건으로 |
| `src/web/ui/` | 화면 (React, JSX 없이 `createElement`). `app.ts` 뼈대·대화, `today-screen.ts` 오늘, `project*.ts` 프로젝트 탭, `route.ts` 주소(`#/p/<프로젝트>/<탭>`), `markdown.ts` 답의 마크다운을 요소로만. 서버가 켤 때 esbuild로 묶음 |
| `src/evals/`, `evals/` | 평가 도구 (`evals/README.md`) |
| `src/experiment/plan-file.ts` | 실험 `plan.md` 읽기·쓰기 (`docs/experiment.md` 8-1) |
| `src/experiment/command.ts` | `/exp`: 볼트의 실험 목록과 진행 |
| `test/*.test.ts` | 시험 (`npm test`) |

## 웹 켜기

```bash
cd packages/glados
GLADOS_VAULT=~/research-vault npm run web -- --model ollama/qwen3.5:4b
# 터미널에 나온 http://127.0.0.1:8787/?token=... 을 연다 (켤 때마다 새 토큰)
# --port, --thinking, --no-engine(대화 없이 화면만). 밖에서 볼 이름은 GLADOS_WEB_HOSTS=이름:포트,...
```

## 알아 둘 것

- 첫 판이다. `irreversible.ts`의 규칙은 평가 사례로 재고 고친다 (실수마다 규칙 한 줄 붙이기 금지, `docs/lessons.md` 2장)
- 서버 이름·경로·사용자 이름은 코드에 박지 않고 환경 변수·설정으로 (공개 저장소)
- 허락 창의 "뜬 뒤 0.8초는 누름을 받지 않음"(`docs/design.md` 7장)은 아직 없음
- 확장으로 안 되는 일(루프 고치기 등)은 Pi 코어를 고치고, 고친 곳을 `docs/plan.md`에 적는다
- 일정의 반복 끝 표기 `~until YYYY-MM-DD`는 Research PM 원본에서 확인하지 못하고 정함 (`src/vault/calendar.ts` 머리말)
- 웹: 오늘, 프로젝트(개요 · 할 일 · 연구노트), 대화. 검색·설정·실험 기록은 아직 없음. 연구노트 자동 저장·이미지 붙여넣기도 아직 없음
