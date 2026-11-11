export const meta = {
  name: 'build-hmrc-path',
  description: 'Build the plan tasks on the HMRC path one branch at a time: implement, gate, commit and tick each task, then merge each branch with one Full check',
  whenToUse: 'Building a chunk of docs/06_Plan.md tasks in the order OD-65 sets, serially, on the AETERNA CRM repo',
  phases: [{ title: 'Build', detail: 'one agent per task: implement, gates, commit, tick, push' }, { title: 'Merge', detail: 'one agent per branch: full check, merge, record the pass' }],
}

// Arguments: { repo, scratch, trailers, runs: [{ branch, tasks }], deps: { task: [tasks it waits on] }, docsOnly: [tasks], docsModel }.
// repo: the clone's path; scratch: a scratch folder for commit messages and logs (the session's scratchpad);
// trailers: the two attribution lines the session gives for commits. runs and deps come from
// `python3 tools/plan-runner/next_runs.py <max tasks>`. docsOnly lists the tasks whose Files line names
// only documents; they run at low effort, and on the smaller model docsModel names when the session gives
// one (this folder never holds a model's name). See tools/plan-runner/README.md.
const REPO = args.repo
const TOOLS = `${REPO}/tools/plan-runner`
const SCRATCH = `${args.scratch}/msgs`
const INTEG = 'claude/aeterna-crm-build'
const TRAILERS = args.trailers
const DOCS_ONLY = new Set(Array.isArray(args.docsOnly) ? args.docsOnly : [])
const DOCS_MODEL = typeof args.docsModel === 'string' && args.docsModel ? args.docsModel : undefined
if (!REPO || !args.scratch || !TRAILERS || !Array.isArray(args.runs)) throw new Error('args needs repo, scratch, trailers and runs')

const TASK_SCHEMA = {
  type: 'object',
  properties: {
    task: { type: 'string' },
    status: { type: 'string', enum: ['done', 'blocked', 'failed'] },
    commits: { type: 'array', items: { type: 'string' } },
    newTasks: { type: 'array', items: { type: 'string' }, description: 'lettered tasks split off and done in this step' },
    tests: { type: 'string', description: 'e.g. "npm run gate passes; smoke passed" or "documents only"' },
    summary: { type: 'string', description: 'two or three plain sentences: what was built, anything left, or why blocked/failed' },
  },
  required: ['task', 'status', 'summary'],
}
const MERGE_SCHEMA = {
  type: 'object',
  properties: {
    branch: { type: 'string' },
    status: { type: 'string', enum: ['merged', 'failed'] },
    mergeCommit: { type: 'string' },
    pass: { type: 'string', description: 'the pass number recorded, or "none (documents only)"' },
    tests: { type: 'string' },
    summary: { type: 'string' },
  },
  required: ['branch', 'status', 'summary'],
}

function branchSetup(branch) {
  return `Branch: \`${branch}\`. First run \`git -C ${REPO} status\`. If you are already on \`${branch}\` with a clean tree, carry on. If the tree has uncommitted changes left by an interrupted earlier attempt at this same task, read them and keep what is right for the task (otherwise \`git stash push -m <why>\`). If the tree has someone else's changes on another branch, stop and return "failed". Otherwise make sure the tree is clean, then: \`git fetch origin ${INTEG}\`; if \`${branch}\` exists (locally or on origin) with commits that are not in \`origin/${INTEG}\`, check it out and pull it; otherwise start it fresh with \`git checkout -B ${branch} origin/${INTEG}\` (a branch name met again starts again from the integration branch, plan rule 7; a \`--force-with-lease\` push is fine only when the old remote branch holds nothing but already-merged history). Make sure \`git config --get-all remote.origin.fetch\` includes \`+refs/heads/${branch}:refs/remotes/origin/${branch}\`, adding it with \`git config --add remote.origin.fetch ...\` if not.`
}

function taskPrompt(run, t) {
  return `You are building one task of the AETERNA CRM plan in the git repository at ${REPO} (Electron 41, React, TypeScript, Tailwind, vitest, better-sqlite3/SQLCipher). The owner asked on 2 Nov 2026 for the app to be built as fast as possible with HMRC first and reviews after the build (OD-64, OD-65, OD-66 in docs/06_Plan.md; CLAUDE.md and .cursorrules are amended to match). Do exactly one task: ${t}.

${branchSetup(run.branch)}

1. Read the task. If \`grep -n "^- \\[x\\] ${t} " docs/06_Plan.md\` finds it already ticked (an earlier, interrupted attempt finished it), make sure its commits are pushed and return "done" with them. Otherwise \`grep -n "^- \\[ \\] ${t} " docs/06_Plan.md\` gives its line; read from there to the next blank line (Why, Files, Depends on, Acceptance, Verify, Branch, Commit). docs/06_Plan.md is large, so never read it whole: read its rules (lines 9-31), the rows of the decisions the task names (\`grep -n "^| OD-NN |"\`), and any task it refers to. Read what its Why cites in docs/07_Onboarding_Corrections.md and docs/01-05 by heading or grep, and the code files it names and their neighbours, so you follow the codebase's patterns. If the task's entry says it depends on a task that is not ticked [x], check whether that task is really needed; if it is, return "blocked".
2. Implement it so its Acceptance holds. Change at most three code files (plan rule 2: any file outside docs/** that is not *.md counts, tests included; documents don't count). If it truly needs a fourth, split: add a lettered task (${t}a, or the next free letter) with a full entry (Why, Files, Depends on, Acceptance, Verify, Branch \`${run.branch}\`, Commit) straight after this task's entry in docs/06_Plan.md, run \`python3 ${TOOLS}/place_task.py <new id> ${t}\`, and do it straight after this one on the same branch, committed and ticked on its own; list it in newTasks. Keep UI components visual-only (CLAUDE.md, State Separation). Change the schema only through a new migration in the owning range, described in docs/05_Schema.md and src/shared/contracts/import-dictionary.ts in the same task (CLAUDE.md). Tests use fixtures and fakes, never the network: no real HMRC or Companies House calls. A screen should follow the existing design-system components (src/renderer/src/components/ui) and docs/03_UI_Spec.md.
3. Run the gates and make them pass: \`npm run gate\` (typecheck, cached lint and the tests related to the files this branch changed; it prints one line a check, and a failing check's failing lines only), and \`npm run smoke\` when anything a person sees changed (run it under \`xvfb-run -a\` if it needs a display), plus the task's own Verify commands. The full \`npm test\` and the app build are not run per task: they run once, at the branch's merge (CLAUDE.md, Verification gates, the ruling of 10 November 2026). Fix what fails. Never weaken, skip or delete a test to get through, and never commit with a gate failing. If the task changes only documents (\`git diff --name-only\` lists only docs/** and *.md, or CLAUDE.md and .cursorrules), the gates needn't run: say "documents only".
4. Commit with the task's Commit line as the subject and a short body, the message ending with exactly these two lines:
${TRAILERS}
Write the message to a file under ${SCRATCH} (mkdir -p it) and use \`git commit -F <file>\`. The pre-commit hook runs a secret scan, typecheck and lint.
5. Tick it: \`python3 ${TOOLS}/tick.py ${t} "<short sha>[, <short sha>]" "<note>"\`. The note says in one or two sentences what was built, then the gates' results, for example "Gates on abc1234: npm run gate (typecheck, lint, related tests) and smoke pass.", and anything left undone and why. Then \`python3 ${TOOLS}/order.py docs/06_Plan.md\` must report no dups, missing, unknown or dependency problems. Commit docs/06_Plan.md as \`docs(plan): tick ${t}\` with the same two trailer lines, and push: \`git push -u origin ${run.branch}\` (on a network error retry up to 4 times, waiting 2, 4, 8, 16 s).

Never commit the master workbook, database-key.json, a licence signing key or its passphrase, a recovery sheet or real client data, and never write the recovery sheet's warning sentence into any file. Never name a model in a commit or a file except in the trailer above. Never commit to ${INTEG} or main in this step.

A build agent may not edit CLAUDE.md or .cursorrules (the permission system refuses it as self-modification): if the task needs them changed, write the change as a patch under ${args.scratch}/patches/, leave the task unticked and return "blocked" naming the patch, and the main session applies it.

If the task can't be done now, because it needs something only the owner or HMRC can give (credentials, an approval, a decision not recorded) or a dependency isn't really in place, don't fake it: leave it unticked, discard partial work (\`git stash -u\` then \`git stash drop\`, or \`git checkout -- . && git clean -fd\` on files you created), and return status "blocked" with the reason. If the gates fail and you can't fix them, discard your changes the same way and return "failed" with the error. Otherwise return "done".`
}

function mergePrompt(run, doneTasks) {
  return `Merge branch \`${run.branch}\` of ${REPO} into the integration branch \`${INTEG}\`, with one Full check (CLAUDE.md, Passes; docs/PASSES.md "Kinds of pass"; OD-64 records a branch's checks once, at its merge). Tasks done on it: ${doneTasks.join(', ')}.

1. \`git checkout ${run.branch}\`; the tree must be clean and the branch pushed. \`git fetch origin ${INTEG}\`. If origin/${INTEG} has commits the branch lacks, merge it into the branch first and resolve any conflict (in docs/06_Plan.md keep both sides' ticks and notes, then run \`python3 ${TOOLS}/order.py docs/06_Plan.md\`, which must report no problems).
2. If \`git diff --name-only origin/${INTEG}...HEAD\` lists only documents (docs/**, *.md, .cursorrules), skip the check: no pass is recorded, and the merge message says "documents only". Otherwise run the Full check on the branch head: \`npm run gate -- --full\` (typecheck, lint, the full npm test and electron-vite build; one line a check, and a failing check's failing lines only; the test count for the record is the "Tests" line of \`npm test\`'s output if you need it) and \`npm run smoke\` (under \`xvfb-run -a\` if it needs a display), then look at the smoke screenshots of any screen these tasks changed. Fix a failure on the branch with a \`fix(scope): ...\` commit, push, and run the check again.
3. \`git checkout ${INTEG} && git pull --ff-only origin ${INTEG}\`, then \`git merge --no-ff ${run.branch} -F <file>\` with the subject "Merge ${run.branch}: <what it brings, in a few words>", a body listing the tasks, and these two lines at the end:
${TRAILERS}
(write message files under ${SCRATCH}). If a check ran, then on ${INTEG} run \`python3 ${TOOLS}/record_merge.py ${run.branch} "<scope: the tasks and what they changed, one or two sentences>" "<result, e.g. npm run gate -- --full passes: typecheck, lint, the full npm test (N of N) and electron-vite build; npm run smoke passes>" "<what was found and fixed on the branch before the merge, or Nothing>"\`, and commit docs/PASSES.md and docs/06_Plan.md as \`docs(passes): record pass <n>, the full check of ${run.branch}'s merge\` with the two trailer lines. Push: \`git push -u origin ${INTEG}\` (retry up to 4 times on a network error).

Never force-push ${INTEG} or main, and never rewrite their history. Never commit secrets or real client data, or the recovery sheet's warning sentence. Return "merged" with the merge commit and the pass number, or "failed" with the reason, leaving ${INTEG} as it was (abort an unfinished merge with \`git merge --abort\`).`
}

const runs = args.runs
const deps = args.deps || {}
const blocked = new Set()
const results = []
let n = 0
const total = runs.reduce((a, r) => a + r.tasks.length, 0)
for (const run of runs) {
  const doneTasks = []
  for (const t of run.tasks) {
    n++
    if ((deps[t] || []).some((d) => blocked.has(d))) {
      blocked.add(t)
      results.push({ task: t, status: 'skipped', summary: 'depends on a blocked task' })
      log(`${n}/${total} ${t}: skipped (depends on a blocked task)`)
      continue
    }
    const light = DOCS_ONLY.has(t) ? { effort: 'low', ...(DOCS_MODEL ? { model: DOCS_MODEL } : {}) } : {}
    const r = await agent(taskPrompt(run, t), { label: t, phase: 'Build', schema: TASK_SCHEMA, ...light })
    if (!r) {
      log(`${t}: the agent stopped; ending this chunk`)
      return { results, stoppedAt: t, reason: 'agent stopped' }
    }
    results.push(r)
    log(`${n}/${total} ${t}: ${r.status}. ${(r.summary || '').slice(0, 160)}`)
    if (r.status === 'done') {
      doneTasks.push(t)
      for (const x of r.newTasks || []) doneTasks.push(x)
    } else if (r.status === 'blocked') {
      blocked.add(t)
    } else {
      return { results, stoppedAt: t, reason: r.summary }
    }
  }
  if (doneTasks.length === 0) continue
  const m = await agent(mergePrompt(run, doneTasks), { label: `merge ${run.branch}`, phase: 'Merge', schema: MERGE_SCHEMA })
  if (!m) return { results, stoppedAt: `merge ${run.branch}`, reason: 'agent stopped' }
  results.push(m)
  log(`merge ${run.branch}: ${m.status}. ${(m.summary || '').slice(0, 160)}`)
  if (m.status !== 'merged') return { results, stoppedAt: `merge ${run.branch}`, reason: m.summary }
}
return { results, blocked: [...blocked] }
