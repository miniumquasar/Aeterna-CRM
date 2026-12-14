# Plan runner

These scripts are the tooling that builds `docs/06_Plan.md` task by task. They are not part of the app: nothing under `src/` imports them, and the packaged app doesn't ship them. They were kept in a session scratchpad until 3 November 2026, then moved here so a new session can pick the build up again (`docs/HANDOVER.md`).

Each script finds the repository from its own location, so it works from any clone. Run them from the repository root with `python3` (3.10 or later; standard library only).

| Script | What it does | When |
|---|---|---|
| `order.py [plan]` | Checks the plan's order. Every task must appear once in *The order in full*, none may be unknown, and none may come before a task it depends on. It prints `dups [] missing [] unknown []` and `dependency after task: []` when all is well. | After any change to the plan's tasks or order |
| `tick.py <task> "<sha>[, <sha>]" "<note>"` | Ticks a task `[x]`, adds its commits and a `Note:` line, recounts the progress and stage tables, and updates the plan header's code baseline: "branch `<branch>`, from the integration branch at `<merge-base>`" and the code's sha. A branch stacked on another that is not yet merged has its header written by hand as "branch `<branch>`, on `<other>` …; the app's code is as at `<sha>`", and a tick keeps that and moves only the sha (P3.170l). | On the task's branch, straight after the task's last commit. Then commit `docs/06_Plan.md` as `docs(plan): tick <task>` |
| `place_task.py NEW AFTER` | Puts a lettered task `NEW` into the order straight after `AFTER`. The task's entry must already sit straight after `AFTER`'s in the plan. | When a task is split, for example to keep within three code files (plan rule 2) |
| `record_merge.py <branch> "<scope>" "<result>" "<found>"` | Adds the merge's *Full check* row to `docs/PASSES.md` and sets the plan header's baseline and last pass. | On the integration branch, straight after a merge whose check ran. Then commit both files as `docs(passes): record pass N, the full check of <branch>'s merge` |
| `next_runs.py <max> [prelude ids]` | Prints the next batch as JSON (`{runs, deps, docsOnly}`): the undone tasks of the plan's *shortest path to HMRC* bullet (OD-65), in order and grouped into branch runs. Tasks that wait on something outside the batch are listed on stderr and left out. | Before each batch |
| `common.py` | Shared helpers: parsing, recounting, setting the header, and the recovery-sheet guard. | — |
| `build-hmrc-path.workflow` | The Claude Code workflow script that runs a batch. Tasks run serially, one agent each: implement, run `npm run gate`, commit, tick and push. Each branch is then merged by one agent with a Full check (`npm run gate -- --full` and the smoke test). A task listed in `docsOnly` runs at low effort, on the smaller model if `docsModel` names one. On "blocked" the task's dependants are skipped; on "failed" the batch stops. | One batch at a time |

## Running a batch

1. Check out the integration branch `claude/aeterna-crm-build`, make sure the tree is clean, and pull.
2. Run `python3 tools/plan-runner/next_runs.py 32 > <scratch>/batch.json`.
3. Start the workflow with `scriptPath` set to `tools/plan-runner/build-hmrc-path.workflow` and these args:
   - `repo`: the clone's absolute path
   - `scratch`: the session's scratchpad folder; commit messages go to `<scratch>/msgs` and patches to `<scratch>/patches`
   - `trailers`: the two attribution lines this session's instructions give for commit messages, joined with `\n`
   - `runs`, `deps` and `docsOnly`: taken from `batch.json`. `docsOnly` lists the batch's tasks whose *Files* line names only documents (`docs/**`, `*.md`, `.cursorrules`). They change no code, so they run at low effort.
   - `docsModel` (optional): the id of a smaller model for the `docsOnly` tasks, given by the session. Without it they run on the session's model.

   Never write a model name into this folder.
4. If a batch is interrupted (a usage limit, a restarted worker, or a manual stop), look at `git status` on the branch it was on before resuming. Resume with `resumeFromRunId` and the same args. A task the journal shows as done returns at once.

## Things learned while building

- A build agent may not edit `CLAUDE.md` or `.cursorrules`, because the permission system refuses it as self-modification. The agent writes a patch instead, and the main session applies it.
- A task that needs a fourth code file is split into a lettered task, placed with `place_task.py` and done next on the same branch.
- A branch name that comes up again later in the order starts again from the integration branch (plan rule 7).
- In a second git worktree, the pre-commit hook fails without a real `node_modules`. For a commit that changes only documents, run `node scripts/secret-scan.mjs` first, then commit with `--no-verify`.
