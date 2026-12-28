// 화면 글의 영어 (language.ts). 왼쪽은 코드에 적은 한국어 그대로이고, 값이 드는 자리는 {0}, {1}…이다.
// "할 일|status"처럼 |가 든 것은 뜻을 가른 글이다 (language.ts의 say).
// {0:day|days}는 첫 값이 1이면 day, 아니면 days. 빠진 글과 쓰지 않는 글은 test/language.test.ts가 찾는다.
export const ENGLISH: Record<string, string> = {
	// 여러 화면에서 쓰는 말
	오늘: "Today",
	검색: "Search",
	학회: "Venues",
	"학회|kind": "Conference",
	설정: "Settings",
	개요: "Overview",
	"할 일": "Tasks",
	"할 일|status": "To do",
	연구노트: "Notes",
	에이전트: "Agents",
	일정: "Events",
	프로젝트: "Projects",
	"새 프로젝트": "New project",
	추가: "Add",
	수정: "Edit",
	저장: "Save",
	삭제: "Delete",
	지우기: "Delete",
	취소: "Cancel",
	닫기: "Close",
	"읽는 중": "Reading",
	이름: "Name",
	날짜: "Date",
	"읽지 못했습니다: {0}": "Could not read: {0}",
	켜짐: "On",
	꺼짐: "Off",

	// 날짜
	일: "Sun",
	월: "Mon",
	화: "Tue",
	수: "Wed",
	목: "Thu",
	금: "Fri",
	토: "Sat",
	매주: "Weekly",
	"매주 {0}요일": "Every {0}",
	방금: "just now",
	"{0}분 전": "{0} min ago",
	"{0}시간 전": "{0} h ago",
	"{0}일 전": "{0} {0:day|days} ago",

	// 에이전트에게 말 보내기 (agent-picker.ts, agent-turn.ts)
	"세션을 골라 말 보내기": "Pick a session to message",
	서버: "Machine",
	프로그램: "Program",
	세션: "Session",
	"+ 새 세션": "+ New session",
	"한 달 안에 쓴 세션이 없습니다.": "No sessions in the last month.",
	폴더: "Folder",
	"이곳에서 일한 폴더가 없습니다. 위에 경로를 적어 주세요.": "No folders used here yet. Type a path above.",
	"새 세션의 폴더 경로": "Folder path for the new session",
	"경로 적고 Enter": "Type a path, press Enter",
	"새 세션": "New session",
	"허락을 기다리는 중": "Waiting for your approval",
	"일하는 중": "Working",
	"켜져 있는 세션에 보냈습니다. 답은 위에 나타납니다. 오래 나타나지 않으면 그 세션의 창에서 허락을 기다리는 것일 수 있습니다":
		"Sent to the open session. The answer will appear above. If it takes long, the session may be waiting for approval in its own window",
	"끝났습니다. 서버에서 다시 가져오지 못해 여기에만 보입니다":
		"Done. It could not be fetched from the server again, so it is shown only here",
	멈췄습니다: "Stopped",
	"끝내지 못했습니다: {0}": "Could not finish: {0}",
	"보낸 말": "Sent",
	멈추기: "Stop",
	"서버 {0} 터미널": "a terminal on {0}",
	터미널: "a terminal",
	"WSL({0}) 터미널": "a WSL ({0}) terminal",
	"{0}에서 이 대화 열기": "Open this conversation in {0}",
	복사함: "Copied",
	복사: "Copy",
	"세션 ID": "Session ID",
	"{0}에게 보낼 말": "Message to {0}",
	"새 {0} 세션에 시킬 일": "Task for a new {0} session",
	"이 {0} 세션에 보낼 말": "Message to this {0} session",
	"{0} (Enter 보내기, Shift+Enter 줄 바꿈)": "{0} (Enter to send, Shift+Enter for a new line)",
	'켜져 있는 이 세션에 바로 보냅니다. Claude에게는 "다른 세션이 보낸 말"로 보이고, 허락은 그 세션의 창에서 해야 합니다.':
		"Goes straight to this open session. Claude sees it as a message from another session, and approvals happen in that session's window.",
	"이 세션이 다른 창(Codex 앱, 터미널)에 열려 있으면 그 창의 대기 줄에 넣습니다. 그때는 허락을 그 창에서 해야 합니다.":
		"If this session is open in another window (Codex app, terminal), the message joins that window's queue, and approvals happen there.",
	"공유 서버의 세션입니다. 보내기 전과, 읽기가 아닌 명령마다 승인을 묻습니다. 긴 실험은 tmux로 돌리라고 적어 주세요.":
		"This session is on a shared server. You will be asked before sending and before every command that does more than read. For long experiments, ask for tmux.",
	보내기: "Send",

	// 에이전트 칸 (agents-section.ts)
	"연구원님 차례": "Your turn",
	"도는 중": "Running",
	답함: "Answered",
	"에이전트를 읽지 못했습니다: {0}": "Could not read agents: {0}",
	"켜 둔 에이전트가 없습니다. 작업 폴더에서 Claude Code나 Codex를 켜면 여기에 보입니다.":
		"No agents are open. Start Claude Code or Codex in a work folder and it appears here.",
	"프로젝트 없음": "No project",
	"아직 확인하지 못함": "not checked yet",
	"{0} 확인": "checked {0}",
	"{0} 서버: {1}": "Server {0}: {1}",
	"읽지 못해 빠졌을 수 있습니다: {0}": "Could not be read, so some may be missing: {0}",
	"최근에 시킨 일": "Recent requests",
	"물어본 것": "Question",
	"마지막 답": "Last answer",
	"{0}. 끝나야 새로 보낸 말을 읽습니다": "{0}. New messages are read when it finishes",
	"방금 시작": "just started",
	"{0}분째": "for {0} min",
	"{0}시간 {1}분째": "for {0} h {1} min",
	명령: "Command",
	"{0} 도는 중 · {1}": "{0} running · {1}",
	"아직 답이 없습니다. 도는 중이라, 하던 명령이 끝난 뒤에 답할 수 있습니다":
		"No answer yet. It is running and may answer after the current command ends",
	"아직 답이 없습니다": "No answer yet",
	"이 컴퓨터": "This computer",

	// 저장하지 못한 까닭 (api.ts)
	"같은 이름의 프로젝트가 이미 있습니다.": "A project with this name already exists.",
	'쓸 수 없는 이름입니다. \\ / : * ? " < > | # ^ [ ] 를 빼고, 점이나 밑줄로 시작하지 않게 적어 주세요.':
		'This name cannot be used. Leave out \\ / : * ? " < > | # ^ [ ] and do not start with a dot or underscore.',
	"폴더 경로가 아닙니다. ~/폴더, D:/폴더, 서버별칭:~/폴더 모양으로 적어 주세요":
		"Not a folder path. Write it like ~/folder, D:/folder, or server-alias:~/folder",
	"GitHub 저장소는 계정/저장소 모양으로 적어 주세요.": "Write the GitHub repository as owner/repository.",
	"제목을 적고, 제목에는 📅 같은 표시를 넣지 말아 주세요. 마감은 마감 칸에 적습니다.":
		"Write a title without markers like 📅. The due date has its own field.",
	"일정 이름을 적고, 끝나는 날이 날짜보다 앞서지 않게 해 주세요.":
		"Write an event name, and an end date that is not before the date.",
	'이름에는 \\ / : * ? " < > | # ^ [ ] 를 쓸 수 없고, 주소는 http로 시작해야 합니다.':
		'The name cannot contain \\ / : * ? " < > | # ^ [ ], and the address must start with http.',
	"이름을 적고, 끝나는 날이 날짜보다 앞서지 않게 해 주세요.":
		"Write a name, and an end date that is not before the date.",
	"화면 보호기 시간은 0부터 1440까지의 분으로 적어 주세요": "The screensaver time must be 0 to 1440 minutes",
	모델: "Model",
	"볼트 폴더를 찾지 못했습니다": "Vault folder not found",
	"홈 폴더": "Home folder",
	"서버 이름": "Server name",
	주소: "Address",
	"저장하지 못했습니다: {0}": "Could not save: {0}",
	"이 세션은 앞에 보낸 일을 하는 중입니다. 끝난 뒤에 보내거나 [멈추기]를 눌러 주세요.":
		"This session is still working on your last message. Wait for it to finish, or press [Stop].",
	"이 세션을 찾지 못했습니다.": "Session not found.",
	"쓸 수 없는 폴더입니다. 그 컴퓨터의 온전한 경로나 ~/폴더로 적어 주세요. 공유 서버에서는 홈 폴더 안만 됩니다.":
		"This folder cannot be used. Write a full path on that machine, or ~/folder. On a shared server it must be inside your home folder.",
	"이미 끝난 일입니다.": "This has already ended.",
	"모델이 켜져 있지 않습니다": "The model is not running",

	// 바깥 틀과 대화 (app.ts, code-update.ts, main.ts, sidebar-toggle.ts, screensaver.ts)
	"오늘 화면을 읽지 못했습니다: {0}": "Could not read today's screen: {0}",
	"+ 새 프로젝트": "+ New project",
	"GLaDOS와 대화 · {0}": "Chat with GLaDOS · {0}",
	접기: "Collapse",
	"이 화면을 연 뒤로 나눈 대화가 없습니다.": "No messages since you opened this page.",
	"GLaDOS가 일하는 중": "GLaDOS is working",
	연구원님: "Researcher",
	"응답 연결 끊김 · 다시 붙는 중": "Connection lost · reconnecting",
	"GLaDOS에게 말하기 · {0}{1}": "Talk to GLaDOS · {0}{1}",
	"오늘 연구노트 쓰기": "Write today's note",
	"펴기 · 허락 기다리는 중": "Expand · waiting for approval",
	"펴기 · 일하는 중": "Expand · working",
	펴기: "Expand",
	"엔진을 켜는 중": "engine starting",
	"엔진 꺼짐": "engine off",
	"엔진을 켜지 못함: {0}": "engine failed to start: {0}",
	"적용하는 중입니다. 도는 일이 있으면 끝난 뒤에 적용합니다.":
		"Applying. If something is running, it will finish first.",
	"GLaDOS가 새로 바뀌었습니다. 적용하면 지금 대화와 저장하지 않은 글이 화면에서 사라집니다.":
		"GLaDOS has been updated. Applying it clears this chat and any unsaved text from the screen.",
	적용: "Apply",
	"화면 오류가 났습니다. 아래 글을 복사해 알려 주세요.\n\n{0}":
		"The screen hit an error. Please copy the text below and report it.\n\n{0}",
	"메뉴 접기": "Hide menu",
	"메뉴 펴기": "Show menu",
	"GLaDOS 화면 보호기. 아무 키나 누르면 걷힙니다": "GLaDOS screensaver. Press any key to close it",

	// 볼트의 글 (document-screen.ts, latex.ts)
	"글을 읽지 못했습니다: {0}": "Could not read the page: {0}",
	"볼트에 이 글이 없습니다: {0}": "This page is not in the vault: {0}",
	"‹ 돌아가기": "‹ Back",
	"표: {0}": "Table: {0}",
	"LaTeX 표": "LaTeX table",

	// 일정 (events.ts)
	"그사이 볼트에서 calendar.md가 바뀌어 쓰지 않았습니다. 다시 읽었습니다.":
		"calendar.md changed in the vault meanwhile, so nothing was written. It has been reloaded.",
	"일정 추가": "Add event",
	"매주 일정을 모두 지울까요?": "Delete every weekly occurrence?",
	"이 일정을 지울까요?": "Delete this event?",
	"일정 이름 (#태그도 됩니다)": "Event name (#tags work too)",
	"일정 이름": "Event name",
	"시각 (선택)": "Time (optional)",
	"마지막 날 (선택)": "Last day (optional)",
	"끝나는 날 (선택)": "End date (optional)",

	// GitHub (github-section.ts)
	"꺼져 있어 새로 읽지 않습니다. 켜려면 환경 변수 GLADOS_GITHUB_TOKEN에 읽기 전용 토큰을 넣고 GLaDOS를 다시 켭니다.":
		"Off, so nothing new is read. To turn it on, put a read-only token in the environment variable GLADOS_GITHUB_TOKEN and restart GLaDOS.",
	"지금 읽기": "Read now",
	"GitHub 칸을 읽지 못했습니다: {0}": "Could not read GitHub: {0}",
	"아직 읽지 않음": "Not read yet",
	"열린 PR {0}개 · {1}에 읽음": "{0} open {0:PR|PRs} · read {1}",
	"초안 · ": "Draft · ",

	// 새 프로젝트 (new-project.ts)
	"볼트의 10_Projects에 폴더와 _project.md를 만듭니다.":
		"Creates a folder with _project.md in 10_Projects of the vault.",
	"작업 폴더 (한 줄에 하나, 없어도 됨)": "Work folders (one per line, optional)",
	"~/code/내폴더\nD:/code/내폴더\n서버별칭:~/code/내폴더":
		"~/code/my-folder\nD:/code/my-folder\nserver-alias:~/code/my-folder",
	"이 폴더에서 한 AI 작업, 실험, 커밋이 이 프로젝트에 모입니다.":
		"AI sessions, experiments, and commits from these folders are collected into this project.",
	"GitHub 저장소 (없어도 됨)": "GitHub repository (optional)",
	"계정/저장소": "owner/repository",
	만들기: "Create",

	// 진행 사항 (progress-section.ts)
	"진행 사항": "Progress",
	"최근 연구노트와 에이전트들의 답을 AI가 몇 문장으로 요약합니다.":
		"AI sums up recent notes and agent answers in a few sentences.",
	"연구노트와 에이전트 문장은 AI 요약이라 틀릴 수 있습니다. 누르면 원문이 보입니다 · {0}":
		"The note and agent lines are AI summaries and can be wrong. Click one to see the original · {0}",
	"요약 쓰기": "Write summary",
	"새로 요약": "Summarize again",
	"근거: 에이전트 결과 한 장": "Source: agent results page",
	"요약하지 못했습니다: {0}": "Could not summarize: {0}",
	"시킨 일: {0}": "Request: {0}",
	"연구노트: {0}": "Note: {0}",
	"{0}개를 모두 끝냄": "all {0} done",
	"{0}개 중 {1}개 남음": "{1} of {0} left",
	"마감 지남 {0}개": "{0} overdue",
	"하는 중: {0}": "in progress: {0}",
	"요약하는 중": "Summarizing",
	"답을 읽는 중 {0} / {1}": "Reading answers {0} / {1}",
	"새 답 {0}개를 읽고 정리했습니다": "Read {0} new {0:answer|answers} and updated the results",
	"새 답 {0}개를 읽었고, 바뀐 결과는 없습니다": "Read {0} new {0:answer|answers}; no results changed",
	"연구원님이 GLaDOS 칸을 고치셔서 그대로 두었습니다. 다시 받으려면 그 파일의 이름을 바꾸거나 옮겨 주세요":
		"You edited GLaDOS's part, so it was left alone. To get it again, rename or move that file",
	"최근 7일 답에서 결과를 찾지 못했습니다": "No results found in the answers of the last 7 days",
	"답 {0}개는 모델이 답하지 못해 다음에 다시 봅니다":
		"The model could not handle {0} {0:answer|answers}; they will be tried again",
	"모델 오류: {0}": "Model error: {0}",
	"읽지 못한 곳: {0}": "Could not read: {0}",

	// 연구노트 (project-notes.ts)
	"이 날의 연구노트가 없습니다.": "No notes on this day.",
	"이 날짜에 연구노트 쓰기": "Write a note for this day",
	"{0} · 새 연구노트": "{0} · New note",
	제목: "Title",
	"내용 (마크다운)": "Text (Markdown)",
	저장됨: "Saved",
	"저장 중": "Saving",
	"저장하지 않음": "Not saved",
	"저장하지 못함": "Could not save",
	"이미지를 붙이지 못했습니다: {0}": "Could not attach the image: {0}",
	"그사이 볼트에서 이 노트가 바뀌어 지우지 않았습니다. 바뀐 글을 확인하고 다시 눌러 주세요.":
		"This note changed in the vault meanwhile, so it was not deleted. Check the new text and press again.",
	"지우지 못했습니다: {0}": "Could not delete: {0}",
	"이 노트가 볼트에 없습니다.": "This note is not in the vault.",
	" 돌아가기": " Go back",
	"이 연구노트를 지울까요? 볼트의 .trash 폴더로 옮겨 되살릴 수 있습니다.":
		"Delete this note? It moves to the vault's .trash folder, so you can bring it back.",
	미리보기: "Preview",
	"그사이 볼트(Obsidian 등)에서 이 노트가 바뀌어 저장하지 않았습니다. 고친 글은 위 칸에 그대로 있습니다. ":
		"This note changed in the vault (e.g. in Obsidian) meanwhile, so it was not saved. Your text is still in the box above. ",
	"볼트 판 다시 읽기 (고친 글은 사라짐)": "Reload the vault version (loses your text)",
	"저장하지 않고 닫기": "Close without saving",
	"저장하지 않은 글이 있습니다. 닫으면 사라집니다.": "You have unsaved text. Closing discards it.",
	"계속 고치기": "Keep editing",

	// 할 일 (project-tasks.ts)
	"진행 중": "In progress",
	검토: "Review",
	끝남: "Done",
	진행: "Status",
	"진행|status": "In progress",
	끝냄: "Mark done",
	"그사이 볼트에서 tasks.md가 바뀌어 쓰지 않았습니다. 다시 읽었습니다.":
		"tasks.md changed in the vault meanwhile, so nothing was written. It has been reloaded.",
	"쓰지 못했습니다: {0}": "Could not write: {0}",
	"볼트의 tasks.md와 같은 내용입니다. Obsidian에서 고쳐도 됩니다.":
		"Same as tasks.md in the vault. You can also edit it in Obsidian.",
	"할 일 추가": "Add task",
	마감: "Due",
	급함: "Urgent",
	"{0} 지남": "{0} overdue",
	"설명 없음 ([수정]에서 적을 수 있습니다)": "No description (add one with [Edit])",
	"설명까지 ": "and its description ",
	" 연구노트는 남습니다.": " Its notes stay.",
	"이 할 일을 {0}지울까요? 되살릴 수 없습니다.{1}": "Delete this task {0}for good? It cannot be brought back.{1}",
	보통: "Normal",
	"가장 급함 🔺": "Highest 🔺",
	"급함 ⏫": "High ⏫",
	"조금 높음 🔼": "Medium 🔼",
	"낮음 🔽": "Low 🔽",
	"가장 낮음 ⏬": "Lowest ⏬",
	"할 일 제목": "Task title",
	"할 일 (#태그도 됩니다)": "Task (#tags work too)",
	"마감 (선택)": "Due (optional)",
	"급한 정도": "Priority",
	설명: "Description",
	"설명 (마크다운, 빈 줄은 빠집니다)": "Description (Markdown, blank lines are dropped)",

	// 프로젝트 개요 (project.ts)
	"프로젝트를 읽지 못했습니다: {0}": "Could not read the project: {0}",
	'볼트에 "{0}" 프로젝트가 없습니다.': 'There is no project "{0}" in the vault.',
	"볼트에서 고칠 것": "To fix in the vault",
	"다가오는 일정": "Upcoming",
	"앞으로 {0}일 동안 일정이 없습니다.": "No events in the next {0} days.",
	"할 일 {0}개 중 {1}개 끝남": "{1} of {0} {0:task|tasks} done",
	"할 일 모두 보기 ({0})": "All tasks ({0})",
	목표: "Goal",
	"목표가 아직 없습니다. _project.md 본문에 연구 질문·가설·기여를 적어 주세요.":
		"No goal yet. Write the research question, hypothesis, and contribution in _project.md.",
	"작업 폴더 {0}개": "{0} work {0:folder|folders}",
	"최근 연구노트": "Recent notes",
	"연구노트가 없습니다.": "No notes.",
	"작업 기록": "Work log",
	"실험 기록": "Experiment log",
	"작업 기록이 없습니다. 오늘 화면에서 모을 수 있습니다.": "No work logs. You can collect them on the Today screen.",
	"모두 보기 ({0})": "Show all ({0})",
	"모두 보기 ({0}줄)": "Show all ({0} lines)",

	// 검색 (search-screen.ts)
	"볼트에서 찾을 낱말, 또는 물어볼 말": "Words to find in the vault, or a question",
	검색어: "Search text",
	"찾을 범위": "Search in",
	"모든 프로젝트": "All projects",
	찾기: "Search",
	"GLaDOS에게 묻기": "Ask GLaDOS",
	"찾지 못했습니다: {0}": "Search failed: {0}",
	"찾는 중": "Searching",
	"볼트에 없는 말입니다.": "Not in the vault.",
	" 중 {0}개": ", showing {0}",
	"찾은 글 {0}개{1}": "{0} {0:page|pages} found{1}",
	"이 글들에 없는 낱말: {0}": "Words not in these pages: {0}",

	// 설정 (settings-screen.ts)
	"켜는 중": "Starting",
	"켜지 못함": "Failed to start",
	"설정을 읽지 못했습니다: {0}": "Could not read the settings: {0}",
	"저장 전": "Not saved yet",
	"저장했습니다. 바로 적용됩니다.": "Saved. It applies right away.",
	"고치고 저장하면 바로 적용됩니다. 환경 변수보다 여기서 저장한 것이 먼저입니다.":
		"Changes apply as soon as you save. What you save here comes before environment variables.",
	"화면 글의 언어입니다. 볼트에 쓰는 작업 기록은 한국어 그대로입니다.":
		"The language of the screens. Work logs written to the vault stay in Korean.",
	"GLaDOS 기본 모델": "GLaDOS default model",
	"화면 보호기": "Screensaver",
	"{0}분": "{0} min",
	"화면 보호기가 뜨기까지의 분": "Minutes until the screensaver starts",
	"지금 보기": "Show now",
	"이만큼(분) 아무것도 하지 않으면 뜹니다. GLaDOS를 처음 열 때도 잠깐 뜹니다. 0이면 둘 다 끕니다.":
		"Starts after this many idle minutes, and briefly when GLaDOS first opens. 0 turns both off.",
	볼트: "Vault",
	"정하지 않음": "Not set",
	"Obsidian 볼트 폴더의 전체 경로": "Full path of the Obsidian vault folder",
	"작업 기록을 읽는 홈 폴더": "Home folders to read work from",
	"{0} · 이 컴퓨터, 늘 읽음": "{0} · this computer, always read",
	"더 읽을 홈 폴더": "Another home folder",
	"\\\\wsl.localhost\\<배포판>\\home\\<이름>": "\\\\wsl.localhost\\<distro>\\home\\<name>",
	"WSL처럼 다른 홈 폴더에서 한 작업도 읽습니다.": "Also reads work done in other home folders, such as WSL.",
	"매일 모으기": "Daily collection",
	"매일 23:50과 켤 때(지난 30일), 볼트에 작업 기록을 씁니다":
		"Write work logs to the vault every day at 23:50, and at startup (last 30 days)",
	"학회 날짜 갱신": "Venue dates",
	"{0} · 켠 뒤 {1}쪽 읽음": "{0} · {1} {1:page|pages} read since startup",
	"하루 한 번, 학회 탭에 넣은 학회의 공식 사이트를 열어 날짜를 갱신합니다":
		"Once a day, open the official sites of your venues and update their dates",
	"기록을 읽어 올 서버": "Servers to read records from",
	"ssh 별칭": "ssh alias",
	"10분마다(에이전트 칸을 보는 동안은 1분마다) 접속해 실험 기록과 AI 세션을 읽기만 합니다. 매일 모으기가 켜져 있어야 합니다.":
		"Connects every 10 minutes (every minute while you watch the agents) and only reads experiment records and AI sessions. Daily collection must be on.",
	"공유 서버 규칙": "Shared server rules",
	"규칙을 거는 공유 서버": "Shared servers under the rules",
	"여기 없는 서버로 가는 명령은 규칙으로 막지 않습니다.":
		"Commands to servers not listed here are not blocked by the rules.",
	"화면을 열 수 있는 주소": "Addresses that can open this page",
	"{0} · 늘 열림": "{0} · always open",
	"더 열 수 있는 주소": "Another address",
	"이름:포트": "name:port",
	"Tailscale serve 이름처럼 이 컴퓨터 밖에서 열 주소입니다.":
		"For opening it from outside this computer, such as a Tailscale serve name.",
	"GitHub (읽기만)": "GitHub (read only)",
	"켜짐 · 켠 뒤 {0}번 보냄": "On · {0} {0:request|requests} since startup",
	"토큰은 파일에 저장하지 않으려고 여기서 받지 않습니다. 환경 변수 ":
		"The token is never saved to a file, so it is not entered here. Put it in the environment variable ",
	"에 넣고 GLaDOS를 다시 켭니다.": " and restart GLaDOS.",
	보임: "Found",
	"보이지 않음": "Not found",
	"{0} 빼기": "Remove {0}",
	빼기: "Remove",

	// 오늘 (today-screen.ts)
	"볼트 위치를 모릅니다": "No vault yet",
	"에서 Obsidian 볼트 폴더를 정해 주세요.": " is where you choose the Obsidian vault folder.",
	"돌고 있는 실험 {0}개 · ": "{0} {0:experiment|experiments} running · ",
	"{0}할 일 {1}개 · 마감 지남 {2}개 · 앞으로 2주 일정 {3}개":
		"{0}{1} open {1:task|tasks} · {2} overdue · {3} {3:event|events} in the next 2 weeks",
	"공유 서버 한도": "Shared server limits",
	"돌고 있는 것": "Running",
	"끝나지 않은 할 일이 없습니다.": "No open tasks.",
	"앞으로 2주 동안 일정이 없습니다.": "No events in the next 2 weeks.",

	// 학회 (venues.ts)
	"쓰지 않았습니다. 같은 것이 이미 있거나 그사이 볼트에서 바뀌었습니다. 다시 읽었습니다.":
		"Nothing was written. It already exists, or the vault changed meanwhile. It has been reloaded.",
	"노리는 학회와 저널의 날짜입니다. 프로젝트에 묶으면 그 프로젝트의 일정에도 보입니다.":
		"Dates of the conferences and journals you aim for. Link one to a project and it shows in that project's events.",
	"아직 적은 학회가 없습니다.": "No venues yet.",
	"학회 추가": "Add venue",
	"목록에 없는 곳": "Not on the list",
	"타겟 학회": "Target venues",
	"묶은 학회가 없습니다.": "No linked venues.",
	"이 프로젝트에 묶을 학회": "Venue to link to this project",
	"학회 묶기": "Link a venue",
	"학회 날짜 고치기": "Edit venue dates",
	"볼트의 40_Venues에 이 학회 파일이 없습니다.": "This venue has no file in 40_Venues of the vault.",
	"이 이름의 파일은 없고, 같은 학회가 {0}(으)로 있습니다.":
		"There is no file with this name, but the same venue exists as {0}.",
	"만드는 중": "Creating",
	"학회 파일 만들기": "Create venue file",
	"{0}(으)로 바꾸기": "Switch to {0}",
	저널: "Journal",
	"이 학회를 지울까요? 묶은 프로젝트에서도 빠집니다. 파일은 볼트의 .trash 폴더로 옮겨 되살릴 수 있습니다.":
		"Delete this venue? It is also removed from linked projects. The file moves to the vault's .trash folder, so you can bring it back.",
	"날짜 추가": "Add date",
	"학회 삭제": "Delete venue",
	"공식 사이트": "Official site",
	"앞으로 남은 날짜가 없습니다. 적힌 날짜는 모두 지났습니다.": "No dates left. All the recorded dates have passed.",
	"적힌 날짜가 없습니다.": "No dates recorded.",
	"날짜 확인 전입니다. [날짜 추가]로 적을 수 있습니다.": "Dates not checked yet. Add them with [Add date].",
	"지난 날짜 {0}": "Past dates {0}",
	"이 날짜를 지울까요?": "Delete this date?",
	지남: "Passed",
	"하는 중": "Now",
	"누르면 공식 사이트에서 확인한 날짜까지 들어갑니다.":
		"Click to add one with the dates checked on its official site.",
	추가됨: "Added",
	"날짜 확인 전": "dates not checked",
	"{0} 바뀜: {1} {2} → {3}": "Changed {0}: {1} {2} → {3}",
	"공식 사이트에는 {0}이 {1}로 적혀 있습니다. 직접 적으신 날짜라 바꾸지 않았습니다.":
		"The official site lists {0} as {1}. You entered this date yourself, so it was not changed.",
	"공식 사이트에서 확인": "Check the official site",
	"아직 확인하지 않음": "Not checked yet",
	"{0} 확인 · 페이지에서 날짜를 찾지 못했습니다": "checked {0} · no dates found on the page",
	"{0} 사이트를 읽지 못했습니다 ({1})": "{0} could not read the site ({1})",
	"이름 (예: ACL2027)": "Name (e.g. ACL2027)",
	"공식 사이트 주소 (선택)": "Official site address (optional)",
	종류: "Type",
	"이름 (예: 논문 마감)": "Name (e.g. Paper deadline)",
	"메모 (선택, 예: AoE)": "Note (optional, e.g. AoE)",

	// 학회 날짜의 정해진 이름 (vault/venue-page.ts, vault/venue-presets.ts)
	"초록 마감": "Abstract deadline",
	"논문 마감": "Paper deadline",
	"논문 마감 (ARR)": "Paper deadline (ARR)",
	"포스터·데모 마감": "Poster and demo deadline",
	"저자 답변": "Author response",
	"Commitment 마감": "Commitment deadline",
	"결과 발표": "Notification",
	"Camera-ready 마감": "Camera-ready deadline",
	"학회 기간": "Conference",
	"논문은 상시 접수": "papers accepted year-round",

	// 작업 모으기 (work-section.ts)
	"기록을 썼습니다": "Log written",
	"기록을 새로 썼습니다": "Log updated",
	"바뀐 것 없음": "No changes",
	"연구원님이 고친 기록이라 그대로 두었습니다": "You edited this log, so it was left alone",
	"원본 세션이 지워져 앞 기록을 그대로 두었습니다": "The original session is gone, so the earlier log was kept",
	"작업 없음": "No work",
	"Claude Code·GLaDOS 세션, 실험 실행, git 커밋을 프로젝트의 experiments/<날짜> 작업 기록.md에 모읍니다. 매일 23:50에도 모으고, 켤 때 지난 30일을 따라잡습니다.":
		"Collects AI sessions, experiment runs, and git commits into a daily work log in each project's experiments folder. Also runs every day at 23:50, and catches up on the last 30 days at startup.",
	"모으는 중": "Collecting",
	"오늘 한 일 모으기": "Collect today's work",
	"모으지 못했습니다: {0}": "Could not collect: {0}",
	"세션 {0} · 실행 {1} · 커밋 {2}{3}": "{0} {0:session|sessions} · {1} {1:run|runs} · {2} {2:commit|commits}{3}",
	"읽지 못해 빠진 작업이 있을 수 있습니다: {0}": "Could not be read, so some work may be missing: {0}",
	"_project.md의 code:에 더하지 못했습니다. Obsidian에서 폴더를 적어 주세요.":
		"Could not add it to code: in _project.md. Please write the folder in Obsidian.",
	"세션 {0} · 프로젝트 없음": "{0} {0:session|sessions} · no project",
	"묶을 프로젝트": "Project to link",
	묶기: "Link",

	// 서버가 보내는 글: GitHub, 공유 서버, 학회 사이트
	"브랜치나 커밋이 {0}개를 넘어 일부만 읽었습니다": "More than {0} branches or commits, so only some were read",
	"owner/이름 모양이 아닙니다": "Not in the form owner/name",
	"GLADOS_GITHUB_TOKEN이 GitHub 토큰이 아니라 보내지 않았습니다. github_pat_로 시작하는 값을 넣어 주세요":
		"GLADOS_GITHUB_TOKEN is not a GitHub token, so nothing was sent. Use a value that starts with github_pat_",
	"연결되지 않습니다. 인터넷을 확인해 주세요": "Cannot connect. Check your internet connection",
	"토큰이 틀렸거나 기한이 지났습니다. GLADOS_GITHUB_TOKEN을 확인해 주세요":
		"The token is wrong or expired. Check GLADOS_GITHUB_TOKEN",
	"GitHub의 시간당 요청 수를 다 썼습니다. 한 시간 안에 풀립니다":
		"GitHub's hourly request limit is used up. It resets within an hour",
	"토큰에 권한이 없습니다 (필요: {0}). GitHub의 토큰 설정에서 켜 주세요":
		"The token lacks permission (needs: {0}). Turn it on in GitHub's token settings",
	"저장소가 보이지 않습니다. 이름과, 토큰에 이 저장소를 넣었는지 확인해 주세요":
		"Repository not visible. Check the name, and that the token includes this repository",
	"GitHub 오류 {0}": "GitHub error {0}",
	"{0}: 감시가 꺼져 있어 새 실행은 기록되지 않습니다": "{0}: the monitor is off, so new runs are not recorded",
	"서버 키를 모릅니다. 터미널에서 ssh {0}를 한 번 해 주세요": "Unknown host key. Run ssh {0} once in a terminal",
	"키 로그인이 안 됩니다. ssh-add나 IdentityFile을 확인해 주세요": "Key login failed. Check ssh-add or IdentityFile",
	"연결되지 않습니다. VPN을 확인해 주세요": "Cannot connect. Check your VPN",
	"서버에 감시 에이전트가 없습니다": "The monitor is not installed on the server",
	"알 수 없는 오류": "Unknown error",
	"{0}: GPU {1}장을 쓰고 있습니다 (지금 한도 {2}장)": "{0}: using {1} {1:GPU|GPUs} (current limit {2})",
	"{0}: {1}시간째 도는 실행이 있습니다 (한도 {2}시간): {3}": "{0}: a run has been going for {1} h (limit {2} h): {3}",
	"{0}: 오늘 {1} GPU시간을 썼습니다 (한도 {2})": "{0}: {1} GPU hours used today (limit {2})",
	"{0}: 설정에 없는 서버입니다": "{0}: this server is not in the settings",
	"공개된 웹 주소가 아님": "not a public web address",
	"주소가 계속 옮겨감": "too many redirects",
	"페이지가 너무 큼": "page too large",
	"{0} 일정에서 알아보지 못한 줄: {1}": "Unreadable line in the {0} calendar: {1}",
	"일정에서 알아보지 못한 줄: {0}": "Unreadable line in the calendar: {0}",

	// 허락 카드와 막은 까닭
	예: "Yes",
	아니요: "No",
	실행: "Run",
	"실행하지 않음": "Don't run",
	"이번 답 동안 모두 허락": "Allow all for this answer",
	"답하지 않음": "Don't answer",
	"보내지 않음": "Don't send",
	승인: "Approve",
	"승인하지 않음": "Don't approve",
	"되돌릴 수 없는 일입니다. {0}": "This cannot be undone. {0}",
	"되돌릴 수 없는 일입니다. {0}.\n\n  {1}\n\n실행할까요?": "This cannot be undone. {0}.\n\n  {1}\n\nRun it?",
	"{0}.\n\n{1}\n\n실행할까요?": "{0}.\n\n{1}\n\nRun it?",
	"{0}가 허락을 묻습니다": "{0} asks for approval",
	"공유 서버 규칙으로 막았습니다: {0}.\n{1}": "Blocked by a shared server rule: {0}.\n{1}",
	"공유 서버 규칙으로 막았습니다: {0}. {1}": "Blocked by a shared server rule: {0}. {1}",
	"파일을 영구히 지웁니다": "Permanently deletes files",
	"찾은 파일을 영구히 지웁니다": "Permanently deletes the files it finds",
	"git에 없는 파일을 지웁니다": "Deletes files that are not in git",
	"커밋하지 않은 변경을 버립니다": "Discards uncommitted changes",
	"git 저장소 밖으로 보냅니다": "Pushes the git repository outside",
	"다른 컴퓨터로 파일을 보냅니다": "Sends files to another computer",
	"인터넷으로 데이터를 보냅니다": "Sends data over the internet",
	"공개 저장소·서비스에 올립니다": "Publishes to a public registry or service",
	"메일을 보냅니다": "Sends mail",
	"공유 서버 {0}에 명령이나 파일을 보냅니다": "Sends a command or file to the shared server {0}",
	"공유 서버에서 관리자 권한을 쓰지 않습니다": "No admin rights on a shared server",
	"공유 서버에 전역 설치를 하지 않습니다": "No global installs on a shared server",
	"공유 서버에서 프로세스·서비스를 멈추지 않습니다": "No stopping processes or services on a shared server",
	"다른 사람 폴더일 수 있는 경로입니다": "This path may be someone else's folder",
	"다른 사람의 프로세스가 보이는 명령입니다": "This command shows other people's processes",
	"공유 서버의 파일을 바꿉니다": "Changes files on the shared server",
	"연구원님 홈 밖을 읽습니다": "Reads outside your home folder",
	"공유 서버에서 도구를 씁니다": "Uses a tool on the shared server",
	"공유 서버에서 명령을 실행합니다": "Runs a command on the shared server",

	// 볼트 정리 (vault/organize.ts)
	허락: "Allow",
	"바꾸지 않음": "Don't change",
	"(지움)": "(removed)",
	"새 노트를 만듭니다.\n\n{0}\n\n{1}\n\n만들까요?": "Creates a note.\n\n{0}\n\n{1}\n\nCreate it?",
	"볼트에서 명령을 실행합니다. 노트가 바뀔 수 있고, 바뀌기 전의 글은 남지 않습니다.\n\n  {0}\n\n실행할까요?":
		"Runs a command in the vault. It can change notes, and the old text is not kept.\n\n  {0}\n\nRun it?",
	"고치기 전": "before edit",
	"{0}의 글을 고칩니다.\n\n지금:\n{1}\n\n바꾼 뒤:\n{2}\n\n고칠까요?":
		"Edits {0}.\n\nNow:\n{1}\n\nAfter:\n{2}\n\nGo ahead?",
	"\n링크를 고칠 노트 {0}개: {1}": "\nUpdates links in {0} {0:note|notes}: {1}",
	"노트를 옮깁니다.\n\n{0}\n→ {1}{2}\n\n옮길까요?": "Moves a note.\n\n{0}\n→ {1}{2}\n\nMove it?",
	"노트를 볼트의 .trash 폴더로 옮깁니다. 거기서 되살릴 수 있습니다.\n\n{0}\n\n옮길까요?":
		"Moves a note to the vault's .trash folder. You can bring it back from there.\n\n{0}\n\nMove it?",

	// 에이전트에게 보낸 일 (work/)
	"{0}\n\n폴더: {1}\n보낼 말: {2}\n\n보낼까요?": "{0}\n\nFolder: {1}\nMessage: {2}\n\nSend it?",
	"서버에서 이 세션을 찾지 못했습니다": "Session not found on the server",
	"그사이 세션이 켜지거나 꺼졌습니다. 다시 보내 주세요":
		"The session was opened or closed meanwhile. Please send again",
	"{0} 명령이나 작업 폴더를 찾지 못했습니다": "Could not find the {0} command or the work folder",
	"{0}가 답하지 않고 꺼졌습니다": "{0} exited without answering",
	"공유 서버 {0}에 접속해 새 Claude 세션을 켭니다.":
		"Connects to the shared server {0} and starts a new Claude session.",
	"공유 서버 {0}에 접속해 이 세션을 다시 켭니다.": "Connects to the shared server {0} and resumes this session.",
	"공유 서버 {0}에 접속해, 켜져 있는 세션에 보냅니다. 그 뒤의 허락은 그 세션의 창에서 하고, GLaDOS의 서버 규칙은 걸리지 않습니다.":
		"Connects to the shared server {0} and sends to the open session. Approvals after that happen in that session's window, and GLaDOS's server rules do not apply.",
	"이 계획대로 할까요?\n\n{0}": "Go ahead with this plan?\n\n{0}",
	"Claude가 위험할 수 있다고 봅니다": "Claude thinks this may be risky",
	"켜져 있는 세션에는 /로 시작하는 명령을 보낼 수 없습니다. 그 세션의 창에서 적어 주세요":
		"Commands starting with / cannot be sent to an open session. Type it in that session's window",
	"Windows에서 켜져 있는 세션에는 보낼 수 없습니다. 그 창에서 직접 적거나, 세션을 닫고 보내 주세요":
		"Cannot send to a session that is open on Windows. Type in its window, or close it and send again",
	"이 세션의 입력함을 찾지 못했습니다. 세션이 꺼졌거나 Claude Code가 2.1.224보다 옛 버전입니다":
		"Could not find this session's inbox. The session was closed, or Claude Code is older than 2.1.224",
	"공유 서버 {0}에 접속해 새 Codex 세션을 켭니다.":
		"Connects to the shared server {0} and starts a new Codex session.",
	"공유 서버 {0}에 접속해 이 Codex 세션을 다시 켭니다. 다른 창에 열려 있으면 그 세션에 넣고, 그때는 허락을 그 창에서 하고 GLaDOS의 서버 규칙은 걸리지 않습니다.":
		"Connects to the shared server {0} and resumes this Codex session. If it is open in another window, the message goes there; approvals then happen in that window, and GLaDOS's server rules do not apply.",
	"Codex에는 /로 시작하는 명령을 보낼 수 없습니다. Codex 창에서 적어 주세요":
		"Commands starting with / cannot be sent to Codex. Type it in the Codex window",
	"명령 · {0}": "Command · {0}",
	"파일 · {0}": "Files · {0}",
	"더 넓은 권한\n{0}": "Wider permissions\n{0}",
	"Codex가 권한을 더 달라고 합니다. {0}": "Codex asks for more permissions. {0}",
	"MCP 도구가 묻는 것은 웹에서 답할 수 없어 거절했습니다":
		"Questions from MCP tools cannot be answered on the web, so it was declined",
	"무엇을 하는지 직접 확인해 주세요": "Please check yourself what this does",
	"\n\nCodex의 설명: {0}": "\n\nCodex's explanation: {0}",
	"폴더: {0}\n{1}{2}": "Folder: {0}\n{1}{2}",
	"어떤 파일을 바꾸는지 알 수 없습니다": "Cannot tell which files it changes",
	"되돌릴 수 없는 일입니다. 파일을 지웁니다": "This cannot be undone. Deletes files",
	"파일 바꾸기\n{0}": "Change files\n{0}",
	"글로 답할 질문은 웹에서 답할 수 없습니다: {0}":
		"Questions that need a written answer cannot be answered on the web: {0}",

	// 터미널의 /exp (experiment/command.ts)
	"{0} ({1}) · 읽지 못함: {2}": "{0} ({1}) · could not read: {2}",
	"모두 끝남": "all done",
	"다음: {0} ({1})": "next: {0} ({1})",
	"{0} ({1}) · {2}/{3} 끝남 · {4}": "{0} ({1}) · {2}/{3} done · {4}",
	"볼트의 실험 목록과 진행 상태": "Experiments in the vault and their progress",
	"볼트 위치를 모릅니다. 환경 변수 GLADOS_VAULT에 Obsidian 볼트 폴더를 넣어 주세요.":
		"No vault yet. Put your Obsidian vault folder in the environment variable GLADOS_VAULT.",
	"실험이 없습니다 ({0})": "No experiments ({0})",
	"모델이 쓴 요약에 쓸 수 있는 문장이 없습니다": "The model's summary had no usable sentences",
};
