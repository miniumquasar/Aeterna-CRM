/**
 * EmailTemplatesEditor — Dedicated screen to manage all email templates.
 * - View/edit global default templates with live preview
 * - Per-client overrides: assign a custom template to any individual client
 * - AI-generate template content using Ollama
 * - Copy to clipboard / open in mail client
 */

import React, { useEffect, useState, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Mail, Plus, Save, Trash2, RefreshCw, Sparkles, Copy, ExternalLink,
  Search, User, CheckCircle2, Loader2, ChevronRight, X, Eye, Edit3
} from 'lucide-react'
import { cn } from '../../lib/utils'
import type { EmailTemplate, Client } from '@shared/types'
import { sentence, useEmailSender } from '../../components/email/useEmailSender'
import { fill, placeholderValues } from '../../lib/placeholders'
import { useAuthStore } from '../../stores/crm/auth'
import { formatPenceNoSymbol } from '@shared/money'
import { confirmAction } from '@renderer/components/ui/Confirm'
import { Loading, LoadProblem } from '@renderer/components/ui/LoadState'
import { Modal } from '@renderer/components/ui/Modal'
import { rankClients } from '@renderer/navigation/search'
import { CLIENT_CATEGORY_LABELS } from '@shared/types'

// ─── Template key labels ──────────────────────────────────────────────────────
const TEMPLATE_LABELS: Record<string, { label: string; icon: string; color: string }> = {
  document_request:    { label: 'Document Request',         icon: '📋', color: '#60a5fa' },
  sa_reminder:         { label: 'SA Reminder',              icon: '📊', color: '#fbbf24' },
  ct_reminder:         { label: 'CT Reminder',              icon: '🏢', color: '#f87171' },
  vat_reminder:        { label: 'VAT Reminder',             icon: '💼', color: '#4ade80' },
  fee_proposal:        { label: 'Fee Proposal',             icon: '💰', color: '#34d399' },
  payroll_confirmation:{ label: 'Payroll Confirmation',     icon: '💵', color: '#2dd4bf' },
  welcome_letter:      { label: 'Welcome Letter',           icon: '👋', color: '#a78bfa' },
  overdue_alert:       { label: 'Overdue Filing Alert',     icon: '🚨', color: '#fb923c' },
}

// ─── Glass card wrapper ───────────────────────────────────────────────────────
function GlassCard({ children, className, style }: { children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <div
      className={cn('rounded-2xl', className)}
      style={{
        background: 'rgba(4,8,22,0.5)',
        backdropFilter: 'blur(24px)',
        border: '1px solid rgba(99,130,255,0.12)',
        ...style,
      }}
    >
      {children}
    </div>
  )
}

// ─── Client picker modal ──────────────────────────────────────────────────────
function ClientPickerModal({
  onSelect, onClose
}: {
  onSelect: (client: Client) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [clients, setClients] = useState<Client[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    window.api.getClients().then(c => setClients(c)).catch(() => setFailed(true))
  }, [])

  // The same matching as Go to: name, client code, trading name, other names, company number.
  const filtered = !clients ? [] : query.trim().length < 2 ? clients.slice(0, 20) : rankClients(clients, query, 20)

  return (
    <Modal open onClose={onClose} labelledBy="template-client-title" width="max-w-md" padded={false} className="overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'rgba(99,130,255,0.12)' }}>
          <h2 id="template-client-title" className="text-sm font-bold" style={{ color: 'rgba(199,210,254,0.9)' }}>Choose the client for their own version</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-200" aria-label="Close"><X aria-hidden size={15} /></button>
        </div>
        <div className="p-3">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl mb-3" style={{ background: 'rgba(15,20,40,0.6)', border: '1px solid rgba(99,130,255,0.12)' }}>
            <Search aria-hidden size={13} style={{ color: 'rgba(148,163,184,0.8)' }} />
            <input
              aria-label="Find a client"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="A client’s name, code or other name"
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400"
              style={{ color: 'rgba(226,232,244,0.9)' }}
              data-testid="template-client-find"
            />
          </div>
          <div className="space-y-1 max-h-72 overflow-y-auto custom-scrollbar">
            {failed && <p role="alert" className="px-3 py-2 text-xs text-rose-200">The client list couldn’t be read. Close this and try again.</p>}
            {!failed && clients === null && <p role="status" className="px-3 py-2 text-xs text-slate-300">Reading the clients…</p>}
            {clients !== null && filtered.length === 0 && (
              <p className="px-3 py-2 text-xs text-slate-300">{clients.length === 0 ? 'There are no clients yet.' : 'No client matches that.'}</p>
            )}
            {filtered.map(c => (
              <button
                type="button"
                key={c.id}
                onClick={() => onSelect(c)}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-white/5 focus-visible:bg-white/5 transition-colors"
              >
                <div aria-hidden className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: 'rgba(99,102,241,0.12)', border: '1px solid rgba(99,102,241,0.2)' }}>
                  <User aria-hidden size={11} style={{ color: '#818cf8' }} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate" style={{ color: 'rgba(199,210,254,0.9)' }}>{c.client_name}</p>
                  <p className="text-[10px] truncate" style={{ color: 'rgba(148,163,184,0.8)' }}>{c.ref ?? 'No client code'} · {CLIENT_CATEGORY_LABELS[c.client_category] ?? c.client_category}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
    </Modal>
  )
}

// ─── Main Component ───────────────────────────────────────────────────────────
export function EmailTemplatesEditor(): React.JSX.Element {
  const [templates, setTemplates] = useState<EmailTemplate[]>([])
  const [selectedKey, setSelectedKey] = useState<string>('document_request')
  const [selectedClientRef, setSelectedClientRef] = useState<string | null>(null)
  const [editSubject, setEditSubject] = useState('')
  const [editBody, setEditBody] = useState('')
  const [editLabel, setEditLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [aiGenerating, setAiGenerating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [mode, setMode] = useState<'edit' | 'preview'>('preview')
  const [showClientPicker, setShowClientPicker] = useState(false)
  const [clientOverrides, setClientOverrides] = useState<EmailTemplate[]>([])
  const [aiInstruction, setAiInstruction] = useState('')
  const [showAiPanel, setShowAiPanel] = useState(false)
  const [selectedClient, setSelectedClient] = useState<Client | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 3000)
  }

  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const loadTemplates = useCallback(async () => {
    setLoadState('loading')
    try {
      const all = await window.api.listEmailTemplates()
      setTemplates(all)
      // Separate per-client overrides from globals
      setClientOverrides(all.filter((t: EmailTemplate) => t.client_ref !== null))
      setLoadState('ready')
    } catch {
      setLoadState('failed')
    }
  }, [])

  useEffect(() => { loadTemplates() }, [loadTemplates])

  // When selection changes, populate editor
  useEffect(() => {
    const tpl = templates.find(t =>
      t.template_key === selectedKey &&
      (selectedClientRef ? t.client_ref === selectedClientRef : t.client_ref === null)
    ) ?? templates.find(t => t.template_key === selectedKey && t.client_ref === null)

    if (tpl) {
      setEditSubject(tpl.subject)
      setEditBody(tpl.body)
      setEditLabel(tpl.label)
    }
  }, [selectedKey, selectedClientRef, templates])

  const globalTemplates = templates.filter(t => t.client_ref === null)
  const perClientForKey = clientOverrides.filter(t => t.template_key === selectedKey)

  const currentTemplate = templates.find(t =>
    t.template_key === selectedKey &&
    (selectedClientRef ? t.client_ref === selectedClientRef : t.client_ref === null)
  )

  const handleSave = async () => {
    setSaving(true)
    const result = await window.api.upsertEmailTemplate({
      template_key: selectedKey,
      client_ref: selectedClientRef ?? undefined,
      label: editLabel,
      subject: editSubject,
      body: editBody,
      is_ai_generated: 0,
    })
    setSaving(false)
    if (result.success) {
      showToast('Template saved')
      loadTemplates()
    }
  }

  const handleReset = async () => {
    if (!(await confirmAction({ title: 'Put this template back as it came?', body: 'The practice’s changes to its wording are lost.', confirm: 'Put it back', tone: 'danger' }))) return
    await window.api.resetEmailTemplateDefault(selectedKey)
    loadTemplates()
    showToast('Reset to default')
  }

  const handleDelete = async () => {
    if (!currentTemplate?.id || currentTemplate.client_ref === null) return
    if (!(await confirmAction({ title: 'Delete this client’s own version?', body: 'The client gets the practice’s template again.', confirm: 'Delete their version', tone: 'danger' }))) return
    await window.api.deleteEmailTemplate(currentTemplate.id)
    setSelectedClientRef(null)
    loadTemplates()
    showToast('Override deleted')
  }

  const handleAiGenerate = async () => {
    if (!selectedClient && !selectedClientRef) {
      showToast('Select a client first to AI-generate')
      return
    }
    setAiGenerating(true)
    const clientData: Record<string, string | number | null> = {}
    if (selectedClient) {
      const keys: Array<keyof Client> = [
        'ref', 'client_name', 'contact_name', 'email', 'utr', 'ct_ref',
        'vat_no', 'paye_ref', 'accounts_due', 'ct_next_due',
        'conf_stmt_due', 'vat_due', 'next_sa_due', 'client_category', 'services'
      ]
      for (const k of keys) {
        clientData[k as string] = (selectedClient[k] as string | number | null) ?? null
      }
      // Templates write "£{annual_fee}", so the fee goes in as "1,250.00".
      clientData.annual_fee = selectedClient.annual_fee_pence != null ? formatPenceNoSymbol(selectedClient.annual_fee_pence) : null
    }
    const result = await window.api.aiGenerateEmail({
      templateKey: selectedKey,
      clientData,
      instruction: aiInstruction || undefined,
    })
    setAiGenerating(false)
    if (result.success && result.subject && result.body) {
      setEditSubject(result.subject)
      setEditBody(result.body)
      setMode('preview')
      showToast('AI generated email — review and save')
    } else {
      showToast(result.error ?? 'AI generation failed')
    }
  }

  const handleCopy = () => {
    navigator.clipboard.writeText(`Subject: ${editSubject}\n\n${editBody}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // Sent the practice's way (the mail app by default), with the client's details filled in.
  const me = useAuthStore((s) => s.user)
  const email = useEmailSender((r) => {
    if (r) showToast(sentence(r))
  })
  const handleOpenMail = async () => {
    const values = await placeholderValues(selectedClient, me?.name)
    void email.compose({
      clientRef: selectedClient?.ref ?? null,
      to: selectedClient?.email ?? '',
      subject: fill(editSubject, values),
      body: fill(editBody, values),
      templateKey: selectedKey
    })
  }

  const handleClientOverrideSelect = async (client: Client) => {
    setSelectedClient(client)
    setSelectedClientRef(client.ref ?? null)
    setShowClientPicker(false)
  }

  if (loadState === 'loading' && templates.length === 0) return <Loading>Reading the email templates…</Loading>
  if (loadState === 'failed') return <LoadProblem what="the email templates" onRetry={() => void loadTemplates()} />

  return (
    <div className="h-full flex overflow-hidden" style={{ background: 'transparent' }}>
      {/* ── Toast ────────────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            role="status"
            className="fixed top-14 right-6 z-[400] flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium"
            style={{ background: 'rgba(52,211,153,0.15)', border: '1px solid rgba(52,211,153,0.3)', color: '#34d399' }}
          >
            <CheckCircle2 aria-hidden size={14} />
            {toast}
          </motion.div>
        )}
      </AnimatePresence>

      {email.dialog}

      {/* ── Client picker modal ────────────────────────────────────────────── */}
      <AnimatePresence>
        {showClientPicker && (
          <ClientPickerModal
            onSelect={handleClientOverrideSelect}
            onClose={() => setShowClientPicker(false)}
          />
        )}
      </AnimatePresence>

      {/* ── Left panel: template list ─────────────────────────────────────── */}
      <div
        className="w-64 flex flex-col border-r overflow-hidden flex-shrink-0"
        style={{ background: 'rgba(4,8,22,0.5)', borderColor: 'rgba(99,130,255,0.1)' }}
      >
        <div className="px-4 py-4 border-b" style={{ borderColor: 'rgba(99,130,255,0.1)' }}>
          <div className="flex items-center gap-2 mb-1">
            <Mail aria-hidden size={14} style={{ color: '#fb923c' }} />
            <p className="text-xs font-bold" style={{ color: 'rgba(199,210,254,0.9)' }}>Email Templates</p>
          </div>
          <p className="text-[10px]" style={{ color: 'rgba(148,163,184,0.8)' }}>Global defaults & per-client overrides</p>
        </div>

        <p className="px-4 pt-3 pb-1 text-[9px] font-bold uppercase tracking-widest" style={{ color: 'rgba(129,140,248,0.9)' }}>
          Global Templates
        </p>

        <div className="flex-1 overflow-y-auto custom-scrollbar px-2 pb-4">
          {Object.keys(TEMPLATE_LABELS).map(key => {
            const meta = TEMPLATE_LABELS[key]
            const isSelected = selectedKey === key && selectedClientRef === null
            const overrideCount = clientOverrides.filter(t => t.template_key === key).length
            return (
              <button
                key={key}
                onClick={() => { setSelectedKey(key); setSelectedClientRef(null); setMode('preview') }}
                className={cn(
                  'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all mb-0.5',
                  isSelected ? 'nav-active' : 'nav-item'
                )}
              >
                <span className="text-base flex-shrink-0">{meta.icon}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] font-medium truncate" style={{ color: isSelected ? 'white' : 'rgba(199,210,254,0.75)' }}>
                    {meta.label}
                  </p>
                  {overrideCount > 0 && (
                    <p className="text-[9px]" style={{ color: 'rgba(167,139,250,0.9)' }}>{overrideCount} override{overrideCount > 1 ? 's' : ''}</p>
                  )}
                </div>
                {isSelected && <ChevronRight aria-hidden size={12} style={{ color: meta.color, flexShrink: 0 }} />}
              </button>
            )
          })}

          {/* Per-client overrides section */}
          {perClientForKey.length > 0 && (
            <>
              <div className="mt-3 mb-1 px-2">
                <p className="text-[9px] font-bold uppercase tracking-widest" style={{ color: 'rgba(129,140,248,0.9)' }}>
                  Client Overrides — {TEMPLATE_LABELS[selectedKey]?.label}
                </p>
              </div>
              {perClientForKey.map(t => (
                <button
                  key={t.id}
                  onClick={() => { setSelectedClientRef(t.client_ref); setMode('preview') }}
                  className={cn(
                    'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all mb-0.5',
                    selectedClientRef === t.client_ref ? 'nav-active' : 'nav-item'
                  )}
                >
                  <User aria-hidden size={12} className="flex-shrink-0" style={{ color: '#818cf8' }} />
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] font-medium truncate" style={{ color: 'rgba(199,210,254,0.75)' }}>{t.client_ref}</p>
                    {t.is_ai_generated ? (
                      <p className="text-[9px]" style={{ color: 'rgba(167,139,250,0.9)' }}>AI generated</p>
                    ) : null}
                  </div>
                </button>
              ))}
            </>
          )}

          {/* Add per-client override */}
          <button
            onClick={() => setShowClientPicker(true)}
            className="w-full flex items-center gap-2 px-3 py-2 mt-2 rounded-xl text-left transition-colors hover:bg-white/5"
            style={{ color: 'rgba(148,163,184,0.8)', border: '1px dashed rgba(99,130,255,0.15)' }}
          >
            <Plus aria-hidden size={12} />
            <span className="text-[11px]">Add client override</span>
          </button>
        </div>
      </div>

      {/* ── Right panel: editor / preview ─────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Toolbar */}
        <div
          className="flex items-center gap-3 px-5 py-3 border-b flex-shrink-0"
          style={{ background: 'rgba(4,8,22,0.5)', borderColor: 'rgba(99,130,255,0.1)' }}
        >
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-base">{TEMPLATE_LABELS[selectedKey]?.icon}</span>
              <p className="text-sm font-bold truncate" style={{ color: 'rgba(199,210,254,0.9)' }}>
                {TEMPLATE_LABELS[selectedKey]?.label}
              </p>
              {selectedClientRef && (
                <span
                  className="text-[10px] px-2 py-0.5 rounded-full font-semibold flex-shrink-0"
                  style={{ background: 'rgba(99,102,241,0.15)', color: 'rgba(167,139,250,0.9)', border: '1px solid rgba(99,102,241,0.2)' }}
                >
                  {selectedClientRef}
                </span>
              )}
            </div>
          </div>

          {/* Mode toggle */}
          <div className="flex rounded-xl overflow-hidden" style={{ border: '1px solid rgba(99,130,255,0.15)' }}>
            {(['preview', 'edit'] as const).map(m => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className="px-3 py-1.5 text-[11px] font-semibold capitalize transition-colors flex items-center gap-1.5"
                style={{
                  background: mode === m ? 'rgba(99,102,241,0.2)' : 'transparent',
                  color: mode === m ? 'rgba(199,210,254,0.9)' : 'rgba(148,163,184,0.8)',
                }}
              >
                {m === 'preview' ? <Eye aria-hidden size={11} /> : <Edit3 aria-hidden size={11} />}
                {m}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {/* AI Generate */}
            <button
              onClick={() => setShowAiPanel(v => !v)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-colors"
              style={{
                background: showAiPanel ? 'rgba(167,139,250,0.2)' : 'rgba(15,20,40,0.5)',
                border: `1px solid ${showAiPanel ? 'rgba(167,139,250,0.35)' : 'rgba(99,130,255,0.15)'}`,
                color: showAiPanel ? 'rgba(199,210,254,0.9)' : 'rgba(148,163,184,0.8)',
              }}
            >
              <Sparkles aria-hidden size={11} />
              AI Generate
            </button>

            {/* Reset default (global only) */}
            {!selectedClientRef && (
              <button
                onClick={handleReset}
                className="p-1.5 rounded-lg hover:bg-white/5 transition-colors"
                style={{ color: 'rgba(148,163,184,0.8)' }}
                title="Reset to factory default"
              >
                <RefreshCw aria-hidden size={13} />
              </button>
            )}

            {/* Delete override (per-client only) */}
            {selectedClientRef && (
              <button
                onClick={handleDelete}
                className="p-1.5 rounded-lg hover:bg-red-500/15 transition-colors"
                style={{ color: 'rgba(248,113,113,0.9)' }}
                title="Delete client override"
              >
                <Trash2 aria-hidden size={13} />
              </button>
            )}

            {/* Copy */}
            <button
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] transition-colors"
              style={{
                background: copied ? 'rgba(52,211,153,0.12)' : 'rgba(15,20,40,0.5)',
                border: `1px solid ${copied ? 'rgba(52,211,153,0.25)' : 'rgba(99,130,255,0.15)'}`,
                color: copied ? '#34d399' : 'rgba(148,163,184,0.8)',
              }}
            >
              {copied ? <CheckCircle2 aria-hidden size={11} /> : <Copy aria-hidden size={11} />}
              {copied ? 'Copied' : 'Copy'}
            </button>

            {/* Open in mail */}
            <button
              onClick={() => void handleOpenMail()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] transition-colors"
              style={{ background: 'rgba(15,20,40,0.5)', border: '1px solid rgba(99,130,255,0.15)', color: 'rgba(148,163,184,0.8)' }}
            >
              <ExternalLink aria-hidden size={11} />
              {email.actionLabel}
            </button>

            {/* Save */}
            {mode === 'edit' && (
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-all"
                style={{
                  background: 'linear-gradient(135deg, rgba(99,102,241,0.4), rgba(139,92,246,0.35))',
                  border: '1px solid rgba(99,102,241,0.35)',
                  color: 'rgba(199,210,254,0.9)',
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving ? <Loader2 aria-hidden size={11} className="animate-spin" /> : <Save aria-hidden size={11} />}
                {saving ? 'Saving…' : 'Save'}
              </button>
            )}
          </div>
        </div>

        {/* AI panel */}
        <AnimatePresence>
          {showAiPanel && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden flex-shrink-0"
            >
              <div
                className="px-5 py-4 border-b"
                style={{ background: 'rgba(167,139,250,0.06)', borderColor: 'rgba(167,139,250,0.15)' }}
              >
                <div className="flex items-start gap-3">
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5"
                    style={{ background: 'rgba(167,139,250,0.15)', border: '1px solid rgba(167,139,250,0.25)' }}
                  >
                    <Sparkles aria-hidden size={13} style={{ color: '#a78bfa' }} />
                  </div>
                  <div className="flex-1">
                    <p className="text-xs font-bold mb-1" style={{ color: 'rgba(167,139,250,0.9)' }}>AI Email Generator</p>
                    <p className="text-[10px] mb-3" style={{ color: 'rgba(148,163,184,0.8)' }}>
                      Select a client for context, then optionally add instructions. The AI will personalise the template with real client data.
                    </p>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => setShowClientPicker(true)}
                        className="flex items-center gap-2 px-3 py-2 rounded-xl text-[11px] transition-colors"
                        style={{
                          background: selectedClient ? 'rgba(99,102,241,0.15)' : 'rgba(15,20,40,0.5)',
                          border: `1px solid ${selectedClient ? 'rgba(99,102,241,0.3)' : 'rgba(99,130,255,0.15)'}`,
                          color: selectedClient ? 'rgba(199,210,254,0.9)' : 'rgba(148,163,184,0.8)',
                        }}
                      >
                        <User aria-hidden size={11} />
                        {selectedClient ? selectedClient.client_name : 'Select client'}
                      </button>
                      <input
                        aria-label="Anything else the assistant should know (optional)"
                        value={aiInstruction}
                        onChange={e => setAiInstruction(e.target.value)}
                        placeholder="Additional instructions (optional)…"
                        className="flex-1 text-[11px] bg-transparent outline-none px-3 py-2 rounded-xl"
                        style={{
                          background: 'rgba(15,20,40,0.5)',
                          border: '1px solid rgba(99,130,255,0.12)',
                          color: 'rgba(226,232,244,0.8)',
                        }}
                      />
                      <button
                        onClick={handleAiGenerate}
                        disabled={aiGenerating || (!selectedClient && !selectedClientRef)}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-[11px] font-bold transition-all"
                        style={{
                          background: 'linear-gradient(135deg, rgba(167,139,250,0.3), rgba(99,102,241,0.25))',
                          border: '1px solid rgba(167,139,250,0.3)',
                          color: 'rgba(199,210,254,0.9)',
                          opacity: aiGenerating || (!selectedClient && !selectedClientRef) ? 0.5 : 1,
                        }}
                      >
                        {aiGenerating ? <Loader2 aria-hidden size={11} className="animate-spin" /> : <Sparkles aria-hidden size={11} />}
                        {aiGenerating ? 'Generating…' : 'Generate'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Content: subject + body */}
        <div className="flex-1 overflow-y-auto p-6 custom-scrollbar">
          {mode === 'edit' ? (
            <div className="space-y-4 max-w-3xl">
              {/* Label */}
              <div>
                <label htmlFor="template-template-label" className="text-[10px] font-bold uppercase tracking-widest mb-1.5 block" style={{ color: 'rgba(129,140,248,0.9)' }}>
                  Template Label
                </label>
                <input id="template-template-label"
                  value={editLabel}
                  onChange={e => setEditLabel(e.target.value)}
                  className="w-full rounded-xl px-4 py-3 text-sm bg-transparent outline-none"
                  style={{
                    background: 'rgba(6,10,26,0.7)',
                    border: '1px solid rgba(99,130,255,0.15)',
                    color: 'rgba(226,232,244,0.9)',
                  }}
                />
              </div>
              {/* Subject */}
              <div>
                <label htmlFor="template-subject-line" className="text-[10px] font-bold uppercase tracking-widest mb-1.5 block" style={{ color: 'rgba(129,140,248,0.9)' }}>
                  Subject Line
                </label>
                <input id="template-subject-line"
                  value={editSubject}
                  onChange={e => setEditSubject(e.target.value)}
                  className="w-full rounded-xl px-4 py-3 text-sm bg-transparent outline-none"
                  style={{
                    background: 'rgba(6,10,26,0.7)',
                    border: '1px solid rgba(99,130,255,0.15)',
                    color: 'rgba(226,232,244,0.9)',
                  }}
                />
              </div>
              {/* Body */}
              <div>
                <label htmlFor="template-body" className="text-[10px] font-bold uppercase tracking-widest mb-1.5 block" style={{ color: 'rgba(129,140,248,0.9)' }}>
                  Email Body
                  <span className="ml-2 normal-case font-normal" style={{ color: 'rgba(148,163,184,0.8)' }}>
                    Use {'{client_name}'}, {'{contact_name}'}, {'{deadline_date}'} etc. as placeholders
                  </span>
                </label>
                <textarea id="template-body"
                  value={editBody}
                  onChange={e => setEditBody(e.target.value)}
                  rows={22}
                  className="w-full rounded-xl px-4 py-3 text-sm bg-transparent outline-none font-mono leading-relaxed custom-scrollbar"
                  style={{
                    background: 'rgba(6,10,26,0.7)',
                    border: '1px solid rgba(99,130,255,0.15)',
                    color: 'rgba(226,232,244,0.85)',
                    resize: 'vertical',
                  }}
                />
              </div>
            </div>
          ) : (
            /* Preview mode */
            <div className="max-w-3xl">
              <GlassCard className="p-6">
                <div className="mb-6 pb-5" style={{ borderBottom: '1px solid rgba(99,130,255,0.1)' }}>
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: 'rgba(129,140,248,0.9)' }}>Subject</p>
                  <p className="text-base font-semibold" style={{ color: 'rgba(199,210,254,0.95)' }}>{editSubject}</p>
                </div>
                <p className="text-[10px] font-bold uppercase tracking-widest mb-3" style={{ color: 'rgba(129,140,248,0.9)' }}>Body</p>
                <div
                  className="text-sm leading-relaxed whitespace-pre-wrap"
                  style={{ color: 'rgba(148,163,184,0.8)', fontFamily: 'ui-monospace, monospace', fontSize: '12.5px' }}
                >
                  {editBody}
                </div>
              </GlassCard>

              {/* Placeholder reference */}
              <GlassCard className="mt-4 p-4">
                <p className="text-[10px] font-bold uppercase tracking-widest mb-3" style={{ color: 'rgba(129,140,248,0.9)' }}>
                  Available Placeholders
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    'client_name', 'contact_name', 'ref', 'email', 'utr', 'ct_ref',
                    'vat_no', 'paye_ref', 'annual_fee', 'accounts_due', 'ct_next_due',
                    'deadline_date', 'tax_period', 'tax_year', 'services_list',
                    'assigned_to', 'firm_name', 'firm_phone', 'reg_no', 'vat_scheme',
                    'payroll_period', 'no_employees', 'days_overdue', 'filing_type'
                  ].map(p => (
                    <button
                      key={p}
                      onClick={() => { setEditBody(b => b + `{${p}}`); setMode('edit') }}
                      className="text-[10px] px-2 py-1 rounded-lg font-mono transition-colors hover:bg-indigo-500/15"
                      style={{
                        background: 'rgba(99,102,241,0.08)',
                        color: 'rgba(129,140,248,0.9)',
                        border: '1px solid rgba(99,102,241,0.15)',
                      }}
                    >
                      {'{' + p + '}'}
                    </button>
                  ))}
                </div>
              </GlassCard>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
