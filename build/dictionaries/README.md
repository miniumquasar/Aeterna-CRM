# Spelling dictionaries

`en-GB-10-1.bdic` is Chromium's British English Hunspell dictionary, taken
unchanged from Electron's `hunspell_dictionaries.zip` for the Electron version
in package.json (<https://github.com/electron/electron/releases>). It is
packaged into `resources/dictionaries/` and copied into the profile's
`Dictionaries` folder at start-up (`src/main/release/spellcheck.ts`), so the
spelling checker works without ever downloading from Chromium's servers: the app
stays offline. macOS uses its own spelling checker and needs no file.

After raising the Electron version, fetch the zip for the new version and
replace the file if its name or contents changed.
