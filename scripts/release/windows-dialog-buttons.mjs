/**
 * The part of windows-acceptance.mjs's message box script (DIALOG_PS1) that reads the sync-folder guard's buttons and
 * presses one (docs/06_Plan.md P9.9b). It is PowerShell, put into that script where it stands, and needs from it
 * $found (the message box's UI Automation element), $AE, $Scope and $Click; it leaves $title, $names and $clicked.
 *
 * The guard's message box is a Windows task dialog. On GitHub's Windows machine the managed UI Automation client
 * found its text and never a button (run 47607491907), so when UI Automation finds no button the dialog's Win32
 * Button windows are listed instead and the chosen one is pressed with BM_CLICK, then, if the dialog is still open
 * five seconds later, with the task dialog's TDM_CLICK_BUTTON for that button's id. When neither way finds a button,
 * the dialog's child windows go to standard error, which windows-acceptance.mjs writes to the job's log.
 *
 * The title is read before anything is pressed: once the dialog closes, its element can no longer be read.
 */
export const BUTTONS_PS1 = String.raw`
$title = $found.Current.Name
$hwnd = [IntPtr]$found.Current.NativeWindowHandle
$btnCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$buttons = @($found.FindAll($Scope::Descendants, $btnCond) | Where-Object { $_.Current.Name -and $_.Current.Name -ne 'Close' })
$names = @($buttons | ForEach-Object { $_.Current.Name })
$win32 = @()
if ($names.Count -eq 0) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class AeternaDialogButtons {
  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr hwnd);
  [DllImport("user32.dll")]
  static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
  const uint BM_CLICK = 0x00F5, TDM_CLICK_BUTTON = 0x0466, SMTO_ABORTIFHUNG = 0x0002;
  static string Read(IntPtr hwnd, bool cls) {
    var s = new StringBuilder(512);
    if (cls) GetClassName(hwnd, s, 512); else GetWindowText(hwnd, s, 512);
    return s.ToString();
  }
  public static List<KeyValuePair<IntPtr, string>> Buttons(IntPtr dialog) {
    var found = new List<KeyValuePair<IntPtr, string>>();
    EnumChildWindows(dialog, (h, l) => {
      string text = Read(h, false).Replace("&", "");
      if (Read(h, true) == "Button" && IsWindowVisible(h) && text.Length > 0) found.Add(new KeyValuePair<IntPtr, string>(h, text));
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Children(IntPtr dialog) {
    var seen = new List<string>();
    EnumChildWindows(dialog, (h, l) => { seen.Add(Read(h, true) + " \"" + Read(h, false) + "\""); return true; }, IntPtr.Zero);
    return string.Join(", ", seen.ToArray());
  }
  public static void Press(IntPtr dialog, IntPtr button) {
    IntPtr result;
    SendMessageTimeout(button, BM_CLICK, IntPtr.Zero, IntPtr.Zero, SMTO_ABORTIFHUNG, 5000, out result);
    for (int i = 0; i < 20 && IsWindow(dialog); i++) Thread.Sleep(250);
    if (IsWindow(dialog)) SendMessageTimeout(dialog, TDM_CLICK_BUTTON, (IntPtr)GetDlgCtrlID(button), IntPtr.Zero, SMTO_ABORTIFHUNG, 5000, out result);
  }
}
'@
  $win32 = @([AeternaDialogButtons]::Buttons($hwnd))
  $names = @($win32 | ForEach-Object { $_.Value })
  if ($names.Count -eq 0) { [Console]::Error.WriteLine('No button through UI Automation or Win32; the child windows: ' + [AeternaDialogButtons]::Children($hwnd)) }
}
$clicked = $null
if ($Click) {
  foreach ($b in $buttons) {
    if ($b.Current.Name.StartsWith($Click)) {
      $clicked = $b.Current.Name
      $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      break
    }
  }
  foreach ($b in $win32) {
    if (-not $clicked -and $b.Value.StartsWith($Click)) {
      $clicked = $b.Value
      [AeternaDialogButtons]::Press($hwnd, $b.Key)
    }
  }
}
`
