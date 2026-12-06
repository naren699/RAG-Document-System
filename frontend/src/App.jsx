import { useState, useEffect, useCallback, useRef } from 'react'
import {
  Upload, FileText, Trash2, Loader2, CheckCircle2, AlertCircle, X,
  Send, Square, Sparkles, ArrowUp, ChevronDown, Filter, Play, XCircle,
  BarChart3, Sun, Moon, Monitor, Shield, Brain, Zap, Trash
} from 'lucide-react'
import AnswerCard from './components/AnswerCard'
import Toast from './components/Toast'

const API = 'http://localhost:8000'
const METRICS_STORAGE_KEY = 'fare-doc-metrics-v1'

/* ──────────────────── Theme hook ──────────────────── */
function useTheme() {
  const [theme, setTheme] = useState(() => localStorage.getItem('fare-theme') || 'system')
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('light', 'dark')
    if (theme === 'dark') root.classList.add('dark')
    else if (theme === 'light') root.classList.add('light')
    else if (window.matchMedia('(prefers-color-scheme: dark)').matches) root.classList.add('dark')
    localStorage.setItem('fare-theme', theme)
  }, [theme])
  const cycle = () => setTheme(prev => prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system')
  return { theme, cycle }
}

/* ──────────────────── Per-document metrics store (localStorage) ──────────────────── */
function useDocMetrics() {
  const [metrics, setMetrics] = useState(() => {
    try { return JSON.parse(localStorage.getItem(METRICS_STORAGE_KEY) || '{}') }
    catch { return {} }
  })
  useEffect(() => {
    try { localStorage.setItem(METRICS_STORAGE_KEY, JSON.stringify(metrics)) } catch {}
  }, [metrics])

  const record = useCallback((docId, entry) => {
    const key = docId || '__all__'
    setMetrics(prev => {
      const existing = prev[key] || { queries: [] }
      const queries = [...existing.queries, { ...entry, ts: Date.now() }].slice(-50)
      return { ...prev, [key]: { ...existing, queries } }
    })
  }, [])

  const clear = useCallback((docId) => {
    const key = docId || '__all__'
    setMetrics(prev => { const copy = { ...prev }; delete copy[key]; return copy })
  }, [])

  return { metrics, record, clear }
}

/* ──────────────────── Documents Panel ──────────────────── */
function DocumentsPanel({ documents, onChange, selectedDocId, onSelectDoc, onToast, docMetrics }) {
  const [isDragging, setIsDragging] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadingName, setUploadingName] = useState('')
  const [uploadError, setUploadError] = useState(null)
  const [deleteConfirm, setDeleteConfirm] = useState(null)

  const uploadFile = useCallback(async (file) => {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setUploadError('Only PDF files supported')
      setTimeout(() => setUploadError(null), 3500)
      return
    }
    setIsUploading(true); setUploadProgress(0); setUploadingName(file.name); setUploadError(null)
    const formData = new FormData(); formData.append('file', file)
    try {
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('POST', `${API}/api/ingest`)
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) setUploadProgress(Math.round((e.loaded / e.total) * 100)) }
        xhr.onload = () => {
          try {
            const json = JSON.parse(xhr.responseText)
            if (xhr.status >= 200 && xhr.status < 300) resolve(json)
            else reject(new Error(json.detail || 'Upload failed'))
          } catch { reject(new Error('Invalid response from server')) }
        }
        xhr.onerror = () => reject(new Error('Cannot reach backend on port 8000'))
        xhr.send(formData)
      }).then(data => {
        onToast(`Uploaded "${file.name}" — ${data.chunks_count} chunks from ${data.total_pages} pages`, 'success')
        onChange()
      })
    } catch (err) { setUploadError(err.message); onToast(err.message, 'error') }
    finally { setIsUploading(false); setUploadProgress(0); setUploadingName('') }
  }, [onChange, onToast])

  const handleDelete = async (docId) => {
    try {
      const res = await fetch(`${API}/api/documents/${encodeURIComponent(docId)}`, { method: 'DELETE' })
      if (res.ok) { onToast('Document deleted', 'success'); onChange(); if (selectedDocId === docId) onSelectDoc(null) }
      else onToast('Failed to delete', 'error')
    } catch { onToast('Failed to delete', 'error') }
    setDeleteConfirm(null)
  }

  return (
    <section className="card p-5 theme-tx">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-[15px] font-bold text-[var(--color-text)] flex items-center gap-2">
            <FileText size={16} className="text-[var(--color-accent)]" /> Documents
          </h2>
          <p className="text-[12px] text-[var(--color-text-muted)] mt-0.5">Upload PDFs — click to filter Ask</p>
        </div>
        {documents.length > 0 && (
          <span className="chip bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">{documents.length}</span>
        )}
      </div>

      <label
        htmlFor="file-upload-input"
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => { e.preventDefault(); setIsDragging(false); uploadFile(e.dataTransfer.files[0]) }}
        className={`block relative rounded-[var(--radius-card)] border-2 border-dashed transition-all cursor-pointer ${
          isDragging ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)]' :
          isUploading ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)]' :
          'border-[var(--color-border-strong)] hover:border-[var(--color-accent)] hover:bg-[var(--color-accent-subtle)]'
        }`}
      >
        <input id="file-upload-input" type="file" accept=".pdf" className="hidden"
          onChange={(e) => uploadFile(e.target.files[0])} disabled={isUploading} />
        <div className="px-6 py-6 flex flex-col items-center text-center">
          {isUploading ? (
            <>
              <Loader2 size={22} className="text-[var(--color-accent)] spin mb-2" />
              <div className="text-[13px] font-semibold text-[var(--color-text)] truncate max-w-full">{uploadingName}</div>
              <div className="text-[11px] text-[var(--color-text-muted)] mb-3">{uploadProgress}% — processing…</div>
              <div className="w-full h-1.5 bg-[var(--color-surface-3)] rounded-full overflow-hidden">
                <div className="h-full brand-gradient transition-all duration-300" style={{ width: `${uploadProgress}%` }} />
              </div>
            </>
          ) : (
            <>
              <div className={`w-11 h-11 rounded-full flex items-center justify-center mb-3 transition-colors ${
                isDragging ? 'brand-gradient' : 'bg-[var(--color-accent-subtle)]'
              }`}>
                <Upload size={19} className={isDragging ? 'text-white' : 'text-[var(--color-accent)]'} />
              </div>
              <div className="text-[13px] font-semibold text-[var(--color-text)]">
                {isDragging ? 'Drop your PDF here' : 'Drop PDF or click to browse'}
              </div>
              <div className="text-[11px] text-[var(--color-text-muted)] mt-0.5">Text, scanned, or image-heavy PDFs</div>
            </>
          )}
        </div>
      </label>

      {uploadError && (
        <div className="mt-3 flex items-center gap-2 px-3 py-2 rounded-[var(--radius-btn)] bg-[var(--color-danger-subtle)] text-[var(--color-danger)] border border-[var(--color-danger)]/20 text-[12px]">
          <AlertCircle size={13} /> {uploadError}
        </div>
      )}

      {documents.length > 0 && (
        <div className="mt-4 space-y-2">
          {documents.map(doc => {
            const isSelected = selectedDocId === doc.doc_id
            const docQueries = docMetrics[doc.doc_id]?.queries || []
            return (
              <div
                key={doc.doc_id}
                onClick={() => onSelectDoc(isSelected ? null : doc.doc_id)}
                className={`flex items-center gap-2.5 p-2.5 rounded-[var(--radius-btn)] border cursor-pointer transition-all ${
                  isSelected
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)]'
                    : 'border-[var(--color-border)] bg-[var(--color-surface-2)] hover:border-[var(--color-border-strong)]'
                }`}
              >
                <div className={`w-8 h-8 rounded flex items-center justify-center shrink-0 ${
                  isSelected ? 'bg-[var(--color-accent)]' : 'bg-[var(--color-accent-subtle)]'
                }`}>
                  <FileText size={14} className={isSelected ? 'text-white' : 'text-[var(--color-accent)]'} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[12.5px] font-semibold text-[var(--color-text)] truncate" title={doc.doc_id}>{doc.doc_id}</div>
                  <div className="text-[11px] text-[var(--color-text-muted)]">
                    {doc.chunks_count || 0} chunks{doc.total_pages ? ` · ${doc.total_pages} pages` : ''}
                    {docQueries.length > 0 && <span className="ml-1.5 text-[var(--color-accent)]">· {docQueries.length} {docQueries.length === 1 ? 'query' : 'queries'}</span>}
                  </div>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); setDeleteConfirm(doc.doc_id) }}
                  className="p-1.5 rounded text-[var(--color-text-dim)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)]"
                  title="Delete"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            )
          })}
          {selectedDocId && (
            <div className="text-[11px] text-[var(--color-text-muted)] px-1 mt-1">
              Click selected card again to clear filter
            </div>
          )}
        </div>
      )}

      {deleteConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 anim-in" onClick={() => setDeleteConfirm(null)}>
          <div className="card p-6 max-w-sm mx-4 shadow-lg" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[15px] font-semibold text-[var(--color-text)]">Delete document?</h3>
            <p className="text-[13px] text-[var(--color-text-muted)] mt-1 mb-4">
              <span className="font-medium">{deleteConfirm}</span> and its chunks will be removed.
            </p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setDeleteConfirm(null)} className="btn-ghost">Cancel</button>
              <button
                onClick={() => handleDelete(deleteConfirm)}
                className="px-4 py-2 rounded-[var(--radius-btn)] bg-[var(--color-danger)] text-white font-semibold text-[13px] hover:opacity-90"
              >Delete</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

/* ──────────────────── Per-Document Live Metrics Panel ──────────────────── */
function DocMetricsPanel({ selectedDocId, documents, metrics, onClear }) {
  const selectedDoc = documents.find(d => d.doc_id === selectedDocId)
  const title = selectedDoc?.doc_id || (selectedDocId ? selectedDocId : 'All documents')
  const key = selectedDocId || '__all__'
  const docData = metrics[key] || { queries: [] }
  const queries = docData.queries || []

  const stats = queries.reduce((acc, q) => {
    if (q.grounding_score != null) { acc.groundingSum += q.grounding_score; acc.groundingN++ }
    // Prefer baseline_hallucination (new): how much non-RAG AI hallucinated vs our RAG answer.
    // Fallback to hallucination_risk (legacy field = 1 - grounding).
    const h = q.baseline_hallucination != null ? q.baseline_hallucination : q.hallucination_risk
    if (h != null) { acc.hallSum += h; acc.hallN++ }
    if (q.latency_ms != null) { acc.latSum += q.latency_ms; acc.latN++ }
    if (q.cited_count > 0) acc.cited++
    return acc
  }, { groundingSum: 0, groundingN: 0, hallSum: 0, hallN: 0, latSum: 0, latN: 0, cited: 0 })

  const avgGrounding = stats.groundingN ? stats.groundingSum / stats.groundingN : null
  const avgHallucination = stats.hallN ? stats.hallSum / stats.hallN : null
  const avgLatency = stats.latN ? stats.latSum / stats.latN : null

  const scoreColor = (val, invert = false) => {
    if (val == null) return 'text-[var(--color-text-dim)]'
    const good = invert ? val <= 0.3 : val >= 0.7
    const okay = invert ? val <= 0.6 : val >= 0.4
    return good ? 'text-[var(--color-success)]' : okay ? 'text-[var(--color-warning)]' : 'text-[var(--color-danger)]'
  }

  return (
    <section className="card p-5 theme-tx">
      <div className="flex items-start justify-between mb-3 gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] font-bold text-[var(--color-text)] flex items-center gap-2">
            <BarChart3 size={16} className="text-[var(--color-accent)]" /> Live Metrics
          </h2>
          <p className="text-[12px] text-[var(--color-text-muted)] mt-0.5 truncate" title={title}>
            {selectedDocId ? <>For <span className="text-[var(--color-accent)] font-medium">{title}</span></> : 'Across all documents'}
          </p>
        </div>
        {queries.length > 0 && (
          <button
            onClick={() => onClear(selectedDocId)}
            className="p-1.5 rounded text-[var(--color-text-dim)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)]"
            title="Clear history"
          >
            <Trash size={13} />
          </button>
        )}
      </div>

      {queries.length === 0 ? (
        <div className="py-5 text-center">
          <div className="text-[12px] text-[var(--color-text-muted)]">
            {selectedDocId ? 'Ask questions about this document to see live metrics.' : 'Ask questions to see live metrics here.'}
          </div>
        </div>
      ) : (
        <>
          {/* Aggregate tiles */}
          <div className="grid grid-cols-2 gap-2 mb-3">
            <div className="p-2.5 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)]">
              <div className="flex items-center gap-1 text-[10px] uppercase font-semibold text-[var(--color-text-dim)] tracking-wide">
                <Shield size={10} /> Avg Grounding
              </div>
              <div className={`text-[18px] font-bold mono mt-0.5 ${scoreColor(avgGrounding)}`}>
                {avgGrounding != null ? `${(avgGrounding * 100).toFixed(0)}%` : '—'}
              </div>
            </div>
            <div
              className="p-2.5 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)]"
              title="Average hallucination of the non-RAG AI (given the full doc, no retrieval) measured against our grounded RAG answer. Lower is better."
            >
              <div className="flex items-center gap-1 text-[10px] uppercase font-semibold text-[var(--color-text-dim)] tracking-wide">
                <Brain size={10} /> AI Hallucination
              </div>
              <div className={`text-[18px] font-bold mono mt-0.5 ${scoreColor(avgHallucination, true)}`}>
                {avgHallucination != null ? `${(avgHallucination * 100).toFixed(0)}%` : '—'}
              </div>
            </div>
            <div className="p-2.5 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)]">
              <div className="flex items-center gap-1 text-[10px] uppercase font-semibold text-[var(--color-text-dim)] tracking-wide">
                <Zap size={10} /> Avg Latency
              </div>
              <div className="text-[18px] font-bold mono mt-0.5 text-[var(--color-text)]">
                {avgLatency != null ? `${(avgLatency / 1000).toFixed(1)}s` : '—'}
              </div>
            </div>
            <div className="p-2.5 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)]">
              <div className="flex items-center gap-1 text-[10px] uppercase font-semibold text-[var(--color-text-dim)] tracking-wide">
                <CheckCircle2 size={10} /> Queries Answered
              </div>
              <div className="text-[18px] font-bold mono mt-0.5 text-[var(--color-text)]">
                {queries.length}
              </div>
            </div>
          </div>

          {/* Per-query mini list */}
          <div>
            <div className="text-[10px] uppercase font-semibold text-[var(--color-text-dim)] tracking-wide mb-1.5">Recent Queries</div>
            <div className="space-y-1.5 max-h-48 scroll-y pr-1">
              {[...queries].reverse().slice(0, 15).map((q, i) => (
                <div key={i} className="p-2 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)]">
                  <div className="text-[11.5px] font-medium text-[var(--color-text)] truncate" title={q.query}>{q.query}</div>
                  <div className="flex items-center gap-2 mt-1 text-[10px] mono text-[var(--color-text-dim)] flex-wrap">
                    {q.grounding_score != null && (
                      <span className={scoreColor(q.grounding_score)} title="Grounding of our RAG answer">
                        G {(q.grounding_score * 100).toFixed(0)}%
                      </span>
                    )}
                    {(q.baseline_hallucination != null || q.hallucination_risk != null) && (
                      <span
                        className={scoreColor(q.baseline_hallucination ?? q.hallucination_risk, true)}
                        title={q.baseline_hallucination != null ? 'Non-RAG AI hallucination vs our RAG answer' : 'Hallucination risk (legacy)'}
                      >
                        H {(((q.baseline_hallucination ?? q.hallucination_risk) * 100).toFixed(0))}%
                      </span>
                    )}
                    {q.latency_ms != null && <span>{(q.latency_ms / 1000).toFixed(1)}s</span>}
                    {q.cited_count != null && q.sources_count != null && (
                      <span className="text-[var(--color-accent)]">{q.cited_count}/{q.sources_count} cited</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  )
}

/* ──────────────────── Evaluate Panel (Quick only) ──────────────────── */
function EvaluatePanel({ documents, onToast }) {
  const [running, setRunning] = useState(false)
  const [results, setResults] = useState(null)
  const [error, setError] = useState(null)
  const [expanded, setExpanded] = useState(false)

  const handleRun = async () => {
    if (documents.length === 0) { onToast('Upload a document first', 'error'); return }
    setRunning(true); setError(null); setResults(null)
    try {
      const res = await fetch(`${API}/api/eval/quick`, { method: 'POST' })
      if (!res.ok) throw new Error(`Evaluation failed (${res.status})`)
      const data = await res.json()
      setResults(data); setExpanded(true)
      onToast(`${data.passed}/${data.total} tests passed`, data.passed === data.total ? 'success' : 'info')
    } catch (err) { setError(err.message); onToast(err.message, 'error') }
    finally { setRunning(false) }
  }

  const metric = (label, value, tone = 'default') => {
    const tones = {
      default: 'text-[var(--color-text)]',
      success: 'text-[var(--color-success)]',
      warning: 'text-[var(--color-warning)]',
      danger: 'text-[var(--color-danger)]',
    }
    return (
      <div className="flex-1 min-w-0 text-center p-2 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)]">
        <div className="text-[9px] uppercase tracking-wide text-[var(--color-text-dim)] font-semibold">{label}</div>
        <div className={`text-[16px] font-bold mono mt-0.5 ${tones[tone]}`}>{value}</div>
      </div>
    )
  }

  return (
    <section className="card p-5 theme-tx">
      <div className="flex items-center justify-between mb-4 gap-2">
        <div>
          <h2 className="text-[15px] font-bold text-[var(--color-text)] flex items-center gap-2">
            <Play size={15} className="text-[var(--color-accent)]" /> Benchmark Eval
          </h2>
          <p className="text-[12px] text-[var(--color-text-muted)] mt-0.5">7 reference test questions</p>
        </div>
        <button onClick={handleRun} disabled={running || documents.length === 0} className="btn-primary text-[12px] py-1.5 px-3">
          {running ? <><Loader2 size={12} className="spin" /> Running…</> : <><Play size={12} /> Run</>}
        </button>
      </div>

      {error && (
        <div className="mb-3 flex items-center gap-2 px-3 py-2 rounded-[var(--radius-btn)] bg-[var(--color-danger-subtle)] text-[var(--color-danger)] border border-[var(--color-danger)]/20 text-[12px]">
          <AlertCircle size={13} /> {error}
        </div>
      )}

      {documents.length === 0 && !results && (
        <div className="text-center py-4">
          <div className="text-[12px] text-[var(--color-text-muted)]">Upload a document to enable benchmark</div>
        </div>
      )}

      {results && (
        <div className="anim-in">
          <div className="flex gap-2 mb-3">
            {metric('Pass', `${results.passed}/${results.total}`, results.passed === results.total ? 'success' : results.passed > results.total / 2 ? 'warning' : 'danger')}
            {metric('Faith', `${(results.avg_faithfulness * 100).toFixed(0)}%`)}
            {metric('Recall', `${(results.recall_at_k * 100).toFixed(0)}%`)}
            {metric('Avg', `${(results.avg_latency_ms / 1000).toFixed(1)}s`)}
          </div>

          <button onClick={() => setExpanded(!expanded)}
            className="w-full flex items-center justify-center gap-1 text-[12px] font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] py-1.5">
            <ChevronDown size={12} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
            {expanded ? 'Hide details' : 'Show details'}
          </button>

          {expanded && (
            <div className="space-y-1.5 anim-in max-h-72 scroll-y pr-1">
              {results.results.map((r, i) => (
                <div key={i} className="flex items-start gap-2 p-2 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)]">
                  <div className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                    r.passed ? 'bg-[var(--color-success-subtle)]' : 'bg-[var(--color-danger-subtle)]'
                  }`}>
                    {r.passed
                      ? <CheckCircle2 size={11} className="text-[var(--color-success)]" />
                      : <XCircle size={11} className="text-[var(--color-danger)]" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[12px] font-medium text-[var(--color-text)] truncate" title={r.query}>{r.query}</div>
                    <div className="flex items-center gap-2 mt-0.5 text-[10px] text-[var(--color-text-dim)] mono flex-wrap">
                      <span className={`chip ${r.should_find ? 'bg-[var(--color-info-subtle)] text-[var(--color-info)]' : 'bg-[var(--color-surface-3)] text-[var(--color-text-muted)]'} text-[9px] py-0 px-1.5`}>
                        {r.should_find ? 'should answer' : 'should refuse'}
                      </span>
                      {r.faithfulness != null && <span>faith {(r.faithfulness * 100).toFixed(0)}%</span>}
                      {r.latency_ms != null && <span>{r.latency_ms}ms</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/* ──────────────────── Ask Panel ──────────────────── */
const SUGGESTIONS = [
  'Summarize this document',
  'What are the key points?',
  'What is this document about?',
]

function AskPanel({ documents, selectedDocId, onToast, onMetricsReady }) {
  const [query, setQuery] = useState('')
  const [messages, setMessages] = useState([])
  const [isStreaming, setIsStreaming] = useState(false)
  const [error, setError] = useState(null)
  const [topK, setTopK] = useState(5)
  const [showSettings, setShowSettings] = useState(false)
  const abortRef = useRef(null)
  const scrollRef = useRef(null)

  const hasDocuments = documents.length > 0
  const selectedDoc = documents.find(d => d.doc_id === selectedDocId)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, isStreaming])

  const handleStop = () => { abortRef.current?.abort(); abortRef.current = null; setIsStreaming(false) }

  const handleSearch = async (q) => {
    const text = (q ?? query).trim()
    if (!text || isStreaming) return
    setQuery(''); setError(null)
    const activeQuery = text
    const docAtSend = selectedDocId
    setMessages(prev => [...prev, { role: 'user', content: activeQuery }])
    setMessages(prev => [...prev, { role: 'assistant', query: activeQuery, docId: docAtSend, result: null, streaming: true }])
    setIsStreaming(true)
    const controller = new AbortController()
    abortRef.current = controller
    // 10 minutes — ColPali on CPU can need several minutes on first query
    // (model load + visual embedding). Reduce once you've got a GPU.
    const timeoutId = setTimeout(() => controller.abort(), 600_000)
    try {
      const res = await fetch(`${API}/api/query/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: activeQuery, k: topK, method: 'hybrid', doc_id: docAtSend, mask_pii: true }),
        signal: controller.signal,
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({ detail: 'Query failed' }))
        throw new Error(data.detail || 'Query failed')
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''; let answerSoFar = ''; let sources = []
      let finalResult = null; let rewrittenQuery = null
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        let eventType = null
        for (const line of lines) {
          if (line.startsWith('event: ')) eventType = line.slice(7).trim()
          else if (line.startsWith('data: ') && eventType) {
            try {
              const data = JSON.parse(line.slice(6))
              if (eventType === 'rewritten_query') rewrittenQuery = data
              else if (eventType === 'sources') {
                sources = data
                setMessages(prev => {
                  const copy = [...prev]
                  copy[copy.length - 1] = { ...copy[copy.length - 1], result: { answer: '', sources: data, is_not_found: false } }
                  return copy
                })
              } else if (eventType === 'token') {
                answerSoFar += data
                setMessages(prev => {
                  const copy = [...prev]
                  copy[copy.length - 1] = {
                    ...copy[copy.length - 1],
                    result: { ...(copy[copy.length - 1].result || {}), answer: answerSoFar, sources, is_not_found: false },
                  }
                  return copy
                })
              } else if (eventType === 'done') finalResult = data
              else if (eventType === 'error') throw new Error(data.error || 'Streaming error')
            } catch (e) { if (eventType === 'error') throw e }
            eventType = null
          }
        }
      }
      const finalAnswer = finalResult?.answer || answerSoFar
      setMessages(prev => {
        const copy = [...prev]
        copy[copy.length - 1] = {
          role: 'assistant', query: activeQuery, docId: docAtSend, streaming: false,
          result: {
            answer: finalAnswer, sources,
            is_not_found: finalResult?.is_not_found || false,
            provider: finalResult?.provider, model: finalResult?.model,
            tokens_used: finalResult?.tokens_used, grounding: finalResult?.grounding,
            timings: finalResult?.timings, estimated_cost_usd: finalResult?.estimated_cost_usd,
            rewritten_query: rewrittenQuery,
          },
        }
        return copy
      })
    } catch (err) {
      const wasManualStop = abortRef.current === null
      const msg = err.name === 'AbortError'
        ? (wasManualStop ? 'Stopped' : 'Timed out after 10 minutes. On CPU, ColPali is slow — check the backend terminal; if it says "Loading ColPali model" just wait, model download can take 5-10 min first time.')
        : err.message?.includes('fetch') ? 'Cannot reach backend on port 8000' : (err.message || 'Something went wrong')
      setError(msg)
      setMessages(prev => {
        const copy = [...prev]
        copy[copy.length - 1] = { role: 'assistant', query: activeQuery, docId: docAtSend, streaming: false, error: msg }
        return copy
      })
    } finally { clearTimeout(timeoutId); setIsStreaming(false); abortRef.current = null }
  }

  const handleKeyDown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSearch() } }

  return (
    <section className="card flex flex-col theme-tx overflow-hidden h-full">
      <div className="px-5 py-4 border-b border-[var(--color-border)] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h2 className="text-[15px] font-bold text-[var(--color-text)] flex items-center gap-2">
            <Sparkles size={16} className="text-[var(--color-accent)]" /> Ask
          </h2>
          <p className="text-[12px] text-[var(--color-text-muted)] truncate mt-0.5">
            {selectedDoc
              ? <>Filtering to <span className="text-[var(--color-accent)] font-medium">{selectedDoc.doc_id}</span></>
              : hasDocuments ? 'Searching across all documents' : 'Upload a document to start asking'}
          </p>
        </div>
        {hasDocuments && (
          <div className="relative shrink-0">
            <button onClick={() => setShowSettings(!showSettings)} className="btn-outline text-[12px] py-1.5 px-2.5">
              <Filter size={12} /> k={topK}
              <ChevronDown size={11} className={`transition-transform ${showSettings ? 'rotate-180' : ''}`} />
            </button>
            {showSettings && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setShowSettings(false)} />
                <div className="absolute right-0 top-full mt-2 w-64 card shadow-lg p-4 z-20 anim-in">
                  <div className="text-[11px] font-semibold text-[var(--color-text-dim)] uppercase tracking-wide mb-2">Top-K chunks</div>
                  <div className="flex items-center gap-3">
                    <input type="range" min="1" max="20" value={topK} onChange={(e) => setTopK(parseInt(e.target.value))}
                      className="flex-1 accent-[var(--color-accent)]" />
                    <span className="text-[14px] font-semibold text-[var(--color-text)] w-6 text-center">{topK}</span>
                  </div>
                  <p className="text-[11px] text-[var(--color-text-dim)] mt-2">More chunks = more context, slower response.</p>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div ref={scrollRef} className="flex-1 scroll-y">
        <div className="px-5 py-5 space-y-4">
          {!hasDocuments ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="w-14 h-14 rounded-full bg-[var(--color-accent-subtle)] flex items-center justify-center mb-3">
                <FileText size={22} className="text-[var(--color-accent)]" />
              </div>
              <h3 className="text-[15px] font-semibold text-[var(--color-text)] mb-1">No documents yet</h3>
              <p className="text-[13px] text-[var(--color-text-muted)] max-w-sm">
                Upload a PDF in the Documents panel on the left to start asking questions.
              </p>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="w-12 h-12 rounded-2xl brand-gradient flex items-center justify-center mb-3 shadow-md">
                <Sparkles size={22} className="text-white" />
              </div>
              <h3 className="text-[16px] font-bold text-[var(--color-text)] mb-1">Ask anything about your documents</h3>
              <p className="text-[12px] text-[var(--color-text-muted)] mb-5 max-w-md">
                You'll get a grounded answer with citations, plus a score for how much a non-RAG AI (given the full doc) would have hallucinated.
              </p>
              <div className="grid gap-2 w-full max-w-lg">
                {SUGGESTIONS.map(s => (
                  <button
                    key={s}
                    onClick={() => handleSearch(s)}
                    className="group text-left px-3.5 py-2.5 rounded-[var(--radius-btn)] border border-[var(--color-border)] bg-[var(--color-surface-2)] hover:border-[var(--color-accent)] hover:bg-[var(--color-accent-subtle)] transition-all text-[13px] text-[var(--color-text)] flex items-center gap-2.5"
                  >
                    <Sparkles size={13} className="text-[var(--color-accent)] shrink-0" />
                    <span className="flex-1">{s}</span>
                    <ArrowUp size={13} className="rotate-90 text-[var(--color-text-dim)] group-hover:text-[var(--color-accent)]" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, i) => (
              <div key={i} className="anim-in">
                {msg.role === 'user' ? (
                  <div className="flex justify-end">
                    <div className="max-w-[80%] px-3.5 py-2 rounded-2xl rounded-br-sm chat-user text-[13.5px]">
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <AnswerCard
                    query={msg.query}
                    result={msg.result}
                    streaming={msg.streaming}
                    error={msg.error}
                    docId={msg.docId}
                    onMetricsReady={(entry) => onMetricsReady(msg.docId, entry)}
                  />
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="px-5 py-3 border-t border-[var(--color-border)] bg-[var(--color-surface-2)] shrink-0">
        {error && (
          <div className="mb-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-[var(--radius-btn)] bg-[var(--color-danger-subtle)] text-[var(--color-danger)] border border-[var(--color-danger)]/20 text-[12px]">
            <span>{error}</span>
            <button onClick={() => setError(null)}><X size={12} /></button>
          </div>
        )}
        <div className={`flex items-end gap-1 rounded-xl border transition-all ${
          hasDocuments
            ? 'border-[var(--color-border)] bg-[var(--color-surface)] focus-within:border-[var(--color-accent)] focus-within:shadow-[var(--shadow-glow)]'
            : 'border-[var(--color-border)] bg-[var(--color-surface-3)] opacity-60'
        }`}>
          <textarea
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!hasDocuments || isStreaming}
            placeholder={hasDocuments ? 'Ask a question about your documents…' : 'Upload a document first'}
            rows={1}
            className="flex-1 bg-transparent px-3.5 py-2.5 text-[13.5px] text-[var(--color-text)] placeholder:text-[var(--color-text-dim)] resize-none outline-none max-h-28"
            style={{ minHeight: '40px' }}
          />
          {isStreaming ? (
            <button onClick={handleStop} className="m-1 p-2 rounded-lg bg-[var(--color-danger)] text-white hover:opacity-90" title="Stop">
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button
              onClick={() => handleSearch()}
              disabled={!hasDocuments || !query.trim()}
              className="m-1 p-2 rounded-lg bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
              title="Send"
            >
              <Send size={13} />
            </button>
          )}
        </div>
        <p className="text-[10px] text-[var(--color-text-dim)] mt-1.5 text-center">
          <kbd className="px-1 py-0.5 rounded bg-[var(--color-surface-3)] mono text-[9px]">Enter</kbd> to send · <kbd className="px-1 py-0.5 rounded bg-[var(--color-surface-3)] mono text-[9px]">Shift+Enter</kbd> for newline
        </p>
      </div>
    </section>
  )
}

/* ──────────────────── Top Bar ──────────────────── */
function TopBar({ providerInfo, theme, onCycleTheme }) {
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor
  return (
    <header className="px-6 py-3 border-b border-[var(--color-border)] bg-[var(--color-surface)] theme-tx flex items-center justify-between shrink-0">
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl brand-gradient flex items-center justify-center shadow-md">
          <Sparkles size={18} className="text-white" />
        </div>
        <div>
          <div className="text-[16px] font-bold brand-text leading-tight">FARE</div>
          <div className="text-[10px] text-[var(--color-text-dim)] -mt-0.5 uppercase tracking-wide font-semibold">RAG Document Q&A</div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {providerInfo?.llm_provider && (
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)]">
            <div className="w-1.5 h-1.5 rounded-full bg-[var(--color-success)]" />
            <span className="text-[11px] text-[var(--color-text-muted)] mono">
              {providerInfo.llm_provider}
              {providerInfo.llm_model && <span className="text-[var(--color-text-dim)]"> · {providerInfo.llm_model}</span>}
            </span>
          </div>
        )}
        <button onClick={onCycleTheme} className="p-2 rounded-[var(--radius-btn)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-all" title={`Theme: ${theme}`}>
          <ThemeIcon size={15} />
        </button>
      </div>
    </header>
  )
}

/* ──────────────────── App ──────────────────── */
function App() {
  const { theme, cycle: cycleTheme } = useTheme()
  const [documents, setDocuments] = useState([])
  const [providerInfo, setProviderInfo] = useState(null)
  const [toast, setToast] = useState(null)
  const [selectedDocId, setSelectedDocId] = useState(null)
  const { metrics, record: recordMetric, clear: clearMetrics } = useDocMetrics()

  const fetchDocuments = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/documents`)
      const data = await res.json()
      setDocuments(data.documents || [])
    } catch { setDocuments([]) }
  }, [])

  useEffect(() => { fetchDocuments() }, [fetchDocuments])
  useEffect(() => {
    fetch(`${API}/api/debug`).then(r => r.ok ? r.json() : null).then(d => setProviderInfo(d)).catch(() => {})
  }, [])

  const showToast = (message, type = 'success') => setToast({ message, type })

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--color-bg)] theme-tx overflow-hidden">
      <TopBar providerInfo={providerInfo} theme={theme} onCycleTheme={cycleTheme} />

      <div className="flex-1 overflow-hidden flex gap-4 p-4">
        <aside className="w-[360px] shrink-0 flex flex-col overflow-hidden">
          <div className="scroll-y space-y-4 pr-1 flex-1">
            <DocumentsPanel
              documents={documents}
              onChange={fetchDocuments}
              selectedDocId={selectedDocId}
              onSelectDoc={setSelectedDocId}
              onToast={showToast}
              docMetrics={metrics}
            />
            <DocMetricsPanel
              selectedDocId={selectedDocId}
              documents={documents}
              metrics={metrics}
              onClear={clearMetrics}
            />
            <EvaluatePanel documents={documents} onToast={showToast} />
          </div>
        </aside>

        <div className="flex-1 min-w-0 flex flex-col">
          <AskPanel
            documents={documents}
            selectedDocId={selectedDocId}
            onToast={showToast}
            onMetricsReady={recordMetric}
          />
        </div>
      </div>

      <Toast message={toast?.message} type={toast?.type} onClose={() => setToast(null)} />
    </div>
  )
}

export default App
