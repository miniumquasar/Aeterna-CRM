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
 * While the practice keeps client folders (the `clientFolders` switch), a
 * partner can also put a backup's client folders back, from the list or from
 * a file: `fileLocation.get` says where they go, `backup.chooseFile` and
 * `backup.restoreClientFolders` do it (asking first, and for the password
 * again), and `files.scanNow` then has the files listed without waiting for
 * the next scan.
 *
 * Every mutation that changes what the section shows invalidates through
 * BACKUP_QUERIES.
 *
 *   const b = useBackupsSection()
 *   if (b.state === 'ready') <BackupsSectionView {...b} />
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  BackupActivity,
  BackupOverview,
  BackupRecord,
  RestoreClientFoldersInput,
} from "@shared/contracts/backup";
import type { Channel } from "@shared/ipc/contract";
import {
  ReauthCancelled,
  withReauth,
} from "@renderer/components/session/reauth";
import { putBackWords } from "@renderer/components/system/backups/putBackWords";
import { useConfirm } from "@renderer/stores/confirm";
import { navigate } from "@renderer/stores/router";
import { toast } from "@renderer/stores/toast";
import {
  errorMessage,
  useApiEvent,
  useApiMutation,
  useApiQuery,
  type ApiCallError,
} from "@renderer/lib/api";
import { formatDateTime, plural } from "@renderer/lib/format";
import { currentSwitches } from "@renderer/lib/switches";

/** What a backup change makes stale: the overview, the list, and the database status banner's backup line. */
export const BACKUP_QUERIES: readonly Channel[] = [
  "backup.status",
  "backup.list",
  "system.databaseStatus",
];

/** Why a backup just made hasn't got the client folders, by what it says it holds. */
const NOT_HELD: Partial<
  Record<BackupRecord["clientFolders"]["state"], string>
> = {
  unreachable:
    "The drive or the share they are on didn’t answer. Everything else is in it.",
  no_room:
    "The backup folder’s drive hasn’t room for them. Everything else is in it.",
};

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
  /** The `clientFolders` switch: the list says what each backup holds of them. */
  clientFolders: boolean;
  /** Asks, then puts a listed backup's client folders back; null for a person who can't, and while they are switched off. */
  putFoldersBack: ((b: BackupRecord) => void) | null;
  /** The same from a backup file anywhere, chosen first. */
  putFoldersBackFromFile: (() => void) | null;
  choosingFoldersFile: boolean;
  restartToRestore: () => void;
  restarting: boolean;
  cancelRestore: () => void;
  cancellingRestore: boolean;
  /** The Restore from a file dialog. */
  restoreFileOpen: boolean;
  openRestoreFile: () => void;
  closeRestoreFile: () => void;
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
  const clientFolders = currentSwitches().clientFolders;
  const status = useApiQuery("backup.status", undefined, { staleTime: 10_000 });
  const list = useApiQuery("backup.list", undefined, { staleTime: 10_000 });
  const [progress, setProgress] = useState<BackupActivity | null>(null);
  const [restoreFileOpen, setRestoreFileOpen] = useState(false);
  // The moment the section opened, for "today" and "how long ago" (the figures re-read when backups change).
  const [now] = useState(() => Date.now());
  useApiEvent("backup.progressed", (a) => setProgress(a));
  useApiEvent("backup.changed", () => {
    for (const c of BACKUP_QUERIES)
      void queryClient.invalidateQueries({ queryKey: [c] });
  });

  const failed = (title: string) => (err: unknown) =>
    toast.error(title, { description: errorMessage(err) });
  const create = useApiMutation("backup.create", {
    invalidates: BACKUP_QUERIES,
    onSuccess: (r) => {
      const { clients, documents, clientFolders: held } = r.backup;
      const lacks = clientFolders ? NOT_HELD[held.state] : undefined;
      if (lacks) {
        toast.warning("Backup made, without the client folders", {
          description: [lacks, r.fellBack].filter(Boolean).join(" "),
          durationMs: 12_000,
        });
        return;
      }
      const holds =
        clientFolders && held.state === "included"
          ? `${plural(clients, "client")}, ${plural(documents, "document")} and ${plural(held.files, "client-folder file")}`
          : `${plural(clients, "client")} and ${plural(documents, "document")}`;
      toast.success("Backup made", {
        description: r.fellBack ?? `${holds}, checked as it was written.`,
      });
    },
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
  const place = useApiQuery("fileLocation.get", undefined, {
    staleTime: 10_000,
    enabled: clientFolders,
  });
  const chooseFile = useApiMutation("backup.chooseFile", {
    onError: failed("That backup can’t be used"),
  });
  const putBack = useApiMutation("backup.restoreClientFolders", {
    invalidates: BACKUP_QUERIES,
  });
  // The files are listed at the next scan whatever comes of this one, so a refusal (one is running already) needs no word.
  const scan = useApiMutation("files.scanNow");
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

  const putBackFrom = async (
    backup: RestoreClientFoldersInput,
    made: string | null,
    files: number,
  ): Promise<void> => {
    const where = place.data ?? (await place.refetch()).data;
    if (where?.state !== "ready") {
      const open = await confirm({
        title: "The client folders aren’t ready on this PC",
        body: "Choose their place, or connect this PC to it, in Settings → Client folders. Then put them back from here.",
        confirmLabel: "Open Client folders",
      });
      if (open) navigate("settings", { section: "clientFolders" });
      return;
    }
    const what = `The backup made ${formatDateTime(made)} holds ${plural(files, "file")} from the client folders. They go back into ${where.path ?? "the client folders’ place"}.`;
    const ok = await confirm({
      title: "Put the client folders back?",
      body: `${what}\n\nNothing there is overwritten, moved or deleted. A file that is there with the same content is left as it is, and where a different file has the name, the one put back gets a number.`,
      confirmLabel: "Put them back",
    });
    if (!ok) return;
    try {
      const result = await withReauth(() => putBack.mutateAsync(backup), {
        action: "put client folders back",
      });
      const { tone, title, description } = putBackWords(result);
      toast[tone](title, { description, ...(tone === "success" ? {} : { durationMs: 12_000 }) });
      if (result.putBack > 0) scan.mutate(undefined);
    } catch (err) {
      if (!(err instanceof ReauthCancelled))
        toast.error("The client folders weren’t put back", {
          description: errorMessage(err),
        });
    }
  };

  const putBackFromFile = async (): Promise<void> => {
    const chosen = await chooseFile.mutateAsync(undefined).catch(() => null);
    if (!chosen) return;
    const { createdAt, clientFiles, ownKey } = chosen.summary;
    if (clientFiles === 0 || !ownKey) {
      toast.error("Choose another backup", {
        description:
          clientFiles === 0
            ? "That one holds no files from the client folders."
            : "That one was made with another key. Only a backup made with this PC’s key can put them back.",
      });
      return;
    }
    await putBackFrom({ token: chosen.token }, createdAt, clientFiles);
  };
  const canPutBack = clientFolders && o.canRestore;

  return {
    state: "ready",
    overview: o,
    rows: list.data,
    listError: list.isError ? list.error : null,
    retryList: () => void list.refetch(),
    activity,
    busy:
      !!activity ||
      create.isPending ||
      test.isPending ||
      restore.isPending ||
      putBack.isPending,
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
    clientFolders,
    putFoldersBack: canPutBack
      ? (b) =>
          void putBackFrom({ id: b.id }, b.createdAt, b.clientFolders.files)
      : null,
    putFoldersBackFromFile: canPutBack ? () => void putBackFromFile() : null,
    choosingFoldersFile: chooseFile.isPending,
    restartToRestore: () => restart.mutate(undefined),
    restarting: restart.isPending,
    cancelRestore: () => cancelRestore.mutate(undefined),
    cancellingRestore: cancelRestore.isPending,
    restoreFileOpen,
    openRestoreFile: () => setRestoreFileOpen(true),
    closeRestoreFile: () => setRestoreFileOpen(false),
  };
}
