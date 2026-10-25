import { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  File,
  FileText,
  FileImage,
  FileCode,
  Trash2,
  ExternalLink,
  Upload,
  Search,
  X,
  AlertCircle,
  Loader2,
  Plus
} from 'lucide-react'
import { GlassButton, GlassBadge, EASE_PREMIUM } from '@aether/index'
import { cn, formatFileSize } from '../../lib/utils'
import type { AppDocument } from '@shared/types'
import { useAuthStore } from '../../stores/crm/auth'
import { confirmAction } from '@renderer/components/ui/Confirm'

interface DocumentManagerProps {
  clientRef: string
}

const CATEGORIES = ['General', 'Tax Return', 'HMRC Letter', 'Engagement Letter', 'ID Document', 'Other']

export function DocumentManager({ clientRef }: DocumentManagerProps) {
  const [docs, setDocs] = useState<AppDocument[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('All')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Documents are records the practice must keep: only partners delete them.
  const isPartner = useAuthStore((s) => s.user?.role === 'partner')

  useEffect(() => {
    loadDocuments()
  }, [clientRef])

  const loadDocuments = async () => {
    setLoading(true)
    try {
      const results = await window.api.getDocuments(clientRef)
      setDocs(results)
    } finally {
      setLoading(false)
    }
  }

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    setError(null)

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i]
        // Electron no longer puts the path on File; the preload asks for it.
        const path = window.api.pathForFile(file)
        if (!path) {
          setError(`${file.name} isn’t a file on this PC, so it can’t be stored.`)
          continue
        }

        const res = await window.api.uploadDocument(clientRef, path, file.name, 'General')
        if (!res.success) {
          setError(res.error || `Failed to upload ${file.name}`)
        }
      }
      loadDocuments()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setUploading(false)
    }
  }

  const handleDelete = async (id: number) => {
    if (await confirmAction({ title: 'Delete this document?', body: 'The file is deleted from the documents folder too. This can’t be undone.', confirm: 'Delete document', tone: 'danger' })) {
      const res = await window.api.deleteDocument(id)
      if (res.success) {
        setDocs(prev => prev.filter(d => d.id !== id))
      } else {
        setError(res.error || 'The document couldn’t be deleted.')
      }
    }
  }

  const handleOpen = async (id: number) => {
    setError(null)
    setNotice(null)
    const res = await window.api.openDocument(id)
    if (!res.success) setError(res.error || 'The document couldn’t be opened.')
    else if (res.shownInFolder) setNotice('This kind of file isn’t opened from the app, so it is shown in its folder instead.')
  }

  const onDrag = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true)
    } else if (e.type === 'dragleave') {
      setDragActive(false)
    }
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(false)
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleUpload(e.dataTransfer.files)
    }
  }

  const getFileIcon = (mime: string) => {
    const m = mime.toLowerCase()
    if (m.includes('pdf')) return <FileText aria-hidden className="text-red-400" size={18} />
    if (m.includes('png') || m.includes('jpg') || m.includes('jpeg')) return <FileImage aria-hidden className="text-aether" size={18} />
    if (m.includes('doc') || m.includes('docx')) return <File aria-hidden className="text-divine" size={18} />
    if (m.includes('xls') || m.includes('csv')) return <FileCode aria-hidden className="text-emerald-400" size={18} />
    return <File aria-hidden className="text-white/40" size={18} />
  }

  const filteredDocs = docs.filter(d => {
    const matchSearch = d.filename.toLowerCase().includes(searchTerm.toLowerCase())
    const matchCat = selectedCategory === 'All' || d.category === selectedCategory
    return matchSearch && matchCat
  })

  return (
    <div className="flex flex-col h-full gap-4">
      {/* Search & Actions Terminal */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search aria-hidden size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
          <input
            type="text"
            placeholder="Search documents"
            aria-label="Search documents"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full h-10 pl-10 pr-4 rounded-xl bg-white/[0.03] border border-white/5 text-xs text-white/80 focus:outline-none focus:border-aether/40 focus:bg-white/[0.05] transition-all"
          />
        </div>
        <GlassButton
          variant="primary"
          onClick={() => fileInputRef.current?.click()}
          className="h-10 px-4"
        >
          <Plus aria-hidden size={14} className="mr-2" /> Add documents
        </GlassButton>
        <input
          type="file"
          ref={fileInputRef}
          aria-label="Choose documents to add"
          tabIndex={-1}
          className="hidden"
          multiple
          onChange={e => handleUpload(e.target.files)}
        />
      </div>

      {/* Category Dispatch */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
        {['All', ...CATEGORIES].map(cat => (
          <button
            key={cat}
            onClick={() => setSelectedCategory(cat)}
            className={cn(
              "px-3 py-1.5 rounded-xl text-[10px] font-bold tracking-wider transition-all border whitespace-nowrap",
              selectedCategory === cat
                ? "bg-white/[0.05] border-white/10 text-white"
                : "bg-transparent border-transparent text-white/55 hover:text-white/75"
            )}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Ingestion Zone / Ledger */}
      <div
        className={cn(
          "flex-1 rounded-2xl overflow-hidden transition-all relative flex flex-col border",
          dragActive
            ? "border-aether/40 bg-aether/5 scale-[0.99] shadow-[0_0_30px_rgba(0,245,232,0.1)]"
            : "border-white/5 bg-white/[0.02]"
        )}
        onDragEnter={onDrag}
        onDragLeave={onDrag}
        onDragOver={onDrag}
        onDrop={onDrop}
      >
        <AnimatePresence>
          {uploading && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-void/60 backdrop-blur-md z-20 flex flex-col items-center justify-center gap-3"
            >
              <Loader2 aria-hidden className="animate-spin text-aether" size={24} />
              <p role="status" className="text-xs font-semibold text-white/70">Adding the documents…</p>
            </motion.div>
          )}
        </AnimatePresence>

        {loading ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader2 aria-hidden className="animate-spin text-white/40" size={24} />
          </div>
        ) : filteredDocs.length > 0 ? (
          <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-2">
            <AnimatePresence mode="popLayout">
              {filteredDocs.map((doc, i) => (
                <motion.div
                  key={doc.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ delay: i * 0.03, ease: EASE_PREMIUM }}
                  className="group flex items-center gap-4 p-3 rounded-xl bg-white/[0.02] border border-white/5 hover:bg-white/[0.04] hover:border-white/10 transition-all cursor-pointer"
                  // A click on the card opens the document, as its Open button does from the keyboard.
                  onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) handleOpen(doc.id) }}
                >
                  <div className="w-10 h-10 rounded-xl bg-white/[0.03] flex items-center justify-center flex-shrink-0 border border-white/5 group-hover:border-white/10 transition-colors">
                    {getFileIcon(doc.mime_type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-white/90 truncate group-hover:text-aether transition-colors">
                      {doc.filename}
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      <GlassBadge tone={doc.category === 'Engagement Letter' ? 'divine' : 'aether'} className="h-4">
                        {doc.category}
                      </GlassBadge>
                      <span className="text-[10px] font-mono text-white/55">
                        {formatFileSize(doc.file_size)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-all transform translate-x-2 group-hover:translate-x-0 group-focus-within:translate-x-0">
                    <GlassButton
                      variant="ghost"
                      size="sm"
                      onClick={() => handleOpen(doc.id)}
                      className="w-8 h-8 p-0"
                      aria-label={`Open ${doc.filename}`}
                    >
                      <ExternalLink aria-hidden size={14} className="text-white/40" />
                    </GlassButton>
                    {isPartner && (
                      <GlassButton
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDelete(doc.id)}
                        className="w-8 h-8 p-0 hover:text-red-400"
                        aria-label={`Delete ${doc.filename}`}
                      >
                        <Trash2 aria-hidden size={14} className="text-white/40" />
                      </GlassButton>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-white/[0.02] border border-white/5 flex items-center justify-center">
              <Upload aria-hidden className="text-white/40" size={32} strokeWidth={1} />
            </div>
            <div>
              <p className="text-xs font-bold text-white/60 uppercase tracking-widest">No Intelligence Mapped</p>
              <p className="text-[10px] text-white/55 mt-2 max-w-[240px] leading-relaxed">
                Drag and drop files here to securely synchronise them with this entity's archive.
              </p>
            </div>
          </div>
        )}
      </div>

      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="flex items-center gap-3 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-[10px] font-bold"
          >
            <AlertCircle aria-hidden size={14} />
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} aria-label="Dismiss" className="p-1 hover:bg-white/5 rounded-md transition-colors">
              <X aria-hidden size={14} />
            </button>
          </motion.div>
        )}
        {notice && !error && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            role="status"
            className="flex items-center gap-3 p-3 rounded-xl bg-white/5 border border-white/10 text-white/70 text-[10px] font-bold"
          >
            <AlertCircle aria-hidden size={14} />
            <span className="flex-1">{notice}</span>
            <button onClick={() => setNotice(null)} aria-label="Dismiss" className="p-1 hover:bg-white/5 rounded-md transition-colors">
              <X aria-hidden size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
