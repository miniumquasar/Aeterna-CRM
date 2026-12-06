#!/usr/bin/env node
/**
 * Writes THIRD-PARTY-NOTICES.txt, the third-party notices a firm reads: every component the packaged app ships, each
 * with its version, its licence and the licence's full text (docs/06_Plan.md P4.27c, GAP-TRD-04).
 *
 *   node scripts/release/notices.mjs <unpacked app folder> [project folder]
 *   e.g. node scripts/release/notices.mjs release/win-unpacked
 *
 * electron-builder runs afterPack() below as its afterPack hook (electron-builder.yml), once app.asar is built and
 * before the installer is made, so the file is in the folder the app is installed in, beside Electron's own licence
 * (LICENSE.electron.txt) and Chromium's notices (LICENSES.chromium.html), which electron-builder ships there and this
 * file points at rather than repeats. The project folder (package-lock.json, node_modules, src/) is this repository
 * unless given.
 *
 * The components are the SBOM's, from the same function (shippedPackages() in sbom.mjs): the packages packed in
 * app.asar, Electron, and the libraries Vite bundles into out/. Each package's text is its own licence file in
 * node_modules (LICENSE, LICENCE or COPYING, in any case, with any extension or suffix: LICENSE.md, license,
 * LICENSE-MIT …), every one where it has more than one. A package with none gets the standard text of the licence its
 * package.json names, with the copyright line taken from its author field, marked as such. A package whose
 * package.json gives no licence npm can read is settled in SETTLED below, by name and version, with where its licence
 * was read. A shipped package with no licence id, no licence file and no entry there, or whose licence has no standard
 * text here, stops the script (exit 1), naming it, so a new dependency can't ship without its notice.
 *
 * A package's licence file covers its own code, not what its compiled module (a .node file) builds in from other
 * projects: the database module compiles SQLite3 Multiple Ciphers and the cryptographic code it carries into itself.
 * BUILT_IN below lists that code, by the package's name and version, each part with its licence and, where the licence
 * asks for it, its text, read from the package's own native source (P4.27g). A package that packs a .node file in
 * app.asar with no entry there stops the script too, naming the file.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { asarHeader, packedPackages, packedPlaces, shippedPackages } from './sbom.mjs'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

/** The file's name, in the folder the app is installed in. */
export const NOTICES_FILE = 'THIRD-PARTY-NOTICES.txt'
/** Electron's licence and Chromium's notices, which electron-builder puts in that folder. */
export const ELECTRON_FILES = ['LICENSE.electron.txt', 'LICENSES.chromium.html']
/** A licence file's name: LICENSE, LICENCE or COPYING, in any case, with any extension or suffix. */
const LICENCE_FILE = /^(?:licen[cs]e|copying)(?:[.-][\w.-]*)?$/i

/**
 * @typedef {{ name: string, version: string, license?: unknown, licenses?: unknown, author?: unknown }} Manifest
 * @typedef {{ licence: string, read: string, says: string, standard?: string }} Settled
 * @typedef {{ name: string, licence: string, says: string, text?: string }} BuiltPart
 * @typedef {{ read: string, says: string, parts: BuiltPart[] }} BuiltIn
 * @typedef {{ name: string, version: string, licence: string, says: string, texts: { title: string, text: string }[], built?: BuiltPart[] }} Notice
 */

/** The standard texts of the licences a package with no licence file may name, given the copyright holder. */
export const STANDARD = {
  /** @param {string} holder */
  MIT: (holder) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`,
  /** @param {string} holder */
  ISC: (holder) => `ISC License

Copyright (c) ${holder}

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`
}

/**
 * Packages whose package.json gives no licence npm can read (the SBOM records none for them), settled by hand: by
 * name and version, so a new version is looked at again. `read` is where the licence was read (in node_modules, and
 * npm's registry); `says` is the sentence the notices give; `standard` names the standard text to give, if any.
 * @type {Record<string, Settled>}
 */
export const SETTLED = {
  // exceljs → unzipper → binary → buffers. Read on 6 Dec 2026.
  'buffers@0.1.1': {
    licence: 'NONE',
    read:
      'node_modules/buffers: package.json has no "license" or "licenses" field, README.markdown names no licence, and the package has no other file ' +
      'that does; npm view buffers license gives nothing for any of its six versions (0.1.1, the last, published in 2011)',
    says: 'The package states no licence: it ships no licence file, and neither its package.json nor its README names one.'
  },
  // exceljs → unzipper → binary → chainsaw. Read on 6 Dec 2026.
  'chainsaw@0.1.0': {
    licence: 'MIT',
    read:
      'node_modules/chainsaw/package.json: "license": "MIT/X11", the name npm packages of its day gave the MIT licence (not an SPDX id, so npm ' +
      'records none); its README.markdown names no licence, and binary@0.3.0, by the same author, which depends on it, says "MIT"',
    says: 'The package ships no licence file; its package.json names the licence "MIT/X11", the MIT licence. The text below is the standard MIT text, with the copyright line taken from its author field.',
    standard: 'MIT'
  }
}

/** sha2.c's own notice (Olivier Gay, BSD-3-Clause), as better-sqlite3-multiple-ciphers' deps/sqlite3/sqlite3.c gives it. */
export const SHA2_NOTICE = [
  'Copyright (C) 2005, 2007 Olivier Gay <olivier.gay@a3.epfl.ch>',
  'All rights reserved.',
  '',
  'Redistribution and use in source and binary forms, with or without',
  'modification, are permitted provided that the following conditions',
  'are met:',
  '1. Redistributions of source code must retain the above copyright',
  '   notice, this list of conditions and the following disclaimer.',
  '2. Redistributions in binary form must reproduce the above copyright',
  '   notice, this list of conditions and the following disclaimer in the',
  '   documentation and/or other materials provided with the distribution.',
  '3. Neither the name of the project nor the names of its contributors',
  '   may be used to endorse or promote products derived from this software',
  '   without specific prior written permission.',
  '',
  "THIS SOFTWARE IS PROVIDED BY THE PROJECT AND CONTRIBUTORS ``AS IS'' AND",
  'ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE',
  'IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE',
  'ARE DISCLAIMED.  IN NO EVENT SHALL THE PROJECT OR CONTRIBUTORS BE LIABLE',
  'FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL',
  'DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS',
  'OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)',
  'HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT',
  'LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY',
  'OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF',
  'SUCH DAMAGE.'
].join('\n')

/**
 * The code from other projects a package's compiled module builds in, which the package's own licence file doesn't
 * cover: by name and version, so a new version is read again. `read` is where it was read; `says` is the sentence the
 * package's entry adds; each part gives its licence, a sentence, and the licence's text where the licence asks for it.
 * @type {Record<string, BuiltIn>}
 */
export const BUILT_IN = {
  // The database module. Read on 6 Dec 2026.
  'better-sqlite3-multiple-ciphers@12.11.1': {
    read:
      'node_modules/better-sqlite3-multiple-ciphers: binding.gyp builds build/Release/better_sqlite3.node from src/better_sqlite3.cpp (its own code, under its LICENSE) ' +
      'and deps/sqlite3/sqlite3.c, the SQLite3 Multiple Ciphers 2.3.5 amalgamation of SQLite 3.53.2 (deps/update-sqlite3mc.sh), with deps/defines.gypi. The parts ' +
      'below are those whose functions nm finds in the module built on Linux; the Windows module packaged from the same source names the same ciphers. ' +
      "sqlite3.c's CSV, VSV, SHA-3, file, series, UUID, regexp, compression, SQL archive and zipfile extensions (with miniz) and its Tcl interface are not built",
    says: 'Its compiled module, build/Release/better_sqlite3.node, also holds the code from other projects listed after that, built from its deps/sqlite3/sqlite3.c, each with its licence and, where the licence asks for it, its text.',
    parts: [
      {
        name: 'SQLite3 Multiple Ciphers 2.3.5',
        licence: 'MIT',
        says:
          'By Ulrich Telle: the encryption extension and its ciphers (AES, ChaCha20, SQLCipher, RC4, Ascon and AEGIS), with code adapted from public-domain AES (Rijndael) and Ascon code. ' +
          'Its files say "License: MIT", with copyright years from 2006 to 2026, and give no licence text, so the text below is the standard MIT text with that copyright line.',
        text: STANDARD.MIT('2006-2026 Ulrich Telle')
      },
      {
        name: 'AEGIS (libaegis)',
        licence: 'MIT',
        says: 'By Frank Denis: the AEGIS ciphers. Its files say "Copyright: (c) 2023-2024 Frank Denis" and "SPDX-License-Identifier: MIT", and give no licence text, so the text below is the standard MIT text with that copyright line.',
        text: STANDARD.MIT('2023-2024 Frank Denis')
      },
      {
        name: 'SHA-2 (sha2.c: SHA-224, SHA-256, SHA-384 and SHA-512)',
        licence: 'BSD-3-Clause',
        says: 'By Olivier Gay. The text below is its own notice, which asks that a copy shipped as a program reproduce it.',
        text: SHA2_NOTICE
      },
      { name: 'SQLite 3.53.2', licence: 'public domain', says: 'Its authors disclaim copyright to it and place it in the public domain, so it asks for no notice.' },
      { name: 'MD5', licence: 'public domain', says: 'By Alexander Peslyak (Solar Designer), placed in the public domain; where that is void, its notice permits use and redistribution with no conditions.' },
      { name: 'SHA-1', licence: 'public domain', says: 'By Steve Reid, with changes by James H. Brown and others, each saying it is "100% Public Domain".' },
      { name: 'ChaCha20 and Poly1305', licence: 'public domain', says: 'Taken from the public-domain implementation in the sqleet project.' },
      { name: 'fast-pbkdf2', licence: 'CC0-1.0', says: 'By Joseph Birr-Pixton, who dedicated it to the public domain under CC0 1.0, which asks for no notice.' },
      {
        name: 'Argon2 and BLAKE2b',
        licence: 'CC0-1.0 OR Apache-2.0',
        says:
          "By Daniel Dinu, Dmitry Khovratovich, Jean-Philippe Aumasson and Samuel Neves, under CC0 1.0 or the Apache License 2.0, at the user's choice: used here under CC0 1.0, " +
          'which asks for no notice. Its encoding code is by Thomas Pornin, under CC0 1.0.'
      }
    ]
  }
}

/** The licence a package.json names, as an SPDX expression, or null. @param {Manifest} pkg @returns {string | null} */
export function declaredLicence(pkg) {
  const one = (/** @type {unknown} */ l) => (typeof l === 'string' ? l.trim() : l && typeof l === 'object' && 'type' in l && typeof l.type === 'string' ? l.type.trim() : '')
  const named = (Array.isArray(pkg.licenses) ? pkg.licenses : [pkg.license]).map(one).filter(Boolean)
  return named.length === 0 ? null : named.length === 1 ? named[0] : `(${named.join(' OR ')})`
}

/** The licence ids an SPDX expression names. @param {string} expression @returns {string[]} */
export function licenceIds(expression) {
  return expression
    .replace(/[()]/g, ' ')
    .split(/\s+/)
    .filter((t) => t !== '' && !/^(?:AND|OR|WITH)$/.test(t))
}

/** A package.json's author as one line (name <email> (url)), or null. @param {Manifest} pkg @returns {string | null} */
export function authorOf(pkg) {
  const a = pkg.author
  if (typeof a === 'string') return a.trim() || null
  if (!a || typeof a !== 'object' || !('name' in a) || typeof a.name !== 'string') return null
  const email = 'email' in a && typeof a.email === 'string' ? `<${a.email}>` : ''
  const url = 'url' in a && typeof a.url === 'string' ? `(${a.url})` : ''
  return [a.name, email, url].filter(Boolean).join(' ')
}

/** A component's name and version, split at the last at sign, so a scoped name keeps its own. @param {string} id */
const nameAndVersion = (id) => [id.slice(0, id.lastIndexOf('@')), id.slice(id.lastIndexOf('@') + 1)]
/** Components in order of name, then version. @param {string} a @param {string} b */
export const byName = (a, b) => {
  const [[an, av], [bn, bv]] = [nameAndVersion(a), nameAndVersion(b)]
  return an.localeCompare(bn, 'en') || av.localeCompare(bv, 'en', { numeric: true })
}
/** How a licence is shown: SPDX's NONE, a package that states none, in words as well. @param {string} licence */
const shown = (licence) => (licence === 'NONE' ? 'NONE: none stated' : licence)

/** A licence file's text: no byte-order mark, Unix line ends, no trailing blank lines. @param {string} file */
const readText = (file) => readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd()

/** The licence files at the top of a package's folder, in name order. @param {string} dir @returns {string[]} */
export function licenceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && LICENCE_FILE.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b))
}

/**
 * The standard texts of the licences `expression` names, with `pkg`'s author as the holder; throws when one has none.
 * @param {string} id the package, for the message
 * @param {string} expression
 * @param {Manifest} pkg
 */
function standardTexts(id, expression, pkg) {
  const holder = authorOf(pkg) ?? `the authors of ${pkg.name} (its package.json names none)`
  return licenceIds(expression).map((licence) => {
    const text = STANDARD[/** @type {keyof typeof STANDARD} */ (licence)]
    if (!text) throw new Error(`${id} ships no licence file, and there is no standard text here for ${licence}, the licence its package.json names`)
    return { title: `The standard ${licence} text`, text: text(holder) }
  })
}

/**
 * One component's notice, from its folder in node_modules, with what BUILT_IN says its compiled module builds in.
 * Throws, naming it, when it can't be given one.
 * @param {string} id `name@version`
 * @param {string} dir the package's folder
 * @returns {Notice}
 */
export function noticeOf(id, dir) {
  const own = ownNotice(id, dir)
  const built = BUILT_IN[id]
  return built ? { ...own, says: `${own.says} ${built.says}`, built: built.parts } : own
}

/**
 * A component's notice for its own code. Throws, naming it, when it can't be given one.
 * @param {string} id `name@version`
 * @param {string} dir the package's folder
 * @returns {Notice}
 */
function ownNotice(id, dir) {
  /** @type {Manifest} */
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const { name, version } = pkg
  const declared = declaredLicence(pkg)
  if (name === 'electron') {
    return { name, version, licence: declared ?? 'MIT', says: `Electron's own licence is in ${ELECTRON_FILES[0]}, and the notices for Chromium, which Electron is built on, are in ${ELECTRON_FILES[1]}, both in this folder.`, texts: [] }
  }
  const settled = SETTLED[id]
  if (settled) return { name, version, licence: settled.licence, says: settled.says, texts: settled.standard ? standardTexts(id, settled.standard, pkg) : [] }
  const files = licenceFiles(dir)
  if (files.length > 0) {
    const which = files.length === 1 ? `its own ${files[0]}` : `its own ${files.slice(0, -1).join(', ')} and ${files[files.length - 1]}`
    return { name, version, licence: declared ?? 'not named in its package.json', says: `The text below is ${which}.`, texts: files.map((f) => ({ title: f, text: readText(join(dir, f)) })) }
  }
  if (!declared) throw new Error(`${id} has no licence id in its package.json, no licence file and no entry in SETTLED`)
  const texts = standardTexts(id, declared, pkg)
  const kinds = `${licenceIds(declared).join(' and ')} licence${texts.length > 1 ? 's' : ''}`
  return { name, version, licence: declared, says: `The package ships no licence file: the text below is the standard text of the ${kinds} its package.json names, with the copyright line taken from its author field.`, texts }
}

/**
 * Where each `name@version` is installed under `root`: the shallowest place package-lock.json gives it that is there.
 * @param {string} root
 * @param {string[]} ids
 * @returns {Map<string, string>}
 */
export function packageDirs(root, ids) {
  /** @type {Record<string, { name?: string, version?: string }>} */
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages
  const wanted = new Set(ids)
  /** @type {Map<string, string>} */ const dirs = new Map()
  const places = Object.keys(lock).filter((p) => p.includes('node_modules/')).sort((a, b) => a.split('node_modules/').length - b.split('node_modules/').length || a.localeCompare(b))
  for (const place of places) {
    const id = `${lock[place]?.name ?? place.slice(place.lastIndexOf('node_modules/') + 'node_modules/'.length)}@${lock[place]?.version}`
    if (wanted.has(id) && !dirs.has(id) && existsSync(join(root, place, 'package.json'))) dirs.set(id, join(root, place))
  }
  return dirs
}

/**
 * The compiled modules (.node files) each package packed in an app.asar holds, by `name@version`: the files' paths in
 * the package, packed or unpacked, its own nested node_modules left to the packages there.
 * @param {string} asarPath
 * @returns {Map<string, string[]>}
 */
export function compiledModules(asarPath) {
  const header = asarHeader(readFileSync(asarPath))
  const places = packedPlaces(header)
  const ids = packedPackages(asarPath) // in the order of packedPlaces(), which it maps
  /** @type {(node: import('./sbom.mjs').AsarNode | undefined, prefix: string) => string[]} */
  const nodeFiles = (node, prefix) =>
    Object.entries(node?.files ?? {}).flatMap(([name, e]) => (name === 'node_modules' ? [] : e.files ? nodeFiles(e, `${prefix}${name}/`) : name.endsWith('.node') ? [`${prefix}${name}`] : []))
  /** @type {Map<string, string[]>} */ const found = new Map()
  places.forEach((place, i) => {
    /** @type {import('./sbom.mjs').AsarNode | undefined} */
    let node = header
    for (const part of place.split('/')) node = node?.files?.[part]
    const files = nodeFiles(node, '')
    if (files.length > 0) found.set(ids[i], files)
  })
  return found
}

/**
 * The file's text: a heading, what it holds, a list of the components, then each one's notice.
 * @param {Notice[]} notices
 * @param {{ name: string, version: string }} product
 */
export function noticesText(notices, product) {
  const rule = (/** @type {string} */ c) => c.repeat(78)
  const head = [
    `${product.name} ${product.version}: third-party notices`,
    '',
    `${product.name} is built with the open-source components listed below, each under its own licence. This file lists`,
    `every package the installer ships (${notices.length}), with its version, its licence and the licence's full text. Where a`,
    "package's compiled module holds code from other projects, its entry lists that code too, each with its licence and,",
    "where the licence asks for it, the licence's text.",
    '',
    `Electron's own licence is in ${ELECTRON_FILES[0]}, and the notices for Chromium, which Electron is built on, are`,
    `in ${ELECTRON_FILES[1]}, both in this folder, the folder ${product.name} is installed in.`,
    '',
    'Where a component ships no licence file, the text given is the standard text of the licence its package.json',
    'names, with the copyright line taken from its author field, and its entry says so.',
    '',
    `The typefaces ${product.name} bundles are font files, not packages: their licences are on its About screen, under`,
    'Notices.',
    '',
    `${product.name} itself is licensed to your firm under its end-user licence agreement, not under these licences.`,
    '',
    'Components',
    ...notices.map((n, i) => `${String(i + 1).padStart(4)}. ${n.name} ${n.version} (${shown(n.licence)})`)
  ]
  const body = notices.flatMap((n) => [
    '',
    rule('='),
    `${n.name} ${n.version}`,
    `Licence: ${shown(n.licence)}`,
    n.says,
    ...n.texts.flatMap((t) => [rule('-'), ...(n.texts.length > 1 ? [`${t.title}:`, ''] : []), t.text]),
    // Not "Licence:", which starts each package's line, and which the Windows job counts (P4.27e).
    ...(n.built ?? []).flatMap((b) => [rule('-'), `Built into it: ${b.name} (${b.licence})`, b.says, ...(b.text ? ['', b.text] : [])])
  ])
  return `${[...head, ...body].join('\n')}\n`
}

/**
 * Writes the notices into `folder` for the app whose app.asar is `asarPath`. Throws, naming every shipped package it
 * can't give a notice, and writes nothing then.
 * @param {string} folder the folder the app is installed from, which holds Electron's two files
 * @param {string} asarPath
 * @param {string} [root] the project folder, this repository unless given
 * @returns {{ file: string, count: number }}
 */
export function writeNotices(folder, asarPath, root = ROOT) {
  const missingFiles = ELECTRON_FILES.filter((f) => !existsSync(join(folder, f)))
  if (missingFiles.length > 0) throw new Error(`${folder} has no ${missingFiles.join(' or ')}, which the notices point at`)
  const { packed, electron, bundled } = shippedPackages(asarPath, root)
  const ids = [...new Set([...packed, electron, ...bundled])].sort(byName)
  const dirs = packageDirs(root, ids)
  const compiled = compiledModules(asarPath)
  /** @type {string[]} */ const problems = []
  /** @type {Notice[]} */ const notices = []
  for (const id of ids) {
    const dir = dirs.get(id)
    if (!dir) {
      problems.push(`${id} is not installed in ${join(root, 'node_modules')}`)
      continue
    }
    const modules = compiled.get(id)
    if (modules && !BUILT_IN[id]) {
      problems.push(`${id} ships compiled code (${modules.join(', ')}), and BUILT_IN names nothing built into it: read what its native source builds in, and add it`)
      continue
    }
    try {
      notices.push(noticeOf(id, dir))
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err))
    }
  }
  if (problems.length > 0) throw new Error(`no notice for ${problems.length} shipped package(s): ${problems.join('; ')}`)
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const file = join(folder, NOTICES_FILE)
  writeFileSync(file, noticesText(notices, { name: pkg.productName ?? pkg.name, version: pkg.version }))
  return { file, count: notices.length }
}

/**
 * electron-builder's afterPack hook: app.asar is built, the installer not yet made. On Windows and Linux the app's
 * folder holds Electron's two files; on macOS electron-builder moves them into the app's Contents/Resources.
 * @param {{ appOutDir: string, electronPlatformName: string, packager: { appInfo: { productFilename: string } } }} context
 * @param {string} [root] the project folder, this repository unless given (electron-builder gives only the context)
 */
export async function afterPack(context, root = ROOT) {
  const mac = context.electronPlatformName === 'darwin'
  const folder = mac ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources') : context.appOutDir
  const { file, count } = writeNotices(folder, mac ? join(folder, 'app.asar') : join(folder, 'resources', 'app.asar'), root)
  console.log(`  • third-party notices: ${count} components in ${file}`)
}

function main() {
  const [appDir, root] = process.argv.slice(2)
  if (!appDir) {
    console.error('Usage: node scripts/release/notices.mjs <unpacked app folder> [project folder]')
    process.exit(2)
  }
  const { file, count } = writeNotices(resolve(appDir), join(resolve(appDir), 'resources', 'app.asar'), root ? resolve(root) : ROOT)
  console.log(`Third-party notices: ${count} components in ${file}`)
}

/**
 * Whether Node runs this file itself, by any path to it (P4.27h): Node gives import.meta.url as the file's real path,
 * so both real paths are compared, never the path as typed, as audit-gate.mjs does.
 */
function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) {
  try {
    main()
  } catch (err) {
    console.error(`notices: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}
