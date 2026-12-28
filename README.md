<div align="center">

<img src="packages/proctor/media/eye.gif" width="260" alt="The Proctor eye opening and looking around">

# Proctor

A research record keeper that runs on your own machine.

[![License: MIT](https://img.shields.io/badge/license-MIT-4d7cff)](LICENSE)
[![Node.js 22.19+](https://img.shields.io/badge/node-22.19%2B-4d7cff)](https://nodejs.org)
[![Based on Pi](https://img.shields.io/badge/based%20on-Pi-4d7cff)](https://github.com/earendil-works/pi)
![Status: early development](https://img.shields.io/badge/status-early%20development-8e9196)

[What it does](#what-it-does) · [Quick start](#quick-start) · [Your data](#your-data) · [Development](#development)

</div>

You run the experiments with Claude Code and Codex. Proctor reads what those agents did and said, and turns it into one record per project in your Obsidian vault.

![A tour of Proctor: today, a project, its tasks, a new note with an equation, the agents and the venues](packages/proctor/media/tour.gif)

<div align="center"><sub>Recorded from the real app with made-up example data. The interface is in English and Korean.</sub></div>

## What it does

- **See every agent in one place.** Proctor lists your Claude Code and Codex sessions from this computer, WSL and your servers over SSH. For each one it shows the state, the last answer and, for Claude Code, the command that is running.
- **Talk to them from the browser.** Pick an open session or start a new one, type, and press Enter. Requests for permission come back as cards. If the session is open in another window, you answer them there.
- **Get a daily work log.** Sessions, experiment runs, git commits and pull requests become one Markdown page per project per day.
- **Keep results traceable.** Reported results are copied word for word. In the progress summary, every sentence shows its source, and a sentence with a number that is not in its source is dropped.
- **See a year at a glance.** The Today screen has a contribution graph of your notes, finished tasks, sessions, runs and commits. Click a day to open what was recorded.
- **Write notes and plan.** Research notes have a calendar, LaTeX and pasted images. Tasks and events sit next to them.
- **Track conference deadlines.** Pick a venue and link it to a project. Proctor can check the official site once a day for new dates.
- **Ask about your records.** Chat in the browser or the terminal with the model you choose, including a small local one.

Proctor does not run experiments or hand out work on its own. You decide what each agent does.

## How it fits together

```mermaid
flowchart TB
    you([You]) -->|start and instruct| agents[Claude Code · Codex]
    agents -->|session files| proctor{{Proctor}}
    git[git · GitHub] -->|commits, pull requests| proctor
    servers[Your servers] -->|session and run logs| proctor
    proctor -->|Markdown| vault[(Obsidian vault)]
    vault <-->|read and edit| you
```

## Quick start

You need [Node.js](https://nodejs.org) 22.19 or newer, git, and a folder for your vault.

```bash
git clone https://github.com/DeveloperSeJin/Proctor.git
cd Proctor
npm ci --ignore-scripts
npm run build
./proctor
```

On Windows, use `.\proctor` for the last line.

Your browser opens by itself. It starts in Korean: open **설정** (Settings) at the bottom left, set **언어 · Language** to English and press **저장** (Save). Then choose your vault folder. The model, WSL folders and servers are set on the same page.

The daily work logs that Proctor writes to the vault are in Korean in both languages.

> [!NOTE]
> On start, Proctor writes work logs for the last 30 days into the vault you chose. To start without that, run `./proctor --no-daily`.

| Command | What it does |
|---|---|
| `./proctor` | Open the web screen. Stop it with Ctrl+C |
| `./proctor chat` | Chat in the terminal |
| `./proctor --no-engine` | Open the web screen without the chat model |
| `./proctor --port 9000` | Use another port (default 8787) |

## Your data

- **Ask to see it, and it opens.** Say "show me the introduction" and Proctor finds that section in your notes and opens it on the screen.
- **It tidies your notes when you ask.** It can edit, add to, move and delete notes. Before your own text changes, you see the old and new text and decide. The old version is kept in the vault's `.trash` folder.
- **The vault is the original.** Records are plain Markdown that you can edit in Obsidian. If a file changed in the meantime, Proctor does not overwrite it.
- **The web screen stays on your machine.** It listens on `127.0.0.1` only and needs a token that changes on each start.
- **It asks before anything irreversible:** permanent deletion, sending data out, or starting a run on a shared server.
- **Connections are yours to set.** GitHub is read only when you set `PROCTOR_GITHUB_TOKEN`, and servers only when you add them. The daily venue check can be turned off. Your chat goes to whichever model you choose.
- **Secrets are masked.** Keys, passwords, user names and server addresses are hidden before a session is copied into a log.

The vault looks like this:

```text
vault/
├── 10_Projects/
│   └── Tiny Rerankers/
│       ├── _project.md      goals, code folders, target venues
│       ├── tasks.md         Obsidian Tasks format
│       ├── calendar.md      one event per line
│       ├── log/             research notes
│       ├── experiments/     daily work logs
│       └── attachments/     pasted images
└── 40_Venues/               conference and journal dates
```

## Development

```bash
(cd packages/proctor && npm test)   # Proctor tests
npm run check                      # lint, types and repository checks
```

Proctor code lives in [`packages/proctor`](packages/proctor), where the [package README](packages/proctor/README.md) lists every file. Design documents are in [`docs/`](docs). Both are in Korean.

Proctor is a fork of [Pi](https://github.com/earendil-works/pi), which provides the agent engine and the terminal interface. Pi's original README is kept as [`PI-README.md`](PI-README.md).

## Name

A proctor watches a test and writes down what happens. The project was called GLaDOS until December 2026, and settings saved under that name keep working. It is not affiliated with Valve and does not use Portal's logo, artwork, dialogue or voice.

## License

[MIT](LICENSE). Pi's copyright notice is kept in the license file.
