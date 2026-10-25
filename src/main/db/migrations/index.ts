import type { Migration } from '../migrate'
import { migration0007 } from './0007_practice_registers'
import { migration0008 } from './0008_data_integrity'
import { migration0009 } from './0009_licence_markers'
import { migration0010 } from './0010_client_foreign_keys'
import { migration0011 } from './0011_reference_registers'
import { migration0012 } from './0012_organise'
import { migration0013 } from './0013_users'
import { migration0014 } from './0014_drop_experimental'
import { migration0015 } from './0015_access_integrity'
import { migration0016 } from './0016_email_backups'
import { migration0017 } from './0017_setup'
import { migration0018 } from './0018_people'
import { migration0019 } from './0019_activity'
import { migration0020 } from './0020_audit_seals'
import { migration0021 } from './0021_no_longer_clients'

/**
 * Ordered registry of versioned migrations. Append only.
 * database.ts's user_version block owns the schema up to version 6;
 * everything from 0007 onwards lives here.
 */
export const MIGRATIONS: readonly Migration[] = [migration0007, migration0008, migration0009, migration0010, migration0011, migration0012, migration0013, migration0014, migration0015, migration0016, migration0017, migration0018, migration0019, migration0020, migration0021]
