/**
 * The smoke test: Playwright drives the built Electron app (out/) with a
 * fresh, empty data folder, the way a new practice meets it —
 *
 *   1. the first-run wizard: "Start a new practice" when it asks whether the
 *      practice already uses the app (the firstRunChoice switch), "On this PC"
 *      when it asks where the practice's data will live (the networkFolders
 *      switch), the firm's name and the first partner, then the remaining
 *      steps skipped and setup finished;
 *   2. sign out, and within 15 seconds the practice's data is closed (07 §53:
 *      aeterna.db-wal gone from the data folder) while the sign-in page still
 *      shows the firm's name; open the invitation-code page and come back, and
 *      sign in again through the sign-in screen (a wrong password first);
 *   3. a made-up client added over IPC (clients.quickAdd), with HMRC's test
 *      VAT number on its record (clients.update);
 *   4. every route in src/renderer/src/navigation/routes.ts, in Day and in
 *      Night (sidebar routes by clicking the sidebar, the rest by address,
 *      each waiting for the screen the router opens for it, so an old address
 *      it sends on is checked where it goes), each scanned with axe for WCAG
 *      2.0, 2.1 and 2.2 at A and AA (P4.13), plus Go to… (Ctrl+K), and the
 *      Mac title bar inset (renderer only): the title bar's left padding is
 *      20px as opened, 78px (the room for the Mac's traffic lights) while html
 *      carries data-platform='darwin', 20px there in full screen
 *      (data-fullscreen='true', where the traffic lights are hidden), 78px out
 *      of it again, 20px off a Mac even with data-fullscreen='true', and 20px
 *      once the page's own platform is put back (P9.67a, P9.67d);
 *   5. the client file's tabs by keyboard: ArrowRight from Overview moves the
 *      focus to Contacts and the address to its tab;
 *   6. every client-file tab, then Show more tabs pressed on the tab strip,
 *      and every settings section, with Settings → HMRC's What HMRC would
 *      change, its report with the coverage tile, Diagnostics, API log and
 *      Sandbox tools each scrolled into view for a screenshot (a packaged
 *      program, AETERNA_SMOKE_EXE in e2e/launch.mjs, draws no Sandbox tools,
 *      07 §26.5, so there the check is that it draws none);
 *   7. the client's HMRC tab, where Prepare VAT return… opens the VAT return
 *      dialog (a dialog isn't visited by itself, unlike a section or tab) and
 *      it closes again;
 *   8. every tab of the Companies House watch screen (Red flags, Changes and
 *      Not found; its tabs aren't route params, so each is clicked);
 *   9. Settings → Appearance: the Sapphire palette chosen and shown from the
 *      top for a screenshot, then Burgundy chosen again.
 *
 * It fails on any of these: a console error or uncaught page error; a screen,
 * tab or section still Loading (a role=status in main) 8 seconds after it
 * opens; a figure still counting up 3 seconds after a screenshot is asked
 * for; a route's axe scan, in either mode, finding a violation of impact
 * serious or critical (PRD GAP-03, metric M-07: 0 serious), or leaving any
 * result undecided but colour contrast (P4.13d), one line for each such route,
 * with every scan's violations and incomplete results (what axe couldn't
 * decide, such as contrast over glass) in axe.json; the made-up
 * client or its VAT number not saved; the title bar's left padding not 20px
 * off a Mac, not 78px under data-platform='darwin', or not 20px there with
 * data-fullscreen='true', or the page's own two attributes not put back; the
 * client file's tab
 * strip with no Show more tabs to press; a view of Settings → HMRC not drawn,
 * or Sandbox tools drawn by a packaged program;
 * the VAT return dialog not reached, or unable to read the VAT periods; a
 * Companies House watch tab not reached; Settings → Appearance not shown from
 * the top (no main panel scroller found); the data not closed 15 seconds
 * after signing out, or the firm's name not on the sign-in page while it is
 * closed; a line in logs/app.log saying the data was "opened with nobody
 * signed in" (something touched the closed database); and a run that stops
 * (a step that times out or throws), with failure.png kept. Screenshots, axe.json and report.json go
 * to test-results/smoke/. They show settled screens: Home is opened afresh
 * after the made-up client is added, each shot waits until no stat tile is
 * still counting up and moves the pointer off the sidebar first, and the
 * client-file tab shot waits until the tab strip has stopped scrolling.
 * Run it with npm run smoke. With npm run smoke -- keep-open, a `keep-open`
 * file is written to the data folder first (07 §53.11): the data then stays
 * open after the sign-out, so the run checks that aeterna.db-wal is still
 * there 5 seconds on instead, and everything else as above.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import { tsImport } from 'tsx/esm/api'
import { closedDataTouches, firstRun, launchApp, root, signIn, signOut, smokeExe, watchedWindow } from './launch.mjs'

/**
 * The page's window as the preload leaves it (src/preload/index.ts), as far as this run uses it;
 * a reply has the shape of src/shared/ipc/result.ts.
 * @typedef {{ aeterna: { invoke: (channel: string, input: unknown) => Promise<{ ok: true, data: unknown } | { ok: false, error: { message: string } }> } }} Bridged
 */

const shots = join(root, 'test-results', 'smoke')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })

const { ROUTES } = await tsImport('../src/renderer/src/navigation/routes.ts', import.meta.url)
const { hashToLocation } = await tsImport('../src/renderer/src/stores/router.ts', import.meta.url)
const { CLIENT_FILE_TABS } = await tsImport('../src/renderer/src/screens/clients/clientFileTabs.ts', import.meta.url)
const { SETTINGS_SECTIONS } = await tsImport('../src/renderer/src/screens/settings/sections.ts', import.meta.url)
const routes = ROUTES.filter((/** @type {{ devOnly?: boolean }} */ r) => !r.devOnly)
const SAMPLE_PARAMS = { clientId: 1 }

const dataDir = mkdtempSync(join(tmpdir(), 'aeterna-smoke-'))
// The way back to the data staying open after the last sign-out (07 §53.11), read once at start-up.
const keepOpen = process.argv.slice(2).includes('keep-open')
if (keepOpen) writeFileSync(join(dataDir, 'keep-open'), '')
const walFile = join(dataDir, 'aeterna.db-wal')
const PARTNER = { firm: 'Smoke Test Practice LLP', name: 'Sam Smoke', username: 'sam.smoke', password: 'a smoke test password' }
/** @type {string[]} */ const problems = []
const visited = []
/** The accessibility scan (P4.13): WCAG 2.0, 2.1 and 2.2 at A and AA (PRD GAP-03), failing on these impacts (M-07). */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const FAILING_IMPACTS = ['serious', 'critical']
/** The one rule axe may leave undecided (P4.13d): contrast over glass, held by docs/design/validate.py and tests (03_UI_Spec §2.9). */
const UNDECIDED_ALLOWED = ['color-contrast']
/** @typedef {{ id: string, impact?: string | null, help: string, helpUrl: string, nodes: { target: unknown, html: string, summary?: string }[] }} Brief */
/** Each scan, as axe.json keeps it. @type {{ name: string, url: string, violations: Brief[], incomplete: Brief[] }[]} */
const scans = []

const step = (/** @type {string} */ text) => console.log(`smoke: ${text}`)
let app
try {
  app = await launchApp(dataDir)
  const page = await watchedWindow(app, problems)

  // ── 1. First run ────────────────────────────────────────────────────────
  // The wizard's steps are firstRun()'s (e2e/launch.mjs), which the flows share; a picture is kept of each screen it names.
  step('first-run wizard')
  await firstRun(page, PARTNER, (name) => page.screenshot({ path: join(shots, `${name}.png`) }))

  // ── 2. Sign out, sign in ─────────────────────────────────────────────────
  step('sign out and sign in')
  await signOut(page)
  // Three seconds after the last sign-out the practice's data closes: checkpointed and closed, the .db file alone (07 §53.6).
  // With keep-open it stays open, as before, and its -wal file with it.
  const firmOnSignIn = page.locator('#sign-in-title', { hasText: PARTNER.firm })
  if (keepOpen) {
    await page.waitForTimeout(5_000)
    if (!existsSync(walFile)) problems.push('with keep-open, aeterna.db-wal was gone 5 seconds after signing out: the data closed')
  } else {
    const closedBy = Date.now() + 15_000
    while (existsSync(walFile) && Date.now() < closedBy) await page.waitForTimeout(250)
    if (existsSync(walFile)) problems.push('aeterna.db-wal was still in the data folder 15 seconds after signing out: the data didn’t close')
  }
  await firmOnSignIn.waitFor({ timeout: 5_000 }).catch(() => problems.push('the sign-in page didn’t show the firm’s name after signing out'))
  // The invitation flow's first page, and back: the sign-in page asks for the status again and still names the firm.
  await page.getByTestId('sign-in-invite').click()
  await page.getByTestId('invite-code').waitFor()
  await page.screenshot({ path: join(shots, 'invite-code.png') })
  await page.getByRole('button', { name: 'Back to the sign-in page' }).click()
  await page.getByTestId('sign-in-username').waitFor()
  await firmOnSignIn.waitFor({ timeout: 5_000 }).catch(() => problems.push('the sign-in page didn’t show the firm’s name after the invitation page'))
  await page.getByTestId('sign-in-username').fill(PARTNER.username)
  await page.getByTestId('sign-in-password').fill('not the password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('alert').filter({ hasText: 'don’t match' }).waitFor()
  await page.screenshot({ path: join(shots, 'sign-in.png') })
  await signIn(page, PARTNER)

  // A made-up client, so the client file and its tabs are drawn with a record rather than only 'not found'.
  step('a made-up client')
  const added = await page.evaluate(() => /** @type {typeof window & Bridged} */ (window).aeterna.invoke('clients.quickAdd', { name: 'Smoke Test Client Ltd', type: 'company' }))
  if (!added.ok) problems.push(`clients.quickAdd failed: ${added.error.message}`)
  // HMRC's own VAT test number, so the client's HMRC tab offers Prepare VAT return… (set before any screen reads the client).
  const vat = await page.evaluate(() => /** @type {typeof window & Bridged} */ (window).aeterna.invoke('clients.update', { id: 1, values: { vatNumber: 'GB999999973' } }))
  if (!vat.ok) problems.push(`clients.update (a VAT number) failed: ${vat.error.message}`)
  // Home read its figures before the client existed and reads them again only when it is opened,
  // so open another screen now: the first route below then opens Home afresh.
  await page.evaluate(() => {
    window.location.hash = '#/clients'
  })
  await page.locator('main[data-route="clients"] h1').first().waitFor()

  // A screenshot of a settled screen: the pointer off the sidebar (or its hover style shows), and no stat
  // tile still counting up (a counting figure is an aria-hidden .tabular span beside its .sr-only text).
  const shot = async (/** @type {string} */ name) => {
    await page.mouse.move(1, 1)
    await page.waitForFunction(() => !document.querySelector('main span.tabular[aria-hidden] + span.sr-only'), undefined, { timeout: 3_000 }).catch(() => {
      problems.push(`${name}: a figure was still counting up after 3 seconds`)
    })
    await page.screenshot({ path: join(shots, `${name}.png`) })
  }

  // An axe scan of the settled screen. Legacy mode runs axe.run() in the window itself: the default opens a blank page
  // for axe.finishRun(), which an Electron app's context can't do. Each result keeps its rule, impact and nodes.
  const scan = async (/** @type {string} */ name) => {
    const results = await new AxeBuilder({ page }).setLegacyMode().withTags(WCAG_TAGS).analyze()
    const brief = (/** @type {import('axe-core').Result} */ r) => ({
      id: r.id,
      impact: r.impact,
      help: r.help,
      helpUrl: r.helpUrl,
      nodes: r.nodes.map((n) => ({ target: n.target, html: n.html, summary: n.failureSummary }))
    })
    scans.push({ name, url: results.url, violations: results.violations.map(brief), incomplete: results.incomplete.map(brief) })
    const failing = results.violations.filter((v) => FAILING_IMPACTS.includes(v.impact ?? ''))
    if (failing.length) problems.push(`${name}: axe found ${failing.map((v) => `${v.id} (${v.impact}, ${v.nodes.length})`).join(', ')}; see axe.json`)
    // What axe can't decide, target size among them, would otherwise pass unseen: only contrast is allowed to (P4.13d).
    const undecided = results.incomplete.filter((r) => !UNDECIDED_ALLOWED.includes(r.id))
    if (undecided.length) problems.push(`${name}: axe couldn’t decide ${undecided.map((r) => `${r.id} (${r.impact}, ${r.nodes.length})`).join(', ')}; see axe.json`)
  }

  // ── 3. Every route, Day and Night ────────────────────────────────────────
  const sidebar = page.getByRole('navigation', { name: 'Main' })
  for (const mode of ['day', 'night']) {
    step(`every route in ${mode === 'day' ? 'Day' : 'Night'}`)
    await sidebar.getByRole('radio', { name: mode === 'day' ? 'Day' : 'Night', exact: true }).click()
    await page.waitForFunction((m) => document.documentElement.dataset.mode === m, mode)
    for (const route of routes) {
      let opens = route.id
      if (route.group) {
        await sidebar.locator(`[data-nav="${route.id}"]`).click()
      } else {
        const params = route.requiredParams?.length ? SAMPLE_PARAMS : {}
        const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
        const hash = `#/${route.id}${query ? `?${query}` : ''}`
        // The screen the router opens for the address: an old one is sent to where its screen went (OD-63).
        opens = hashToLocation(hash)?.id ?? route.id
        await page.evaluate((h) => {
          window.location.hash = h
        }, hash)
      }
      await page.locator(`main[data-route="${opens}"] h1`).first().waitFor()
      await page.waitForFunction(() => !document.querySelector('main [role="status"]'), undefined, { timeout: 8_000 }).catch(() => {
        problems.push(`${route.id} (${mode}) was still loading after 8 seconds`)
      })
      await shot(`${mode}-${route.id}`)
      await scan(`${mode}-${route.id}`)
      visited.push(`${mode}:${route.id}`)
    }
  }

  // ── Go to… ───────────────────────────────────────────────────────────────
  step('Go to… (Ctrl+K)')
  await page.keyboard.press('Control+K')
  await page.getByTestId('palette-input').fill('deadl')
  await page.screenshot({ path: join(shots, 'command-palette.png') })
  await page.keyboard.press('Enter')
  await page.locator('main[data-route="deadlines"] h1').waitFor()

  // ── The Mac's title bar inset ────────────────────────────────────────────
  // The room the title bar leaves for the Mac's traffic lights (78px, glass.css) is there only under
  // html[data-platform='darwin'] (P9.67a), and not in the Mac's full screen, where the traffic lights are hidden and
  // html carries data-fullscreen='true' (P9.67d). Only the page is asked: the two attributes are put on and taken off
  // again in one go, so nothing is drawn in between and the next step meets the page as it was. A page that is a
  // Mac's own takes its readings off a Mac under 'win32'.
  step('Mac title bar inset (renderer only)')
  /**
   * The title bar's left padding under each pair of attributes on html, in this order: data-platform ('own' is the
   * page's own, or win32 where that is darwin), data-fullscreen, the padding it must have, and the reading in words.
   * @type {['own' | 'darwin', 'true' | null, string, string][]}
   */
  const INSETS = [
    ['own', null, '20px', 'off a Mac'],
    ['darwin', null, '78px', "under data-platform='darwin'"],
    ['darwin', 'true', '20px', "under data-platform='darwin' with data-fullscreen='true'"],
    ['darwin', null, '78px', "under data-platform='darwin' once data-fullscreen was taken off"],
    ['own', 'true', '20px', "off a Mac with data-fullscreen='true'"],
    ['own', null, '20px', 'once data-platform was put back']
  ]
  const inset = await page.evaluate(
    (pairs) => {
      const html = document.documentElement
      const bar = document.querySelector('header.titlebar')
      if (!bar) return null
      const set = (/** @type {string} */ name, /** @type {string | null} */ value) => (value === null ? html.removeAttribute(name) : html.setAttribute(name, value))
      const was = { platform: html.getAttribute('data-platform'), fullScreen: html.getAttribute('data-fullscreen') }
      const own = was.platform === 'darwin' ? 'win32' : was.platform
      const paddings = pairs.map(([platform, fullScreen]) => {
        set('data-platform', platform === 'own' ? own : platform)
        set('data-fullscreen', fullScreen)
        return getComputedStyle(bar).paddingLeft
      })
      set('data-platform', was.platform)
      set('data-fullscreen', was.fullScreen)
      return { paddings, was, now: { platform: html.getAttribute('data-platform'), fullScreen: html.getAttribute('data-fullscreen') } }
    },
    INSETS.map(([platform, fullScreen]) => /** @type {[string, string | null]} */ ([platform, fullScreen]))
  )
  if (!inset) problems.push('Mac title bar inset: the page has no header.titlebar to read')
  else {
    INSETS.forEach(([, , padding, what], i) => {
      if (inset.paddings[i] !== padding) problems.push(`Mac title bar inset: the title bar’s left padding was ${inset.paddings[i]} ${what}, not ${padding}`)
    })
    if (inset.now.platform !== inset.was.platform || inset.now.fullScreen !== inset.was.fullScreen) {
      problems.push(`Mac title bar inset: html was left with data-platform ${inset.now.platform} and data-fullscreen ${inset.now.fullScreen}, not ${inset.was.platform} and ${inset.was.fullScreen} as it was`)
    }
  }

  // ── Tabs keep focus while they change the route's params ─────────────────
  step('client file tabs by keyboard')
  await page.evaluate(() => {
    window.location.hash = '#/clientFile?clientId=1'
  })
  await page.getByRole('tab', { name: 'Overview' }).focus()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'tab' && document.activeElement?.textContent?.includes('Contacts'))
  await page.waitForFunction(() => window.location.hash.includes('tab=contacts'))

  // ── Every client-file tab and settings section ───────────────────────────
  step('every client-file tab and settings section')
  const settled = async (/** @type {string} */ what) => {
    await page.waitForFunction(() => !document.querySelector('main [role="status"]'), undefined, { timeout: 8_000 }).catch(() => {
      problems.push(`${what} was still loading after 8 seconds`)
    })
  }
  for (const tab of CLIENT_FILE_TABS) {
    await page.evaluate((hash) => {
      window.location.hash = hash
    }, `#/clientFile?clientId=1&tab=${tab.id}`)
    await page.getByRole('tab', { name: tab.title, selected: true }).waitFor()
    await settled(`the client file’s ${tab.title} tab`)
    visited.push(`tab:${tab.id}`)
  }
  // Tabs that don't fit can still be reached with the mouse. Tabs keeps the chosen tab in view by setting the
  // strip's scrollLeft at once (when a tab is chosen and on a resize), but its chevrons scroll smoothly, so wait
  // until the strip has stopped before looking for, and after pressing, Show more tabs.
  const stripStill = async () => {
    let last = null
    for (let i = 0; i < 40; i++) {
      const now = await page.evaluate(() => document.querySelector('main [role="tablist"]')?.scrollLeft ?? 0)
      if (now === last) return
      last = now
      await page.waitForTimeout(50)
    }
  }
  await page.evaluate(() => {
    window.location.hash = '#/clientFile?clientId=1&tab=overview'
  })
  await page.getByRole('tab', { name: 'Overview', selected: true }).waitFor()
  await settled('the client file’s Overview tab')
  await stripStill()
  // The chevron is drawn from the strip's scroll listener, a frame after the strip moved (useTabs()), so wait for it.
  const more = page.getByRole('button', { name: 'Show more tabs' })
  if (await more.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
    await more.click()
    await page.getByRole('button', { name: 'Show earlier tabs' }).waitFor()
    await stripStill()
  } else {
    problems.push('the client file’s tab strip had no Show more tabs to press')
  }
  await shot('client-file-tabs')
  await sidebar.locator('[data-nav="settings"]').click()
  for (const section of SETTINGS_SECTIONS) {
    await page.locator(`[data-section="${section.id}"]`).click()
    await page.locator('main h2', { hasText: section.title }).first().waitFor()
    await settled(`Settings → ${section.title}`)
    visited.push(`settings:${section.id}`)
  }

  // ── Settings → HMRC shows Sync, Coverage, Diagnostics, API log and Sandbox tools ─
  // The smoke user is a partner on the sandbox in a copy run from source, so the tools are drawn (07 §26.5);
  // a packaged program draws none (an installed copy, 07 §26.5), so there the check is that they aren't drawn.
  // Sync's What HMRC would change (shadow mode, P8.63d) and Coverage's report with its tile (P8.64a) come first (07 §30.1).
  step('Settings → HMRC: What HMRC would change, the report, Diagnostics, API log and Sandbox tools')
  await page.locator('[data-section="hmrc"]').click()
  await page.locator('main h2', { hasText: 'HMRC' }).first().waitFor()
  await settled('Settings → HMRC')
  for (const [testId, name] of [
    ['hmrc-differences', 'settings-hmrc-shadow'],
    ['hmrc-report', 'settings-hmrc-report'],
    ['hmrc-diagnostics', 'settings-hmrc-diagnostics'],
    ['hmrc-api-log', 'settings-hmrc-api-log'],
    ...(smokeExe ? [] : [['hmrc-sandbox-tools', 'settings-hmrc-sandbox-tools']])
  ]) {
    const view = page.getByTestId(testId)
    try {
      await view.waitFor({ timeout: 8_000 })
      // Below the fold, the main panel scrolls the view to its top before the shot.
      await view.evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await shot(name)
    } catch {
      const label = { 'hmrc-differences': 'What HMRC would change', 'hmrc-report': 'report and coverage tile', 'hmrc-diagnostics': 'Diagnostics', 'hmrc-api-log': 'API log', 'hmrc-sandbox-tools': 'Sandbox tools' }[testId]
      problems.push(`Settings → HMRC didn’t draw its ${label}`)
    }
  }
  // The section has settled, so the HMRC settings the tools wait for have been read.
  if (smokeExe && (await page.getByTestId('hmrc-sandbox-tools').count())) problems.push('Settings → HMRC drew its Sandbox tools in a packaged program, which draws none')

  // ── Client file → HMRC: Prepare VAT return… opens the VAT return dialog ─
  step('Client file → HMRC: the VAT return dialog')
  await page.evaluate(() => {
    window.location.hash = '#/clientFile?clientId=1&tab=hmrc'
  })
  await page.getByRole('tab', { name: 'HMRC', selected: true }).waitFor()
  await settled('the client file’s HMRC tab')
  try {
    await page.getByTestId('client-vat-prepare-return').click()
    const returnDialog = page.getByTestId('hmrc-vat-return')
    await returnDialog.waitFor()
    await page.waitForFunction(() => document.querySelector('[data-testid="hmrc-vat-return"]')?.getAttribute('data-step') !== 'loading', undefined, { timeout: 8_000 })
    const at = await returnDialog.getAttribute('data-step')
    if (at === 'problem') problems.push('the VAT return dialog couldn’t read the client’s VAT periods')
    await shot('client-hmrc-vat-return')
    visited.push('dialog:vat-return')
    await page.getByRole('dialog').getByRole('button', { name: /^(Close|Cancel)$/ }).last().click()
    await returnDialog.waitFor({ state: 'detached' })
  } catch (err) {
    await page.screenshot({ path: join(shots, 'client-hmrc-vat-return-failure.png') }).catch(() => undefined)
    problems.push(`the VAT return dialog wasn’t reached from the HMRC tab: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
  }

  // ── Every tab of the Companies House watch screen ───────────────────────
  // The tabs are the screen's own state, not route params, so each is clicked (C2.5a).
  step('every tab of the Companies House watch screen')
  await page.evaluate(() => {
    window.location.hash = '#/companiesHouseWatch'
  })
  await page.locator('main[data-route="companiesHouseWatch"] h1').first().waitFor()
  await settled('the Companies House watch screen')
  const watchTabs = page.getByRole('tablist', { name: 'Companies House watch' })
  for (const [name, id] of [
    ['Changes', 'changes'],
    ['Not found', 'notFound'],
    ['Red flags', 'flags']
  ]) {
    try {
      await watchTabs.getByRole('tab', { name, exact: true }).click()
      await watchTabs.getByRole('tab', { name, exact: true, selected: true }).waitFor()
      await settled(`the Companies House watch screen’s ${name} tab`)
      await shot(`ch-watch-${id}`)
      visited.push(`ch-watch:${id}`)
    } catch (err) {
      problems.push(`the Companies House watch screen’s ${name} tab wasn’t reached: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
    }
  }

  // ── Settings → Appearance changes the theme ─────────────────────────────
  step('Settings → Appearance')
  await sidebar.locator('[data-nav="settings"]').click()
  await page.locator('[data-section="appearance"]').click()
  await page.locator('[data-palette-choice="sapphire"]').click()
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'sapphire')
  // Settings from the top: clicking every section above scrolled the panel, and a section is a param of the
  // same route, which keeps its scroll.
  const atTop = await page.evaluate(() => {
    const panel = document.querySelector('#main > [data-print-flow]')
    panel?.scrollTo(0, 0)
    return panel ? panel.scrollTop === 0 : false
  })
  if (!atTop) problems.push('Settings → Appearance couldn’t be shown from the top (no main panel scroller found)')
  await page.mouse.move(1, 1)
  await page.screenshot({ path: join(shots, 'appearance-sapphire.png') })
  await page.locator('[data-palette-choice="burgundy"]').click()
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'burgundy')
} catch (err) {
  problems.push(`the run stopped: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
  try {
    const page = app && (await app.firstWindow())
    if (page) await page.screenshot({ path: join(shots, 'failure.png') })
  } catch {
    // The window may already be gone.
  }
} finally {
  await app?.close().catch(() => undefined)
  // Nothing this design didn't foresee touched the closed database (07 §53.11).
  problems.push(...closedDataTouches(dataDir))
  rmSync(dataDir, { recursive: true, force: true })
}

writeFileSync(join(shots, 'axe.json'), JSON.stringify({ tags: WCAG_TAGS, failingImpacts: FAILING_IMPACTS, undecidedAllowed: UNDECIDED_ALLOWED, scans }, null, 2))
writeFileSync(join(shots, 'report.json'), JSON.stringify({ keepOpen, visited, problems }, null, 2))
if (problems.length) {
  console.error(`smoke: FAILED with ${problems.length} problem(s):`)
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
const routeVisits = visited.filter((v) => v.startsWith('day:') || v.startsWith('night:')).length
// The scans' nodes by rule, so a green run (in CI, where axe.json is kept only on a failure) still shows what axe found and left.
const byRule = (/** @type {'violations' | 'incomplete'} */ kind) => {
  /** @type {Map<string, number>} */ const nodes = new Map()
  for (const s of scans) for (const r of s[kind]) nodes.set(r.id, (nodes.get(r.id) ?? 0) + r.nodes.length)
  return [...nodes].map(([id, n]) => `${id} ${n}`).join(', ') || 'none'
}
console.log(
  `smoke: passed${keepOpen ? ' with keep-open' : ''} — ${routeVisits} route visits (${routes.length} routes × Day and Night), ${scans.length} axe scans ` +
    `(nodes with a violation: ${byRule('violations')}; undecided: ${byRule('incomplete')}), ` +
    `${CLIENT_FILE_TABS.length} client-file tabs and ${SETTINGS_SECTIONS.length} settings sections; screenshots and axe.json in test-results/smoke/`
)
