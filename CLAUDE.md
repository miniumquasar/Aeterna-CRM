# Working on AETERNA CRM

- Read `docs/ARCHITECTURE.md`, `docs/BUILDING.md` and `docs/DOMAINS.md` before changing code.
- **Passes.** Every check, review or installer build is a pass and is recorded in `docs/PASSES.md` before moving on. Run one pass per state of the code. Before starting a pass, run `git diff --stat <last-pass-commit> HEAD -- . ':!docs/PASSES.md'` with the last commit in that log. If it prints nothing, nothing has changed, so don't run the pass again; say so and point to the logged result.
- The repository is public: never commit the master workbook, `database-key.json`, a licence signing key from `~/.aeterna-licensing`, a printed recovery sheet or real client data.
