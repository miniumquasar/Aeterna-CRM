/**
 * The switches for client files, messages and onboarding (Phase 11,
 * docs/08_Client_Files_Messages_Onboarding.md; OD-146).
 *
 * Each stage is built and merged with its behaviour behind a switch that is
 * off, so today's behaviour is unchanged until the stage's own switch-on task
 * (with its Installer pass on real PCs) turns it on, as the several-PCs
 * switches are (src/shared/several-pcs.ts). Code a switch guards takes the
 * switch as a parameter rather than reading this file, so a test covers both
 * settings; only the calls that start guarded work read the constant.
 *
 * Block 11B's switch, `clientFolders`, stays off until P11.71. The files
 * domain's handlers read it through src/main/files/switch.ts, and the page is
 * told which switches are on through the bridge (below). Each later block adds
 * its own switch here.
 */
export interface FilesAndMessagesSwitches {
  /**
   * Client folders and tags (block 11B, 08 §5; OD-147): one plain folder for
   * each client in a place the practice chooses, the index of its files and
   * its scans, tags, the Files tab and the Files list, the sealed store for
   * identity documents, and backups that hold the folders. Off until P11.71
   * turns it on, after the Installer pass on a real Windows PC and a real Mac.
   */
  readonly clientFolders: boolean
}

export const FILES_AND_MESSAGES: FilesAndMessagesSwitches = Object.freeze({
  clientFolders: false
})

/**
 * The source-only override that turns client folders on for one run:
 * AETERNA_CLIENT_FOLDERS=1. The main process reads it, and an installed copy
 * ignores it (src/main/files/switch.ts). A registry of the page's reads it
 * too when it is imported under Node, where no bridge tells it the switches
 * (src/renderer/src/lib/switches.ts).
 */
export const CLIENT_FOLDERS_OVERRIDE = 'AETERNA_CLIENT_FOLDERS'

/** Every switch's name, in the order they are told. */
export const SWITCH_NAMES = ['clientFolders'] as const satisfies ReadonlyArray<keyof FilesAndMessagesSwitches>

/**
 * How the main process tells the page's process which switches are on: one
 * argument added to that process's own argument list when the window is made
 * (webPreferences.additionalArguments), `--aeterna-switches=clientFolders`,
 * the names that are on with commas between them, and nothing after the `=`
 * when none is. The preload reads it (src/preload/index.ts) and gives the
 * page `info.switches`, so the page's registries show a block's screens
 * exactly when the main process serves them.
 *
 * It tells the page what to show and decides nothing: the main process
 * refuses every channel of a block whose switch is off, whatever a page was
 * told.
 */
export const SWITCHES_ARGUMENT = '--aeterna-switches='

/** The argument that tells these switches. */
export function switchesArgument(switches: FilesAndMessagesSwitches): string {
  return SWITCHES_ARGUMENT + SWITCH_NAMES.filter((name) => switches[name]).join(',')
}

/**
 * The switches an argument list tells: on for each name the last such
 * argument holds, off for every other, and all off without the argument. A
 * name it doesn't know is ignored.
 */
export function switchesFromArguments(args: readonly string[]): FilesAndMessagesSwitches {
  const told = [...args].reverse().find((arg) => typeof arg === 'string' && arg.startsWith(SWITCHES_ARGUMENT))
  const on = new Set(told ? told.slice(SWITCHES_ARGUMENT.length).split(',').map((name) => name.trim()) : [])
  return Object.freeze({ clientFolders: on.has('clientFolders') })
}
