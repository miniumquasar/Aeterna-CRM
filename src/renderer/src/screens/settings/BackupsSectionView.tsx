/**
 * Settings → Backups, drawn: where the backups stand (the last and the next,
 * how many are kept), Back up now, the daily schedule, the backup folder
 * (another drive recommended), every backup with Test, Restore and Delete, a
 * restore waiting for the next start, the recovery sheet, and on a Mac a
 * backup file opened from Finder, offered for restore (P9.72i), and a note
 * by Back up now while the battery is low (P9.72k). Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useBackupsSection(). Owned by the backup domain.
 */
import type { ReactNode } from "react";
import {
  ArchiveRestore,
  BatteryLow,
  CalendarClock,
  CircleAlert,
  DatabaseBackup,
  FolderInput,
  FolderOpen,
  HardDrive,
  History,
  RotateCw,
  Undo2,
} from "lucide-react";
import { BACKUP_TIME_CHOICES } from "@shared/domain/recovery";
import { RecoverySheetActions } from "@renderer/components/recovery/RecoverySheetActions";
import { RestoreDialog } from "@renderer/components/recovery/RestoreDialog";
import { Banner } from "@renderer/components/system/Banner";
import { BackupProgress } from "@renderer/components/system/backups/BackupProgress";
import { BackupTable } from "@renderer/components/system/backups/BackupTable";
import { formatBytes } from "@renderer/components/system/format";
import {
  Field,
  GlassBadge,
  GlassButton,
  Loading,
  LoadProblem,
  Select,
  StatTile,
  Toggle,
} from "@renderer/components/ui";
import { formatDateTime, formatRelative } from "@renderer/lib/format";
import type { BackupsSectionReady } from "./useBackupsSection";

function Block({
  id,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <section aria-labelledby={id} className="hairline border-t pt-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            id={id}
            className="font-display text-[15px] font-semibold text-fg"
          >
            {title}
          </h3>
          {description && (
            <p className="mt-0.5 max-w-2xl text-[13px] leading-5 text-fg-muted">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {children}
    </section>
  );
}

export function BackupsSectionView({
  overview: o,
  rows,
  listError,
  retryList,
  activity,
  busy,
  lastTone,
  nextWords,
  backUpNow,
  backingUp,
  openFolder,
  openingFolder,
  chooseFolder,
  choosingFolder,
  useOwnFolder,
  setAutomatic,
  setTime,
  saving,
  testBackup,
  restoreBackup,
  deleteBackup,
  restartToRestore,
  restarting,
  cancelRestore,
  cancellingRestore,
  restoreFileOpen,
  openRestoreFile,
  closeRestoreFile,
  openedFromFinder,
  batteryLow,
}: BackupsSectionReady): JSX.Element {
  const s = o.settings;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <StatTile
            label="Last backup"
            icon={History}
            tone={lastTone}
            value={o.lastBackup ? formatRelative(o.lastBackup.at) : "None yet"}
            hint={
              o.lastBackup
                ? `${o.lastBackup.kind === "automatic" ? "Automatic" : "Backed up by hand"} · ${formatDateTime(o.lastBackup.at)}`
                : "Back up now to make the first."
            }
            countUp={false}
          />
          <StatTile
            label="Next automatic backup"
            icon={CalendarClock}
            tone={s.automatic ? "neutral" : "warning"}
            value={nextWords}
            hint={
              s.automatic
                ? `Every day at ${s.time}`
                : "Turn automatic backups on below."
            }
            countUp={false}
          />
          <StatTile
            label="Backups kept"
            icon={HardDrive}
            value={o.count.toLocaleString("en-GB")}
            hint={`${formatBytes(o.totalBytes)} in all · the newest ${o.keep} automatic`}
            countUp={false}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton
            variant="primary"
            icon={DatabaseBackup}
            loading={backingUp}
            disabled={busy && !backingUp}
            onClick={backUpNow}
            data-testid="backup-now"
          >
            Back up now
          </GlassButton>
          {o.canRestore && (
            <GlassButton
              icon={ArchiveRestore}
              disabled={busy}
              onClick={openRestoreFile}
            >
              Restore from a file…
            </GlassButton>
          )}
          <GlassButton
            variant="ghost"
            icon={FolderOpen}
            loading={openingFolder}
            onClick={openFolder}
          >
            Open the backup folder
          </GlassButton>
        </div>
        {batteryLow && (
          <p
            role="note"
            className="flex items-center gap-2 text-[13px] leading-5 text-fg-muted"
          >
            <BatteryLow
              size={16}
              strokeWidth={1.8}
              className="shrink-0 text-warning"
              aria-hidden
            />
            Your Mac’s battery is low. Connect the charger before a long
            backup.
          </p>
        )}
        {activity && <BackupProgress activity={activity} />}
      </div>

      {openedFromFinder && (
        <Banner
          tone="accent"
          icon={ArchiveRestore}
          label="A backup file you opened"
          title="You opened a backup file in Finder"
          body="Restoring it asks for your password, checks the file, and swaps it in when AETERNA CRM next starts. The database as it is now is kept as a safety copy."
          actions={
            <GlassButton
              size="sm"
              variant="primary"
              icon={ArchiveRestore}
              disabled={busy}
              onClick={openRestoreFile}
            >
              {`Restore the backup you opened (${openedFromFinder})`}
            </GlassButton>
          }
        />
      )}
      {o.pendingRestore && (
        <Banner
          tone="accent"
          icon={ArchiveRestore}
          label="A restore is waiting"
          title={`A restore is waiting: the backup made ${o.pendingRestore.backupMadeAt ? formatDateTime(o.pendingRestore.backupMadeAt) : "earlier"}`}
          body={`It is swapped in when AETERNA CRM next starts${o.pendingRestore.requestedBy ? ` (prepared by ${o.pendingRestore.requestedBy})` : ""}. Everyone signed in on this PC is signed out, and the database as it is now is kept as a safety copy.`}
          actions={
            o.canRestore ? (
              <>
                <GlassButton
                  size="sm"
                  variant="primary"
                  icon={RotateCw}
                  loading={restarting}
                  onClick={restartToRestore}
                >
                  Restart now
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="ghost"
                  icon={Undo2}
                  loading={cancellingRestore}
                  onClick={cancelRestore}
                >
                  Cancel the restore
                </GlassButton>
              </>
            ) : undefined
          }
        />
      )}
      {o.lastError && (
        <Banner
          tone="danger"
          icon={CircleAlert}
          label="The last automatic backup"
          title={`The automatic backup on ${formatDateTime(o.lastError.at)} didn’t work`}
          body={`${o.lastError.message} It is tried again an hour later; Back up now tries at once.`}
        />
      )}
      {o.folder.problem && (
        <Banner
          tone="warning"
          icon={FolderInput}
          label="Backup folder"
          title="The backup folder isn’t available"
          body={o.folder.problem}
        />
      )}

      <Block
        id="backups-automatic"
        title="Automatic backups"
        description={`The newest ${o.keep} automatic backups are kept. Backups made with Back up now stay until a partner deletes them.`}
      >
        <div className="flex max-w-2xl flex-col gap-4">
          <Toggle
            checked={s.automatic}
            onChange={setAutomatic}
            label="Back up automatically once a day"
            description="A backup missed while the PC was off is made the next time AETERNA CRM starts."
            disabled={saving}
          />
          <Field
            label="Time of day"
            hint="This PC’s time. Choose a time the PC is usually on."
          >
            <Select
              value={s.time}
              onChange={setTime}
              options={BACKUP_TIME_CHOICES.map((t) => ({ value: t, label: t }))}
              disabled={!s.automatic || saving}
              className="w-36"
            />
          </Field>
        </div>
      </Block>

      <Block
        id="backups-folder"
        title="Where backups go"
        description="Everything in a backup is encrypted with the database key, so a lost drive gives nothing away. The key itself is never in a backup."
        actions={
          <>
            <GlassButton
              size="sm"
              icon={FolderInput}
              loading={choosingFolder}
              onClick={chooseFolder}
            >
              Choose a folder…
            </GlassButton>
            {o.folder.chosen && (
              <GlassButton
                size="sm"
                variant="ghost"
                onClick={useOwnFolder}
                disabled={saving}
              >
                Use AETERNA CRM’s own folder
              </GlassButton>
            )}
          </>
        }
      >
        <div className="glass-sunken flex flex-col gap-2 rounded-xl px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {o.folder.isDefault ? (
              <GlassBadge tone="warning" dot>
                AETERNA CRM’s own folder
              </GlassBadge>
            ) : o.folder.sameDriveAsData ? (
              <GlassBadge tone="warning" dot>
                Same drive as the practice’s data
              </GlassBadge>
            ) : (
              <GlassBadge tone="success" dot>
                Another drive
              </GlassBadge>
            )}
          </div>
          <p
            className="break-all font-mono text-[12.5px] leading-5 text-fg"
            translate="no"
          >
            {o.folder.path}
          </p>
          {(o.folder.isDefault || o.folder.sameDriveAsData) && (
            <p className="text-[13px] leading-5 text-fg-muted">
              If this PC’s drive fails or the PC is stolen, backups on it go
              too. Choose a folder on another drive, a NAS or a USB drive kept
              away from the PC.
            </p>
          )}
        </div>
      </Block>

      <Block
        id="backups-list"
        title="Backups"
        description="Test any backup now and then: a trial restore that opens it with the key and checks every document, changing nothing."
      >
        {listError ? (
          <LoadProblem
            size="sm"
            title="The list of backups couldn’t be read"
            error={listError}
            onRetry={retryList}
          />
        ) : !rows ? (
          <Loading label="Reading the list of backups…" />
        ) : (
          <BackupTable
            rows={rows}
            canRestore={o.canRestore}
            busy={busy}
            automaticTime={s.automatic ? s.time : null}
            onTest={testBackup}
            onRestore={restoreBackup}
            onDelete={deleteBackup}
          />
        )}
      </Block>

      <Block
        id="backups-recovery"
        title="Recovery sheet"
        description="The database key on one page. A new PC needs a backup and this sheet; keep the paper sealed and locked away, apart from the PC and its backups."
      >
        <RecoverySheetActions />
      </Block>

      <RestoreDialog
        open={restoreFileOpen}
        onClose={closeRestoreFile}
        mode="settings"
      />
    </div>
  );
}
