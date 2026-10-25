/**
 * Companies House CRM — Preload bridge (v5 stabilized)
 *
 * Every channel is typed via the shared `IElectronAPI` contract. If you add
 * an IPC call here without also adding it to IElectronAPI, tsc will fail at
 * the `satisfies IElectronAPI` check at the bottom of this file — that is
 * the firewall against type-drift between preload + shared types that
 * caused ~40 of v5's 50 typecheck errors.
 *
 * Return-shape conventions this file implements:
 *
 *   • Every other mutation — returns `{success: boolean; …; error?: string}`
 *     so the legacy callers can keep `if (res.success && res.items)`.
 *
 *   • Pure reads that list rows — return the raw array/entity directly.
 *     Errors bubble to the caller's try/catch.
 */

import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'
import type {
  AiPullProgress,
  AmlRecord,
  AppDocument,
  AiMessage,
  AiSession,
  ApiSettings,
  BackupActivity,
  BackupRecord,
  CHCompany,
  CHCompanyDetail,
  ChChange,
  CHStreamEndpoint,
  CHStreamStatus,
  NotificationsChanged,
  ClientAR,
  ClientService,
  CommunicationLog,
  DashboardStats,
  ARSummary,
  EmailTemplate,
  FirmData,
  HmrcSubmission,
  IdleWarning,
  IElectronAPI,
  Interaction,
  OnboardingObservation,
  PartnershipMember,
  Payment,
  PaymentReceipt,
  SignedOutNotice,
  Task,
  TimelineEvent,
  TrustMember,
  User,
  WipItem,
  LicenceStatus,
  MenuAction,
  ProblemNotice
} from '@shared/types'

// ── Minimal platform shim ───────────────────────────────────────────────────

const electronAPI = {
  platform: process.platform,
  versions: { ...process.versions },
  webFrame: {
    setZoomFactor: (factor: number): void => webFrame.setZoomFactor(factor)
  }
} as const

// ── The full API surface ────────────────────────────────────────────────────

const api: IElectronAPI = {
  // ── System ────────────────────────────────────────────────────────────────
  ping: () => ipcRenderer.invoke('system:ping'),
  getSystemStatus: () => ipcRenderer.invoke('system:status'),
  getAppVersion: () => ipcRenderer.invoke('system:get-app-version'),
  getAbout: () => ipcRenderer.invoke('system:about'),
  menu: {
    onAction: (callback) => {
      const channel = 'app:menu'
      const listener = (_e: Electron.IpcRendererEvent, action: MenuAction): void => callback(action)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    }
  },
  reports: {
    practice: () => ipcRenderer.invoke('reports:practice'),
    exportPdf: () => ipcRenderer.invoke('reports:export-pdf')
  },

  // ── Auth ──────────────────────────────────────────────────────────────────
  logout: () => ipcRenderer.invoke('auth:logout'),
  devGetFirstUser: () => ipcRenderer.invoke('dev:get-first-user'),
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    createFirstPartner: (input) => ipcRenderer.invoke('auth:create-first-partner', input),
    login: (username, password) => ipcRenderer.invoke('auth:login', username, password),
    logout: () => ipcRenderer.invoke('auth:logout'),
    changePassword: (currentPassword, nextPassword) => ipcRenderer.invoke('auth:change-password', currentPassword, nextPassword),
    acceptInvite: (code, input) => ipcRenderer.invoke('auth:accept-invite', code, input),
    devGetFirstUser: () => ipcRenderer.invoke('dev:get-first-user')
  },

  // ── First-run setup ───────────────────────────────────────────────────────
  setup: {
    status: () => ipcRenderer.invoke('setup:status'),
    saveFirm: (input) => ipcRenderer.invoke('setup:save-firm', input),
    mark: (step, state) => ipcRenderer.invoke('setup:mark', step, state),
    finish: () => ipcRenderer.invoke('setup:finish'),
    printVaultSheet: (passphrase) => ipcRenderer.invoke('setup:print-vault-sheet', passphrase)
  },

  // ── People (Settings → People) ────────────────────────────────────────────
  people: {
    overview: () => ipcRenderer.invoke('users:overview'),
    invite: (input) => ipcRenderer.invoke('users:invite', input),
    cancelInvite: (inviteId) => ipcRenderer.invoke('users:cancel-invite', inviteId),
    setRole: (userId, role) => ipcRenderer.invoke('users:set-role', userId, role),
    setAccess: (userId, active) => ipcRenderer.invoke('users:set-access', userId, active),
    unlock: (userId) => ipcRenderer.invoke('users:unlock', userId),
    resetPassword: (userId) => ipcRenderer.invoke('users:reset-password', userId),
    remove: (userId) => ipcRenderer.invoke('users:remove', userId),
    setIdleMinutes: (minutes) => ipcRenderer.invoke('users:set-idle-minutes', minutes)
  },

  // ── The session: activity, and signing out after a time without use ──────
  session: {
    activity: () => ipcRenderer.send('session:activity'),
    onIdleWarning: (callback) => {
      const channel = 'session:idle-warning'
      const listener = (_e: Electron.IpcRendererEvent, warning: IdleWarning): void => callback(warning)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    },
    onSignedOut: (callback) => {
      const channel = 'session:signed-out'
      const listener = (_e: Electron.IpcRendererEvent, notice: SignedOutNotice): void => callback(notice)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    }
  },

  // ── Clients ───────────────────────────────────────────────────────────────
  getClients: () => ipcRenderer.invoke('clients:get-all'),
  getClient: (idOrRef) => ipcRenderer.invoke('clients:get', idOrRef),
  createClient: (data) => ipcRenderer.invoke('clients:create', data),
  updateClient: (id, data) => ipcRenderer.invoke('clients:update', id, data),
  deleteClient: (id) => ipcRenderer.invoke('clients:delete', id),
  importClients: (data) => ipcRenderer.invoke('clients:import', data),
  getAssignableUsers: () => ipcRenderer.invoke('clients:assignable-users'),
  assignClients: (input) => ipcRenderer.invoke('clients:assign', input),

  // ── Client services / members ─────────────────────────────────────────────
  getClientServices: (clientRef) => ipcRenderer.invoke('clients:get-services', clientRef),
  upsertClientService: (data) => ipcRenderer.invoke('clients:upsert-service', data),
  deleteClientService: (id) => ipcRenderer.invoke('clients:delete-service', id),
  getPartnershipMembers: (clientRef) =>
    ipcRenderer.invoke('clients:get-partnership-members', clientRef),
  savePartnershipMembers: (clientRef, members) =>
    ipcRenderer.invoke('clients:save-partnership-members', clientRef, members),
  getTrustMembers: (clientRef) => ipcRenderer.invoke('clients:get-trust-members', clientRef),
  saveTrustMembers: (clientRef, members) =>
    ipcRenderer.invoke('clients:save-trust-members', clientRef, members),

  // ── Companies House ───────────────────────────────────────────────────────
  searchCompanies: (query) => ipcRenderer.invoke('ch:search', query),
  getCompanyProfile: (num) => ipcRenderer.invoke('ch:get-profile', num),
  syncClientFromCH: (clientId, companyNumber) =>
    ipcRenderer.invoke('ch:sync-client', clientId, companyNumber),

  // ── Tasks / HMRC / AML ────────────────────────────────────────────────────
  getTasks: () => ipcRenderer.invoke('tasks:get-all'),
  createTask: (data) => ipcRenderer.invoke('tasks:create', data),
  updateTask: (id, data) => ipcRenderer.invoke('tasks:update', id, data),
  deleteTask: (id) => ipcRenderer.invoke('tasks:delete', id),
  getHmrcSubmissions: (clientRef) => ipcRenderer.invoke('hmrc:list', clientRef),
  createHmrcSubmission: (data) => ipcRenderer.invoke('hmrc:create', data),
  updateHmrcSubmission: (id, data) => ipcRenderer.invoke('hmrc:update', id, data),
  deleteHmrcSubmission: (id) => ipcRenderer.invoke('hmrc:delete', id),
  getAmlRecords: () => ipcRenderer.invoke('aml:get-all'),
  upsertAmlRecord: (data) => ipcRenderer.invoke('aml:upsert', data),

  // ── WIP ──────────────────────────────────────────────────────────────────
  getWipItems: (clientRef) => ipcRenderer.invoke('wip:list', clientRef),
  createWipItem: (data) => ipcRenderer.invoke('wip:create', data),
  updateWipItem: (id, data) => ipcRenderer.invoke('wip:update', id, data),
  deleteWipItem: (id) => ipcRenderer.invoke('wip:delete', id),

  // ── Interactions ──────────────────────────────────────────────────────────
  getInteractions: (clientRef) => ipcRenderer.invoke('interactions:list', clientRef),
  createInteraction: (data) => ipcRenderer.invoke('interactions:create', data),
  updateInteraction: (id, data) => ipcRenderer.invoke('interactions:update', id, data),
  deleteInteraction: (id) => ipcRenderer.invoke('interactions:delete', id),

  // ── Payments + AR ─────────────────────────────────────────────────────────
  getPayments: (params) => ipcRenderer.invoke('payments:list', params),
  createPayment: (data) => ipcRenderer.invoke('payments:create', data),
  updatePayment: (id, data) => ipcRenderer.invoke('payments:update', id, data),
  deletePayment: (id) => ipcRenderer.invoke('payments:delete', id),
  getClientAR: (clientRef) => ipcRenderer.invoke('ar:get-client', clientRef),
  getAllClientAR: () => ipcRenderer.invoke('ar:get-all-clients'),
  getARSummary: () => ipcRenderer.invoke('ar:get-summary'),
  getPaymentReceipts: (clientRef) => ipcRenderer.invoke('ar:get-receipts', clientRef),
  addPaymentReceipt: (data) => ipcRenderer.invoke('ar:add-receipt', data),
  deletePaymentReceipt: (id) => ipcRenderer.invoke('ar:delete-receipt', id),

  // ── Dashboard ─────────────────────────────────────────────────────────────
  getDashboardStats: () => ipcRenderer.invoke('dashboard:stats'),
  deadlines: {
    list: (query) => ipcRenderer.invoke('deadlines:list', query),
    complete: (input) => ipcRenderer.invoke('deadlines:complete', input)
  },

  // ── Settings & firm ───────────────────────────────────────────────────────
  getApiSettings: () => ipcRenderer.invoke('settings:get'),
  saveApiSettings: (data) => ipcRenderer.invoke('settings:save', data),
  getFirmData: () => ipcRenderer.invoke('settings:get-firm-data'),
  saveFirmData: (data) => ipcRenderer.invoke('settings:save-firm-data', data),
  testApiConnection: () => ipcRenderer.invoke('settings:test-connection'),
  testHmrcConnection: () => ipcRenderer.invoke('settings:test-hmrc'),
  testTwilioConnection: () => ipcRenderer.invoke('settings:test-twilio'),
  seedSampleData: () => ipcRenderer.invoke('settings:seed-data'),

  // ── Documents ─────────────────────────────────────────────────────────────
  getDocuments: (clientRef) => ipcRenderer.invoke('documents:list', clientRef),
  uploadDocument: (clientRef, filePath, filename, category) =>
    ipcRenderer.invoke('documents:upload', clientRef, filePath, filename, category),
  deleteDocument: (id) => ipcRenderer.invoke('documents:delete', id),
  openDocument: (id) => ipcRenderer.invoke('documents:open', id),
  pathForFile: (file) => webUtils.getPathForFile(file),

  // ── Activity timeline ─────────────────────────────────────────────────────
  getActivityTimeline: (clientRef) => ipcRenderer.invoke('activity:get-timeline', clientRef),

  // ── Email templates ───────────────────────────────────────────────────────
  listEmailTemplates: (clientRef) => ipcRenderer.invoke('email-templates:list', clientRef),
  upsertEmailTemplate: (data) => ipcRenderer.invoke('email-templates:upsert', data),
  deleteEmailTemplate: (id) => ipcRenderer.invoke('email-templates:delete', id),
  resetEmailTemplateDefault: (templateKey) =>
    ipcRenderer.invoke('email-templates:reset-default', templateKey),
  aiGenerateEmail: (params) => ipcRenderer.invoke('email-templates:ai-generate', params),
  templates: {
    list: (clientRef) => ipcRenderer.invoke('email-templates:list', clientRef),
    get: (templateKey, clientRef) =>
      ipcRenderer.invoke('email-templates:get', templateKey, clientRef)
  },

  // ── AI chat ───────────────────────────────────────────────────────────────
  aiChat: (params) => ipcRenderer.invoke('ai:chat', params),
  aiGetHistory: (sessionId) => ipcRenderer.invoke('ai:get-history', sessionId),
  aiListSessions: () => ipcRenderer.invoke('ai:list-sessions'),
  aiDeleteSession: (sessionId) => ipcRenderer.invoke('ai:delete-session', sessionId),
  getOllamaModels: () => ipcRenderer.invoke('ai:list-models'),

  // ── The assistant on this computer ───────────────────────────────────────
  ai: {
    status: () => ipcRenderer.invoke('ai:status'),
    pullModel: (model) => ipcRenderer.invoke('ai:pull-model', model),
    cancelPull: () => ipcRenderer.invoke('ai:cancel-pull'),
    onPullProgress: (callback) => {
      const channel = 'ai:pull-progress'
      const listener = (_e: Electron.IpcRendererEvent, progress: AiPullProgress): void => callback(progress)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    },
    summarise: (request) => ipcRenderer.invoke('ai:summarise', request)
  },

  // ── Email ─────────────────────────────────────────────────────────────────
  email: {
    status: () => ipcRenderer.invoke('email:status'),
    send: (input) => ipcRenderer.invoke('email:send', input),
    getSettings: () => ipcRenderer.invoke('settings:get-email'),
    saveSettings: (input) => ipcRenderer.invoke('settings:save-email', input),
    sendTest: (to) => ipcRenderer.invoke('settings:test-email', to),
    microsoftSignIn: () => ipcRenderer.invoke('settings:m365-sign-in'),
    microsoftSignOut: () => ipcRenderer.invoke('settings:m365-sign-out')
  },

  // ── Messages sent (Communications) ─────────────────────────────────────────
  logCommunication: (data) => ipcRenderer.invoke('comms:log-send', data),
  getCommunicationLog: (clientRef) => ipcRenderer.invoke('comms:get-log', clientRef),
  deleteCommunicationLog: (id) => ipcRenderer.invoke('comms:delete-log', id),
  comms: {
    suggestTemplate: (clientRef) => ipcRenderer.invoke('comms:suggest-template', clientRef)
  },

  // ── Onboarding observations ──────────────────────────────────────────────
  getOnboardingObservations: (clientRef) =>
    ipcRenderer.invoke('onboarding:get-observations', clientRef),
  scanOnboardingGaps: (clientRef) => ipcRenderer.invoke('onboarding:scan', clientRef),
  updateObservation: (id, status, notes) =>
    ipcRenderer.invoke('onboarding:update-observation', id, status, notes),
  getOnboardingWorklist: () => ipcRenderer.invoke('onboarding:worklist'),

  references: {
    listPractice: () => ipcRenderer.invoke('references:list-practice'),
    savePractice: (input) => ipcRenderer.invoke('references:save-practice', input),
    deletePractice: (id) => ipcRenderer.invoke('references:delete-practice', id),
    getClientSheet: (clientRef) => ipcRenderer.invoke('references:client-sheet', clientRef),
    saveClientIdentifier: (input) => ipcRenderer.invoke('references:save-client-identifier', input),
    deleteClientIdentifier: (id) => ipcRenderer.invoke('references:delete-client-identifier', id),
    saveAuthorisation: (input) => ipcRenderer.invoke('references:save-authorisation', input),
    listWaitingAuthorisations: () => ipcRenderer.invoke('references:waiting-authorisations'),
    find: (query) => ipcRenderer.invoke('references:find', query)
  },

  recovery: {
    getStatus: () => ipcRenderer.invoke('recovery:status'),
    savePdf: (password) => ipcRenderer.invoke('recovery:pdf', password),
    print: (password) => ipcRenderer.invoke('recovery:print', password)
  },

  data: {
    getCatalogue: () => ipcRenderer.invoke('data:catalogue'),
    getRows: (query) => ipcRenderer.invoke('data:rows', query),
    getClientFile: (clientRef) => ipcRenderer.invoke('data:client-file', clientRef)
  },

  vault: {
    getStatus: () => ipcRenderer.invoke('vault:status'),
    setUp: (passphrase) => ipcRenderer.invoke('vault:set-up', passphrase),
    unlock: (passphrase) => ipcRenderer.invoke('vault:unlock', passphrase),
    lock: () => ipcRenderer.invoke('vault:lock'),
    changePassphrase: (current, next) => ipcRenderer.invoke('vault:change-passphrase', current, next),
    list: (scope) => ipcRenderer.invoke('vault:list', scope),
    setGovernmentSignIn: (allowed) => ipcRenderer.invoke('vault:set-government-sign-in', allowed),
    save: (input) => ipcRenderer.invoke('vault:save', input),
    reveal: (secretId, options) => ipcRenderer.invoke('vault:reveal', secretId, options),
    removeSecret: (secretId) => ipcRenderer.invoke('vault:remove-secret', secretId),
    remove: (entryId) => ipcRenderer.invoke('vault:remove', entryId),
    recordConsent: (input) => ipcRenderer.invoke('vault:record-consent', input),
    withdrawConsent: (clientRef) => ipcRenderer.invoke('vault:withdraw-consent', clientRef),
    setAuthorisationCode: (authorisationId, code) => ipcRenderer.invoke('vault:set-authorisation-code', authorisationId, code),
    revealAuthorisationCode: (authorisationId) => ipcRenderer.invoke('vault:reveal-authorisation-code', authorisationId),
    recordConsents: (clientRefs, details) => ipcRenderer.invoke('vault:record-consents', clientRefs, details),
    previewWorkbookPasswords: (token) => ipcRenderer.invoke('vault:preview-workbook-passwords', token),
    importWorkbookPasswords: (token, fingerprint) => ipcRenderer.invoke('vault:import-workbook-passwords', token, fingerprint)
  },
  scanAllOnboardingGaps: () => ipcRenderer.invoke('onboarding:scan-all'),

  // ── Backups ───────────────────────────────────────────────────────────────
  // A backup file someone picks stays in the main process; the screen holds an expiring token.
  backups: {
    status: () => ipcRenderer.invoke('backup:status'),
    list: () => ipcRenderer.invoke('backup:list'),
    create: (notes) => ipcRenderer.invoke('backup:create', notes),
    test: (backupId) => ipcRenderer.invoke('backup:test', backupId),
    remove: (backupId) => ipcRenderer.invoke('backup:delete', backupId),
    saveSettings: (settings) => ipcRenderer.invoke('backup:save-settings', settings),
    chooseFolder: () => ipcRenderer.invoke('backup:choose-folder'),
    copy: (backupId) => ipcRenderer.invoke('backup:copy', backupId),
    openFolder: () => ipcRenderer.invoke('backup:open-folder'),
    restore: (backupId, password, recoveryKey) => ipcRenderer.invoke('backup:restore', backupId, password, recoveryKey),
    chooseFile: () => ipcRenderer.invoke('backup:choose-file'),
    restoreFile: (token, input) => ipcRenderer.invoke('backup:restore-file', token, input),
    unlock: (recoveryKey) => ipcRenderer.invoke('backup:unlock', recoveryKey),
    onActivity: (callback) => {
      const channel = 'backup:activity'
      const listener = (_e: Electron.IpcRendererEvent, activity: BackupActivity | null): void => callback(activity)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    },
    onChanged: (callback) => {
      const channel = 'backup:changed'
      const listener = (): void => callback()
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    }
  },

  // ── Crash reporting ───────────────────────────────────────────────────────
  sendCrashReport: (report) => ipcRenderer.invoke('crash:send', report),

  // ── Problem reports (debug support) ───────────────────────────────────────
  problem: {
    make: (input) => ipcRenderer.invoke('problem:make', input),
    send: (id, via) => ipcRenderer.invoke('problem:send', id, via),
    copy: (id) => ipcRenderer.invoke('problem:copy', id),
    showFile: (id) => ipcRenderer.invoke('problem:show-file', id),
    onOccurred: (callback) => {
      const channel = 'problem:occurred'
      const listener = (_e: Electron.IpcRendererEvent, notice: ProblemNotice): void => callback(notice)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    }
  },

  // ── Companies House streaming ─────────────────────────────────────────────
  getStreamStatus: () => ipcRenderer.invoke('stream:get-status'),
  setStreamEndpoints: (endpoints) => ipcRenderer.invoke('stream:set-endpoints', endpoints),
  onCHStreamStatus: (callback) => {
    const channel = 'stream:status-update'
    const listener = (_e: Electron.IpcRendererEvent, data: CHStreamStatus[]): void =>
      callback(data)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.off(channel, listener)
  },

  // ── Notifications ─────────────────────────────────────────────────────────
  notifications: {
    list: (query) => ipcRenderer.invoke('notifications:list', query),
    count: () => ipcRenderer.invoke('notifications:count'),
    refresh: () => ipcRenderer.invoke('notifications:refresh'),
    done: (ids) => ipcRenderer.invoke('notifications:done', ids),
    reopen: (id) => ipcRenderer.invoke('notifications:reopen', id),
    onChanged: (callback) => {
      const channel = 'notifications:changed'
      const listener = (_e: Electron.IpcRendererEvent, data: NotificationsChanged): void => callback(data)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    },
    onOpen: (callback) => {
      const channel = 'notifications:open'
      const listener = (): void => callback()
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    }
  },

  // ── Activity (Pulse) ──────────────────────────────────────────────────────
  pulse: {
    today: (query) => ipcRenderer.invoke('pulse:today', query),
    health: () => ipcRenderer.invoke('pulse:health'),
    changes: (query) => ipcRenderer.invoke('pulse:changes', query),
    syncCompaniesHouse: () => ipcRenderer.invoke('pulse:sync-companies-house'),
    onCompaniesHouseChange: (callback) => {
      const channel = 'pulse:ch-change'
      const listener = (_e: Electron.IpcRendererEvent, data: ChChange): void => callback(data)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    },
    onCompaniesHouseProgress: (callback) => {
      const channel = 'pulse:ch-progress'
      const listener = (_e: Electron.IpcRendererEvent, data: { done: number; total: number } | null): void => callback(data)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    }
  },

  // ── Risk (Sentinel) ───────────────────────────────────────────────────────
  sentinel: {
    report: () => ipcRenderer.invoke('sentinel:report')
  },

  // ── Forecast (Oracle) ─────────────────────────────────────────────────────
  forecast: {
    get: (query) => ipcRenderer.invoke('forecast:get', query)
  },

  // ── The security centre (Fortress) ────────────────────────────────────────
  security: {
    overview: () => ipcRenderer.invoke('security:overview'),
    signIns: (query) => ipcRenderer.invoke('security:sign-ins', query),
    audit: (query) => ipcRenderer.invoke('security:audit', query),
    checkAudit: () => ipcRenderer.invoke('security:check-audit'),
    exportAudit: (query) => ipcRenderer.invoke('security:export-audit', query)
  },

  // ── Data import ───────────────────────────────────────────────────────────
  // The chosen file's path stays in the main process; the renderer only ever
  // holds an opaque, expiring token.
  import: {
    listAdapters: () => ipcRenderer.invoke('import:list-adapters'),
    chooseFile: () => ipcRenderer.invoke('import:choose-file'),
    preview: (token, options) => ipcRenderer.invoke('import:preview', token, options),
    commit: (token, fingerprint) => ipcRenderer.invoke('import:commit', token, fingerprint),
    listBatches: () => ipcRenderer.invoke('import:list-batches'),
    rollback: (batchId) => ipcRenderer.invoke('import:rollback', batchId)
  },

  // ── Practice registers (migration 0007) ──────────────────────────────────
  registers: {
    getContacts: (clientRef) => ipcRenderer.invoke('registers:contacts', clientRef),
    saveContact: (input) => ipcRenderer.invoke('registers:save-contact', input),
    deleteContact: (id) => ipcRenderer.invoke('registers:delete-contact', id),
    getPeriods: (clientRef, includeArchived) => ipcRenderer.invoke('registers:periods', clientRef, includeArchived),
    savePeriod: (input) => ipcRenderer.invoke('registers:save-period', input),
    getPayrollSchemes: (clientRef) => ipcRenderer.invoke('registers:payroll', clientRef),
    getPensionSchemes: (clientRef) => ipcRenderer.invoke('registers:pensions', clientRef),
    getSaRegistration: (clientRef) => ipcRenderer.invoke('registers:sa', clientRef),
    getIncomeSources: (clientRef) => ipcRenderer.invoke('registers:income', clientRef),
    getRelationships: (clientRef) => ipcRenderer.invoke('registers:relationships', clientRef),
    getAliases: (clientRef) => ipcRenderer.invoke('registers:aliases', clientRef),
    savePayrollScheme: (input) => ipcRenderer.invoke('registers:save-payroll', input),
    deletePayrollScheme: (id) => ipcRenderer.invoke('registers:delete-payroll', id),
    savePayrollYear: (input) => ipcRenderer.invoke('registers:save-payroll-year', input),
    deletePayrollYear: (id) => ipcRenderer.invoke('registers:delete-payroll-year', id),
    savePensionScheme: (input) => ipcRenderer.invoke('registers:save-pension', input),
    deletePensionScheme: (id) => ipcRenderer.invoke('registers:delete-pension', id),
    saveSaRegistration: (input) => ipcRenderer.invoke('registers:save-sa', input),
    deleteSaRegistration: (id) => ipcRenderer.invoke('registers:delete-sa', id),
    saveIncomeSource: (input) => ipcRenderer.invoke('registers:save-income', input),
    deleteIncomeSource: (id) => ipcRenderer.invoke('registers:delete-income', id),
    saveRelationship: (input) => ipcRenderer.invoke('registers:save-relationship', input),
    deleteRelationship: (id, clientRef) => ipcRenderer.invoke('registers:delete-relationship', id, clientRef),
    saveAlias: (input) => ipcRenderer.invoke('registers:save-alias', input),
    deleteAlias: (id) => ipcRenderer.invoke('registers:delete-alias', id),
    listIssues: (query) => ipcRenderer.invoke('registers:issues', query),
    updateIssueStatus: (id, status) => ipcRenderer.invoke('registers:update-issue-status', id, status),
    getLookups: (listKey) => ipcRenderer.invoke('registers:lookups', listKey)
  },

  // ── Licensing ─────────────────────────────────────────────────────────────
  licence: {
    getStatus: () => ipcRenderer.invoke('licence:status'),
    activate: (key) => ipcRenderer.invoke('licence:activate', key),
    getMachineCode: () => ipcRenderer.invoke('licence:machine-code'),
    onChanged: (callback) => {
      const channel = 'licence:changed'
      const listener = (_e: Electron.IpcRendererEvent, status: LicenceStatus): void => callback(status)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    },
    onReminder: (callback) => {
      const channel = 'licence:reminder'
      const listener = (_e: Electron.IpcRendererEvent, status: LicenceStatus): void => callback(status)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.off(channel, listener)
    }
  }
}

// Compile-time guard: the `satisfies` keeps preload + shared types in sync.
const apiContract = api satisfies IElectronAPI

// ── Expose ──────────────────────────────────────────────────────────────────

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', apiContract)
  } catch (err) {
    console.error('[Preload] contextBridge failure:', err)
  }
} else {
  // Dev-only fallback (context isolation OFF).
  ;(globalThis as unknown as { electron: typeof electronAPI; api: IElectronAPI }).electron =
    electronAPI
  ;(globalThis as unknown as { electron: typeof electronAPI; api: IElectronAPI }).api = apiContract
}

// ── Unused imports guard: keeps tree-shaking + import re-order sane ────────
// These types are exposed through IElectronAPI; referencing them here stops
// a future refactor from accidentally deleting them.
type _Used =
  | User
  | AmlRecord
  | AppDocument
  | AiMessage
  | AiSession
  | ApiSettings
  | BackupRecord
  | CHCompany
  | CHCompanyDetail
  | CHStreamEndpoint
  | ClientAR
  | ClientService
  | CommunicationLog
  | DashboardStats
  | ARSummary
  | EmailTemplate
  | FirmData
  | HmrcSubmission
  | Interaction
  | OnboardingObservation
  | PartnershipMember
  | Payment
  | PaymentReceipt
  | Task
  | TimelineEvent
  | TrustMember
  | WipItem
export type { _Used }

export type { IElectronAPI }
