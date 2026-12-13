/**
 * Settings → Backups: state and actions for BackupsSectionView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the backup
 * domain.
 *
 * The channels:
 *  - `backup.status` and `backup.list`: where the backups stand and every
 *    backup, read again on `backup.changed` through BACKUP_QUERIES;
 *  - `backup.progressed`: a backup or test under way, for the progress bar;
 *  - `backup.create`, `backup.test`, `backup.delete`, `backup.saveSettings`,
 *    `backup.chooseFolder`, `backup.openFolder`, `backup.restore`,
 *    `backup.cancelRestore` and `backup.restartToRestore`, each with its own
 *    toast; delete and restore ask first, and restore asks for the password
 *    again (withReauth).
 *
 * Every mutation that changes what the section shows invalidates through
 * BACKUP_QUERIES.
 *
 * On a Mac only (lib/platform's isMac()), a backup file opened from Finder
 * (backup.status's openedFromFinder, P9.72h) is offered to a partner by name:
 * it opens the Restore from a file dialog, whose backup.chooseFile the main
 * process answers with that file, without its own dialog (P9.72g, P9.72i).
 * So the offer follows the file, on a Mac backup.status is read afresh each
 * time the section opens, and again when the main process asks for this
 * section ('app.openRequested', sent once the file is held) while it is on
 * screen (P9.72r).
 * Also on a Mac only, a battery under 20 % and not charging (useBattery)
 * puts a note by Back up now; nothing is blocked (M-077, P9.72k).
 *
 *   const b = useBackupsSection()
 *   if (b.state === 'ready') <BackupsSectionView {...b} />
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  BackupActivity,
  BackupOverview,
  BackupRecord,
} from "@shared/contracts/backup";
import type { Channel } from "@shared/ipc/contract";
import {
  ReauthCancelled,
  withReauth,
} from "@renderer/components/session/reauth";
import { useConfirm } from "@renderer/stores/confirm";
import { toast } from "@renderer/stores/toast";
import {
  errorMessage,
  onEvent,
  useApiEvent,
  useApiMutation,
  useApiQuery,
  type ApiCallError,
} from "@renderer/lib/api";
import { formatDateTime, plural } from "@renderer/lib/format";
import { isMac } from "@renderer/lib/platform";
import { useBattery } from "@renderer/lib/useBattery";

/** What a backup change makes stale: the overview, the list, and the database status banner's backup line. */
export const BACKUP_QUERIES: readonly Channel[] = [
  "backup.status",
  "backup.list",
  "system.databaseStatus",
];

/** 'Today at 12:30', 'Tomorrow at 12:30', or the date and time. */
export function whenNext(iso: string, nowMs: number): string {
  const now = new Date(nowMs);
  const at = new Date(iso);
  // Within a minute counts as now: the overview's clock is a moment older than the screen's.
  if (at.getTime() <= now.getTime() + 60_000) return "Due now";
  const day = (d: Date): string =>
    `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  const time = formatDateTime(at).split(", ")[1] ?? "";
  if (day(at) === day(now)) return `Today at ${time}`;
  if (day(at) === day(tomorrow)) return `Tomorrow at ${time}`;
  return formatDateTime(at);
}

export interface BackupsSectionReady {
  state: "ready";
  overview: BackupOverview;
  /** Every backup, while the list is (or was last) read. */
  rows: BackupRecord[] | undefined;
  listError: ApiCallError | null;
  retryList: () => void;
  /** A backup or test under way, from the event or from the overview. */
  activity: BackupActivity | null;
  /** Whether a backup, test or restore is running, so the other actions wait. */
  busy: boolean;
  /** The Last backup tile's tone: success within two days, a warning otherwise or with none. */
  lastTone: "success" | "warning";
  /** The Next automatic backup tile's value ('Today at 12:30', 'Off'). */
  nextWords: string;
  backUpNow: () => void;
  backingUp: boolean;
  openFolder: () => void;
  openingFolder: boolean;
  chooseFolder: () => void;
  choosingFolder: boolean;
  /** Back to AETERNA CRM's own folder. */
  useOwnFolder: () => void;
  setAutomatic: (on: boolean) => void;
  setTime: (time: string) => void;
  saving: boolean;
  testBackup: (b: BackupRecord) => void;
  /** Asks, then prepares the restore of a listed backup (asking for the password again). */
  restoreBackup: (b: BackupRecord) => void;
  /** Asks, then deletes a listed backup (or takes a missing one off the list). */
  deleteBackup: (b: BackupRecord) => void;
  restartToRestore: () => void;
  restarting: boolean;
  cancelRestore: () => void;
  cancellingRestore: boolean;
  /** The Restore from a file dialog. */
  restoreFileOpen: boolean;
  openRestoreFile: () => void;
  closeRestoreFile: () => void;
  /** On a Mac, for a partner: the name of the backup file opened from Finder and waiting, or null (P9.72i). */
  openedFromFinder: string | null;
  /** On a Mac, the battery is under 20 % and not charging: a note says so before a backup; false everywhere else (P9.72k). */
  batteryLow: boolean;
}

export type BackupsSectionState =
  | { state: "loading" }
  | {
      state: "error";
      error: ApiCallError;
      retry: () => void;
      retrying: boolean;
    }
  | { state: "unavailable"; reason: string }
  | BackupsSectionReady;

export function useBackupsSection(): BackupsSectionState {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const status = useApiQuery("backup.status", undefined, {
    staleTime: 10_000,
    // On a Mac a backup opened from Finder may be waiting since the last read (P9.72r).
    ...(isMac() ? { refetchOnMount: "always" as const } : {}),
  });
  const list = useApiQuery("backup.list", undefined, { staleTime: 10_000 });
  const [progress, setProgress] = useState<BackupActivity | null>(null);
  const [restoreFileOpen, setRestoreFileOpen] = useState(false);
  // The moment the section opened, for "today" and "how long ago" (the figures re-read when backups change).
  const [now] = useState(() => Date.now());
  const battery = useBattery();
  useApiEvent("backup.progressed", (a) => setProgress(a));
  useApiEvent("backup.changed", () => {
    for (const c of BACKUP_QUERIES)
      void queryClient.invalidateQueries({ queryKey: [c] });
  });
  // On a Mac, a backup opened from Finder asks for this section once it is held; on screen already, nothing else re-reads (P9.72r).
  useEffect(() => {
    if (!isMac()) return;
    return onEvent("app.openRequested", ({ route, params }) => {
      if (route === "settings" && params?.section === "backups")
        void queryClient.invalidateQueries({ queryKey: ["backup.status"] });
    });
  }, [queryClient]);

  const failed = (title: string) => (err: unknown) =>
    toast.error(title, { description: errorMessage(err) });
  const create = useApiMutation("backup.create", {
    invalidates: BACKUP_QUERIES,
    onSuccess: (r) =>
      toast.success("Backup made", {
        description:
          r.fellBack ??
          `${plural(r.backup.clients, "client")} and ${plural(r.backup.documents, "document")}, checked as it was written.`,
      }),
    onError: failed("No backup was made"),
  });
  const test = useApiMutation("backup.test", {
    invalidates: BACKUP_QUERIES,
    onSuccess: (b) => {
      if (b.test?.ok)
        toast.success("The backup restores", { description: b.test.summary });
      else
        toast.warning("The backup has problems", {
          description: b.test?.summary,
          durationMs: 12_000,
        });
    },
    onError: failed("The backup couldn’t be tested"),
  });
  const remove = useApiMutation("backup.delete", {
    invalidates: BACKUP_QUERIES,
    onSuccess: () => toast.success("Backup deleted"),
    onError: failed("The backup wasn’t deleted"),
  });
  const save = useApiMutation("backup.saveSettings", {
    invalidates: BACKUP_QUERIES,
    onError: failed("The backup settings weren’t saved"),
  });
  const chooseFolder = useApiMutation("backup.chooseFolder", {
    invalidates: BACKUP_QUERIES,
    onSuccess: (r) => {
      if (r)
        toast.success("Backups now go to the folder you chose", {
          description: "Back up now to make the first one there.",
        });
    },
    onError: failed("That folder can’t be used"),
  });
  const openFolder = useApiMutation("backup.openFolder", {
    onError: failed("The folder couldn’t be opened"),
  });
  const restore = useApiMutation("backup.restore", {
    invalidates: BACKUP_QUERIES,
  });
  const cancelRestore = useApiMutation("backup.cancelRestore", {
    invalidates: BACKUP_QUERIES,
    onSuccess: () =>
      toast.info("The restore was cancelled", {
        description: "Nothing was changed.",
      }),
    onError: failed("The restore wasn’t cancelled"),
  });
  const restart = useApiMutation("backup.restartToRestore", {
    onSuccess: () =>
      toast.info("AETERNA CRM is restarting to restore the backup"),
    onError: failed("AETERNA CRM didn’t restart"),
  });

  if (status.isPending) return { state: "loading" };
  if (status.isError)
    return {
      state: "error",
      error: status.error,
      retry: () => void status.refetch(),
      retrying: status.isFetching,
    };
  const o = status.data;
  if (!o.available)
    return {
      state: "unavailable",
      reason: o.unavailableReason ?? "Backups aren’t available on this PC.",
    };

  const activity = progress ?? o.running;
  const s = o.settings;
  const lastAge = o.lastBackup
    ? (now - new Date(o.lastBackup.at).getTime()) / 86_400_000
    : null;

  const restoreListed = async (b: BackupRecord): Promise<void> => {
    const ok = await confirm({
      title: "Restore this backup?",
      body: `The practice goes back to how it was on ${formatDateTime(b.createdAt)}: everything changed since then is replaced.\n\nThe backup is checked now and swapped in when AETERNA CRM next starts. The database as it is now is kept as a safety copy, and documents changed since are kept aside, never overwritten.`,
      confirmLabel: "Prepare the restore",
    });
    if (!ok) return;
    try {
      const r = await withReauth(() => restore.mutateAsync({ id: b.id }), {
        action: "restore a backup",
      });
      toast.success("The restore is ready", {
        description:
          r.warnings[0] ?? "Restart AETERNA CRM to swap it in, now or later.",
      });
    } catch (err) {
      if (!(err instanceof ReauthCancelled))
        toast.error("The restore wasn’t prepared", {
          description: errorMessage(err),
        });
    }
  };

  const deleteListed = async (b: BackupRecord): Promise<void> => {
    const ok = await confirm({
      title: b.present
        ? "Delete this backup?"
        : "Remove this backup from the list?",
      body: b.present
        ? `The backup made ${formatDateTime(b.createdAt)} is deleted from ${b.folder}. Documents it shares with other backups stay with them.`
        : `The backup made ${formatDateTime(b.createdAt)} isn’t where it was saved, so only its place in the list goes.`,
      confirmLabel: b.present ? "Delete backup" : "Remove from the list",
      tone: "danger",
    });
    if (ok) remove.mutate({ id: b.id });
  };

  return {
    state: "ready",
    overview: o,
    rows: list.data,
    listError: list.isError ? list.error : null,
    retryList: () => void list.refetch(),
    activity,
    busy: !!activity || create.isPending || test.isPending || restore.isPending,
    lastTone: lastAge !== null && lastAge < 2 ? "success" : "warning",
    nextWords: s.automatic && o.nextDue ? whenNext(o.nextDue, now) : "Off",
    backUpNow: () => create.mutate(undefined),
    backingUp: create.isPending,
    openFolder: () => openFolder.mutate(undefined),
    openingFolder: openFolder.isPending,
    chooseFolder: () => chooseFolder.mutate(undefined),
    choosingFolder: chooseFolder.isPending,
    useOwnFolder: () => save.mutate({ folder: null }),
    setAutomatic: (automatic) => save.mutate({ automatic }),
    setTime: (time) => save.mutate({ time }),
    saving: save.isPending,
    testBackup: (b) => test.mutate({ id: b.id }),
    restoreBackup: (b) => void restoreListed(b),
    deleteBackup: (b) => void deleteListed(b),
    restartToRestore: () => restart.mutate(undefined),
    restarting: restart.isPending,
    cancelRestore: () => cancelRestore.mutate(undefined),
    cancellingRestore: cancelRestore.isPending,
    restoreFileOpen,
    openRestoreFile: () => setRestoreFileOpen(true),
    closeRestoreFile: () => setRestoreFileOpen(false),
    openedFromFinder:
      isMac() && o.canRestore && o.openedFromFinder
        ? o.openedFromFinder.name
        : null,
    batteryLow: battery.low,
  };
}
