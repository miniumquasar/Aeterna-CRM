#!/usr/bin/env python3
"""Assign every @platform mark that mentions win32 to one functional group.

Reads marks.json (written by marks.py) and prints, per group:
  - how many of the 200 literal "@platform win32..." marks it holds
    (platform list starts with win32),
  - how many of all 416 lines that mention win32 it holds,
  - the unique members.
Anything left without a group is listed at the end, so no mark is unclassified.
Run:  python3 -I groups.py marks.json
"""
import json
import sys
from collections import OrderedDict, defaultdict

WINDOW = {'BaseWindow', 'BrowserWindow', 'BaseWindowConstructorOptions'}

TASKBAR = {'setOverlayIcon', 'setThumbarButtons', 'setThumbnailClip', 'setThumbnailToolTip',
           'setAppDetails', 'setSkipTaskbar', 'skipTaskbar', 'setIcon'}
SHUTDOWN = {'query-session-end', 'session-end'}
LOOK = {'getAccentColor', 'setAccentColor', 'accentColor', 'setBackgroundMaterial', 'backgroundMaterial',
        'thickFrame', 'roundedCorners', 'opacity', 'setOpacity', 'setShape', 'setTitleBarOverlay'}
SNAP = {'isSnapped', 'snapped', 'isTabletMode', 'moved', 'resized', 'will-move', 'will-resize'}
ABILITY = {'isClosable', 'setClosable', 'closable', 'isMaximizable', 'setMaximizable', 'maximizable',
           'isMinimizable', 'setMinimizable', 'minimizable', 'isMovable', 'setMovable', 'movable',
           'isFocusable', 'setFocusable', 'focusable', 'setMenu', 'removeMenu', 'setAutoHideMenuBar',
           'isMenuBarAutoHide', 'autoHideMenuBar', 'setMenuBarVisibility', 'isMenuBarVisible', 'menuBarVisible'}
CAPTURE = {'setContentProtection', 'isContentProtected'}
INPUT = {'app-command', 'system-context-menu'}
HOOK = {'hookWindowMessage', 'isWindowMessageHooked', 'unhookAllWindowMessages', 'unhookWindowMessage'}

APP_JUMP = {'getJumpListSettings', 'setJumpList', 'setUserTasks', 'addRecentDocument',
            'clearRecentDocuments', 'getRecentDocuments'}
APP_TOAST = {'setAppUserModelId', 'setToastActivatorCLSID', 'toastActivatorCLSID'}
APP_LOGIN = {'getLoginItemSettings', 'setLoginItemSettings'}
APP_A11Y = {'accessibility-support-changed', 'getAccessibilitySupportFeatures', 'isAccessibilitySupportEnabled',
            'setAccessibilitySupportEnabled', 'setAccessibilitySupportFeatures', 'accessibilitySupportEnabled'}
APP_MISC = {'removeAsDefaultProtocolClient', 'showEmojiPanel'}

GROUPS = OrderedDict([
    ('A taskbar button', 'Taskbar button: overlay badge, thumbnail toolbar, clip and tooltip, app details, progress mode, skip-taskbar, icon'),
    ('B jump list', 'Jump List, user tasks and recent documents'),
    ('C notifications', 'Toast notifications: AppUserModelID, activator, ids, groups, actions, reply, urgency, toastXml'),
    ('D shutdown', 'Windows shutdown, restart and log-off events'),
    ('E window look', 'Window look: accent colour, backdrop material, frame, corners, opacity, shape, title-bar overlay'),
    ('F colours and contrast', 'System colours, accent-colour events, high contrast (forced colours) and theme signals'),
    ('G snap and move', 'Snap, tablet mode, move and resize events'),
    ('H window switches', 'Window ability switches and menu-bar switches'),
    ('I capture protection', 'Hide the window from screen capture'),
    ('J input events', 'app-command, system-context-menu, popup source type, mouse forwarding'),
    ('K raw messages', 'Raw Windows message hooks'),
    ('L tray', 'Tray icon (notification area) and balloons'),
    ('M start with Windows', 'Login items (start with Windows)'),
    ('N shell', 'Shell: shortcut files and openExternal options'),
    ('O screen coordinates', 'Screen: DIP/physical pixel conversion'),
    ('P process facts', 'Process, memory and ARM-translation facts'),
    ('Q power and lock', 'Power: lock/unlock, mains power, speed limit'),
    ('R accessibility switches', 'Chromium accessibility-support switches'),
    ('S updater feed', 'autoUpdater feed option (MSIX)'),
    ('T small extras', 'Emoji panel, protocol removal, About panel, thumbnails, menu accelerator registration'),
    ('U devices and niche', 'Serial, Bluetooth, shared textures, media access, clipboard bookmarks, certificate dialog, crash upload rate'),
])


def group_of(container, name):
    if container in WINDOW:
        if name in TASKBAR: return 'A taskbar button'
        if name in SHUTDOWN: return 'D shutdown'
        if name in LOOK: return 'E window look'
        if name in SNAP: return 'G snap and move'
        if name in ABILITY: return 'H window switches'
        if name in CAPTURE: return 'I capture protection'
        if name in INPUT: return 'J input events'
        if name in HOOK: return 'K raw messages'
        return None
    if container == 'ProgressBarOptions': return 'A taskbar button'
    if container == 'TitleBarOverlay': return 'E window look'
    if container == 'App':
        if name in APP_JUMP: return 'B jump list'
        if name in APP_TOAST: return 'C notifications'
        if name in APP_LOGIN: return 'M start with Windows'
        if name in APP_A11Y: return 'R accessibility switches'
        if name in APP_MISC: return 'T small extras'
        if name == 'runningUnderARM64Translation': return 'P process facts'
        return None
    if container in ('Notification', 'NotificationConstructorOptions', 'NotificationAction',
                     'NotificationActionEventParams'):
        return 'C notifications'
    if container in ('SystemPreferences',):
        if name == 'getMediaAccessStatus': return 'U devices and niche'
        return 'F colours and contrast'
    if container == 'NativeTheme': return 'F colours and contrast'
    if container == 'Tray': return 'L tray'
    if container in ('LoginItemSettings', 'LoginItemSettingsOptions', 'Settings', 'LaunchItems'):
        return 'M start with Windows'
    if container in ('Shell', 'OpenExternalOptions'): return 'N shell'
    if container == 'Screen': return 'O screen coordinates'
    if container in ('MemoryInfo', 'ProcessMetric', 'SystemMemoryInfo', 'ProcessMemoryInfo'):
        return 'P process facts'
    if container == 'PowerMonitor': return 'Q power and lock'
    if container == 'FeedURLOptions': return 'S updater feed'
    if container in ('AboutPanelOptionsOptions', 'NativeImage', 'MenuItem', 'MenuItemConstructorOptions'):
        return 'T small extras'
    if container in ('IgnoreMouseEventsOptions', 'PopupOptions'): return 'J input events'
    if container in ('SerialPort', 'SharedTextureHandle', 'Session', 'Clipboard', 'Dialog',
                     'CrashReporterStartOptions'):
        return 'U devices and niche'
    return None


def main():
    rows = json.load(open(sys.argv[1], encoding='utf-8'))
    literal = defaultdict(int)
    allc = defaultdict(int)
    members = defaultdict(set)
    unassigned = []
    for r in rows:
        g = group_of(r['container'], r['name'])
        if g is None:
            unassigned.append((r['line'], r['platforms'], r['container'], r['kind'], r['name']))
            continue
        allc[g] += 1
        if r['platforms'].startswith('win32'):
            literal[g] += 1
        members[g].add((r['container'] if r['container'] not in ('BaseWindow', 'BrowserWindow') else 'Window') + '.' + r['name'])
    print('group\tliteral200\tall416\tunique')
    tl = ta = 0
    for g, title in GROUPS.items():
        tl += literal[g]
        ta += allc[g]
        print(f"{g}\t{literal[g]}\t{allc[g]}\t{len(members[g])}\t{title}")
    print(f"TOTAL\t{tl}\t{ta}")
    print('unassigned:', len(unassigned))
    for u in unassigned:
        print('  ', u)
    if '--members' in sys.argv:
        for g in GROUPS:
            print(g, '::', ', '.join(sorted(members[g])))


if __name__ == '__main__':
    main()
