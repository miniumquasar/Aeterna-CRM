/**
 * Migrations for the integrations (Companies House, the assistant and HMRC) domain: ids 1200 to 1299 ('1200_name'), oldest first.
 * Add each migration as its own file in this folder and list it here.
 * Tables may reference core tables and lower-numbered domains only.
 */
import type { Migration } from '../../migrate'
import { migration1201CompaniesHouse } from './1201_companies_house'
import { migration1202Assistant } from './1202_assistant'
import { migration1203ConversationClient } from './1203_conversation_client'
import { migration1210HmrcConnections } from './1210_hmrc_connections'
import { migration1211HmrcApiLog } from './1211_hmrc_api_log'
import { migration1212HmrcRelationships } from './1212_hmrc_relationships'
import { migration1213HmrcInvitations } from './1213_hmrc_invitations'
import { migration1214VatObligations } from './1214_vat_obligations'
import { migration1215VatLiabilities } from './1215_vat_liabilities'
import { migration1216VatPayments } from './1216_vat_payments'
import { migration1217VatPenalties } from './1217_vat_penalties'
import { migration1218VatCustomerInfo } from './1218_vat_customer_info'
import { migration1219VatReturns } from './1219_vat_returns'
import { migration1220HmrcPaymentJourneys } from './1220_hmrc_payment_journeys'
import { migration1221HmrcSyncRuns } from './1221_hmrc_sync_runs'
import { migration1222HmrcSyncClientResults } from './1222_hmrc_sync_client_results'
import { migration1223HmrcSnapshots } from './1223_hmrc_snapshots'
import { migration1224ItsaStatus } from './1224_itsa_status'
import { migration1225ItsaBusinesses } from './1225_itsa_businesses'
import { migration1226ItsaObligations } from './1226_itsa_obligations'
import { migration1227ItsaCalculations } from './1227_itsa_calculations'
import { migration1228SaAccountSnapshots } from './1228_sa_account_snapshots'
import { migration1229SaPenalties } from './1229_sa_penalties'
import { migration1230VatReturnDrafts } from './1230_vat_return_drafts'
import { migration1231HmrcIdentityFp } from './1231_hmrc_identity_fp'
import { migration1232ItsaBiss } from './1232_itsa_biss'
import { migration1233InstantShape } from './1233_instant_shape'

export const integrationsMigrations: readonly Migration[] = [migration1201CompaniesHouse, migration1202Assistant, migration1203ConversationClient, migration1210HmrcConnections, migration1211HmrcApiLog, migration1212HmrcRelationships, migration1213HmrcInvitations, migration1214VatObligations, migration1215VatLiabilities, migration1216VatPayments, migration1217VatPenalties, migration1218VatCustomerInfo, migration1219VatReturns, migration1220HmrcPaymentJourneys, migration1221HmrcSyncRuns, migration1222HmrcSyncClientResults, migration1223HmrcSnapshots, migration1224ItsaStatus, migration1225ItsaBusinesses, migration1226ItsaObligations, migration1227ItsaCalculations, migration1228SaAccountSnapshots, migration1229SaPenalties, migration1230VatReturnDrafts, migration1231HmrcIdentityFp, migration1232ItsaBiss, migration1233InstantShape]
