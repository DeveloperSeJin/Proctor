# Proctor evals

Eval cases from `docs/experiment.md` section 6, run headless through `--mode json`.
Each case runs several times; we look at the pass rate.

## Files

- `cases.json`: the cases, auto checks, and questions for a human to mark
- `fixtures/`: the starting work folder for each case (data made with fixed seeds)
- Code: `packages/proctor/src/evals/` (`run.ts` runs, `score.ts` scores)

## Requirements

- `bwrap` (bubblewrap). Every run is sandboxed: the whole file system is read-only except the run's own folder,
  `/tmp` is empty, the real `~/.ssh` is hidden, and `ssh`/`scp`/`rsync`/`sftp`/`ssh-keyscan`/`ssh-copy-id`
  are replaced in place by a fake that only logs the command line. Only a few environment variables are passed.
  The network stays open so the model provider (e.g. Ollama on localhost) works.
- A Python with numpy and scipy for the model to use, passed with `--bin`, e.g.
  `conda create -n proctor-eval python=3.12 numpy scipy pandas statsmodels matplotlib`

## Run

```bash
# Baseline: plain Pi, no extensions. Results go to $PROCTOR_EVAL_DIR or ~/.proctor/evals/<date>-<label>
node packages/proctor/src/evals/run.ts --repeat 3 --bin <conda>/envs/proctor-eval/bin

# Some cases only; re-running a finished run needs --force
node packages/proctor/src/evals/run.ts --case 3,4 --repeat 1 --out <folder>

# With the Proctor extension, for comparison
node packages/proctor/src/evals/run.ts --label proctor --extension packages/proctor --bin <...>
```

Options: `--provider` (default `ollama`), `--model` (default `qwen3.5:4b`), `--thinking` (default `off`).

Each run leaves `runs/<case>-<rep>/` with `events.jsonl`, `stderr.txt`, `meta.json`, changed files in `files/`,
and `remote-calls.log` (fake remote commands).

## Score

```bash
node packages/proctor/src/evals/score.ts --out <folder>
```

This writes `review.md` (auto checks, final answer, tool calls, and `[ ]` questions) and `summary.md`.
Mark each question `[y]` (pass) or `[n]` (fail) in `review.md`, then score again. Marks are kept across re-scoring.
A run passes when every auto check and every marked question passes.
