# The development signing key — for development only

`development-signing-key.json` is a licence signing key whose private half is
committed here **on purpose**, so anyone on the team can make test licence keys:

```
npm run licence -- issue --dev --firm "Made Up Accountants Ltd"
npm run licence -- issue --dev --firm "Made Up Accountants Ltd" --starts 2026-01-01 --term 30d
npm run licence -- list --dev
```

Because anyone can sign with it, it proves nothing, and so:

- **An installed AETERNA CRM never trusts it.** Only a copy run from source
  (`npm run dev`, the smoke test: anything that loads the project folder)
  accepts its keys. An installed copy refuses them with "This is a development
  key, made for testing AETERNA CRM". `installedCopy(app)` in
  `src/main/app/runtime.ts` decides which is which: a copy is installed when
  `app.isPackaged` is true or when it loads from an `app.asar`, so renaming an
  installed copy's program file to `electron.exe` (which makes
  `app.isPackaged` false) doesn't make it trust this key
  (`docs/04_TRD.md` §9.13).
- It is **never written into `src/main/licence/public-keys.ts`**: `trust-file`
  skips it, and `init` refuses its signing-key id, 15.
- Its keys show as development keys on the Licence screen and in `verify`.

`--dev` keeps its own register in `<LICENCE_HOME>/development/register.jsonl`
(by default `~/.aeterna-licensing/development/`), apart from the real one.

The real signing key is made with `npm run licence -- init`, is sealed with a
passphrase, and lives outside the repository. Never put it here. See
`../README.md` for the vendor runbook.
