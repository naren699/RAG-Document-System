import { useState, useMemo, useEffect, useRef } from 'react'
import {
  CheckCircle2, AlertTriangle, SearchX, ChevronDown, Copy, Check, FileText,
  Clock, Shield, Zap, AlertCircle, Loader2, PenLine, Brain, Sparkles, GitCompare, Gauge, XCircle,
  Scale, Minus, Plus
} from 'lucide-react'

const API = 'http://localhost:8000'

/* ──────────────────── helpers ──────────────────── */
function parseCitations(text) {
  const cited = new Set()
  if (!text) return cited
  let m
  const re = /\[(\d+)\]/g
  while ((m = re.exec(text)) !== null) cited.add(parseInt(m[1], 10))
  return cited
}

function normalize(s) {
  return (s || '').toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim()
}
function tokenize(s) { return normalize(s).split(' ').filter(Boolean) }

const STOP_WORDS = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should', 'could', 'may', 'might', 'must', 'shall', 'can', 'need', 'and', 'or', 'but', 'if', 'then', 'that', 'this', 'these', 'those', 'of', 'in', 'to', 'for', 'with', 'on', 'at', 'by', 'from', 'as', 'it', 'its', 'they', 'them', 'their', 'there', 'which', 'what', 'who', 'how', 'when', 'where', 'why', 'also', 'just', 'so', 'such', 'up', 'out'])

/** Return content tokens (no stop words, length > 2). Used only for the optional baseline overlap number. */
function contentTokens(s) {
  return tokenize(s).filter(t => !STOP_WORDS.has(t) && t.length > 2)
}

/** Jaccard similarity of content tokens, 0–1. Only used for the baseline comparison panel. */
function jaccardSimilarity(a, b) {
  const ta = new Set(contentTokens(a))
  const tb = new Set(contentTokens(b))
  if (!ta.size && !tb.size) return 0
  let intersection = 0
  ta.forEach(t => { if (tb.has(t)) intersection++ })
  const union = new Set([...ta, ...tb]).size
  return union ? intersection / union : 0
}

/* ──────────────────── sub-components ──────────────────── */
function FormattedAnswer({ text, onCitationClick }) {
  if (!text) return null
  const lines = text.split('\n')
  const blocks = []
  let listBuf = []
  const flushList = () => {
    if (!listBuf.length) return
    blocks.push(<ul key={`ul-${blocks.length}`} className="list-disc pl-5 my-2 space-y-1">{listBuf}</ul>)
    listBuf = []
  }
  const renderInline = (str, key) => {
    const parts = []
    const re = /(\*\*(.+?)\*\*|\[(\d+)\])/g
    let last = 0
    let m
    while ((m = re.exec(str)) !== null) {
      if (m.index > last) parts.push(str.slice(last, m.index))
      if (m[2]) parts.push(<strong key={`b-${key}-${m.index}`}>{m[2]}</strong>)
      else if (m[3]) {
        const n = parseInt(m[3], 10)
        parts.push(
          <button
            key={`c-${key}-${m.index}`}
            onClick={() => onCitationClick?.(n)}
            className="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 mx-0.5 text-[11px] font-bold text-[var(--color-accent)] bg-[var(--color-accent-subtle)] rounded hover:bg-[var(--color-accent-soft)] transition-all align-super cursor-pointer"
            title={`Source ${n}`}
          >
            {n}
          </button>
        )
      }
      last = re.lastIndex
    }
    if (last < str.length) parts.push(str.slice(last))
    return parts.length ? parts : str
  }
  lines.forEach((line, i) => {
    const bul = line.match(/^[\s]*[*-]\s+(.*)/)
    if (bul) listBuf.push(<li key={i}>{renderInline(bul[1], i)}</li>)
    else {
      flushList()
      if (line.trim()) blocks.push(<p key={`p-${i}`} className="mb-2 last:mb-0 leading-relaxed">{renderInline(line, i)}</p>)
    }
  })
  flushList()
  return <>{blocks}</>
}

function CopyBtn({ text }) {
  const [copied, setCopied] = useState(false)
  if (!text) return null
  return (
    <button
      onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
      className="p-1.5 rounded-lg text-[var(--color-text-dim)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-3)] transition-all"
      title="Copy"
    >
      {copied ? <Check size={14} className="text-[var(--color-success)]" /> : <Copy size={14} />}
    </button>
  )
}

function ScoreChip({ icon: Icon, label, value, tooltip, tone }) {
  if (value == null) return null
  return (
    <span className={`chip ${tone}`} title={tooltip}>
      {Icon && <Icon size={11} />}
      <span className="opacity-80">{label}</span>
      <span className="font-semibold mono">{value}</span>
    </span>
  )
}

function GroundingMeter({ score, grounded, total }) {
  if (score == null) return null
  const pct = Math.round(score * 100)
  let tone, label
  if (score >= 0.7) { tone = 'text-[var(--color-success)] bg-[var(--color-success-subtle)]'; label = 'Grounded' }
  else if (score >= 0.4) { tone = 'text-[var(--color-warning)] bg-[var(--color-warning-subtle)]'; label = 'Partial' }
  else { tone = 'text-[var(--color-info)] bg-[var(--color-info-subtle)]'; label = 'Low grounding' }
  return (
    <span
      className={`chip ${tone}`}
      title={`Our RAG answer: ${grounded}/${total} claims supported by retrieved passages`}
    >
      <Shield size={11} /> {label} <span className="font-normal opacity-70">· {pct}%</span>
    </span>
  )
}

/**
 * Hallucination chip — now driven by the claim-based score from the backend.
 * `rate` is a percentage (0–100).
 */
function HallucinationChip({ rate, totalClaims, unsupportedClaims, loading, error }) {
  if (loading) {
    return (
      <span className="chip bg-[var(--color-surface-3)] text-[var(--color-text-muted)]">
        <Loader2 size={11} className="spin" /> Verifying claims…
      </span>
    )
  }
  if (error) {
    return (
      <span className="chip bg-[var(--color-danger-subtle)] text-[var(--color-danger)]" title={error}>
        <AlertCircle size={11} /> Hallucination: n/a
      </span>
    )
  }
  if (rate == null) return null
  const pct = Math.round(rate)
  let tone, label
  if (rate <= 20) { tone = 'text-[var(--color-success)] bg-[var(--color-success-subtle)]'; label = 'Low' }
  else if (rate <= 50) { tone = 'text-[var(--color-warning)] bg-[var(--color-warning-subtle)]'; label = 'Medium' }
  else { tone = 'text-[var(--color-danger)] bg-[var(--color-danger-subtle)]'; label = 'High' }
  const tooltip = `Hallucination Rate = ${unsupportedClaims}/${totalClaims} unsupported claims = ${pct}%. Lower is better.`
  return (
    <span className={`chip ${tone}`} title={tooltip}>
      <Brain size={11} /> Hallucination: {label}
      <span className="font-normal opacity-70">· {pct}%</span>
    </span>
  )
}

function SourceCard({ source, index, isCited }) {
  const [expanded, setExpanded] = useState(false)
  const snippet = source.text?.slice(0, 280) || ''
  const hasMore = source.text && source.text.length > 280
  return (
    <div
      id={`src-${index + 1}`}
      className={`card p-4 theme-tx ${isCited ? 'border-[var(--color-accent)]/40 bg-[var(--color-accent-subtle)]/30' : ''}`}
    >
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span className={`inline-flex items-center justify-center w-6 h-6 text-[11px] font-bold rounded ${
            isCited ? 'bg-[var(--color-accent)] text-white' : 'bg-[var(--color-surface-3)] text-[var(--color-text-muted)]'
          }`}>
            {index + 1}
          </span>
          {source.doc_id && (
            <span className="text-[12px] font-medium text-[var(--color-text)] truncate max-w-[180px]" title={source.doc_id}>
              {source.doc_id}
            </span>
          )}
          {source.page_num != null && (
            <span className="chip bg-[var(--color-surface-3)] text-[var(--color-text-muted)]">
              Page {source.page_num}
            </span>
          )}
          {isCited && (
            <span className="chip bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">
              <CheckCircle2 size={10} /> Cited
            </span>
          )}
          {source.retrieval_source === 'colpali' && (
            <span className="chip bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300" title="Found via ColPali visual retrieval">
              <Sparkles size={10} /> ColPali
            </span>
          )}
          {source.retrieval_source === 'text+visual' && (
            <span className="chip bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300" title="Found by both text retrieval and ColPali — strong match">
              <Sparkles size={10} /> Text + ColPali
            </span>
          )}
        </div>
        {source.rerank_score != null && (
          <span className="text-[11px] mono text-[var(--color-text-dim)]" title="Rerank score (higher = more relevant)">
            {source.rerank_score.toFixed(3)}
          </span>
        )}
      </div>
      <p className="text-[13px] text-[var(--color-text-muted)] leading-relaxed whitespace-pre-wrap">
        {expanded ? source.text : snippet}{hasMore && !expanded ? '…' : ''}
      </p>
      {hasMore && (
        <button onClick={() => setExpanded(!expanded)} className="mt-2 text-[12px] text-[var(--color-accent)] hover:underline font-medium">
          {expanded ? 'Show less' : 'Show full chunk'}
        </button>
      )}
    </div>
  )
}

/**
 * Formula strip — shows:
 *     Hallucination Rate = Unsupported / Total × 100
 *                        =   U / T   × 100
 *                        =   pct %
 */
function FormulaStrip({ unsupported, total, rate }) {
  return (
    <div className="mono text-[12px] text-[var(--color-text-muted)] bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-[var(--radius-btn)] px-3 py-2 overflow-x-auto">
      <span className="opacity-70">Hallucination Rate&nbsp;=&nbsp;</span>
      <span className="text-[var(--color-text)] font-semibold">Unsupported Claims / Total Claims × 100</span>
      <span className="opacity-50">&nbsp;&nbsp;→&nbsp;&nbsp;</span>
      <span className="text-[var(--color-text)]">{unsupported}/{total} × 100</span>
      <span className="opacity-50">&nbsp;=&nbsp;</span>
      <span className="font-bold text-[var(--color-text)]">{rate?.toFixed?.(2) ?? rate}%</span>
    </div>
  )
}

/**
 * Difference Score Card — compares our RAG answer against the plain LLM-generated
 * answer (no document, no retrieval) using token-overlap (Jaccard) math.
 *
 * Formula:
 *     Difference Score = (1 - |RAG ∩ LLM| / |RAG ∪ LLM|) × 100
 *
 * Interpretation:
 *   Low %  → RAG said much the same as the plain LLM (RAG added little value)
 *   High % → RAG produced an answer substantially different from the plain LLM
 *            (RAG materially changed what the user would have been told)
 */
function DifferenceCard({ ragAnswer, baseline }) {
  // Loading / not-yet-fetched / error states
  if (!baseline) {
    return (
      <div className="card p-5 border-[var(--color-info)]/20 bg-[var(--color-surface-2)]">
        <div className="flex items-center gap-2 text-[13px] text-[var(--color-text-muted)]">
          <Scale size={14} className="text-[var(--color-info)]" />
          <span>Fetching plain-LLM answer to compute difference score…</span>
        </div>
      </div>
    )
  }
  if (baseline.loading) {
    return (
      <div className="card p-5 border-[var(--color-info)]/20">
        <div className="flex items-center gap-2 text-[13px] text-[var(--color-text-muted)]">
          <Loader2 size={14} className="spin text-[var(--color-info)]" />
          <span>Asking the plain LLM (no document, no retrieval)…</span>
        </div>
      </div>
    )
  }
  if (baseline.error) {
    return (
      <div className="card p-4 border-[var(--color-danger)]/30 bg-[var(--color-danger-subtle)]/30 text-[13px] text-[var(--color-danger)] flex items-start gap-2">
        <AlertCircle size={14} className="shrink-0 mt-0.5" />
        <div>
          <div className="font-semibold">Couldn't compute difference score</div>
          <div className="text-[var(--color-text-muted)]">{baseline.error}</div>
        </div>
      </div>
    )
  }
  if (!baseline.answer || !ragAnswer) return null

  // ── Compute Jaccard-based difference score ──────────────────────────────
  const ragTokens = new Set(contentTokens(ragAnswer))
  const llmTokens = new Set(contentTokens(baseline.answer))
  const intersection = new Set([...ragTokens].filter(t => llmTokens.has(t)))
  const onlyRag = new Set([...ragTokens].filter(t => !llmTokens.has(t)))
  const onlyLlm = new Set([...llmTokens].filter(t => !ragTokens.has(t)))
  const unionSize = ragTokens.size + llmTokens.size - intersection.size

  const similarity = unionSize > 0 ? intersection.size / unionSize : 0
  const difference = 1 - similarity
  const diffPct = difference * 100
  const simPct = similarity * 100

  let tone, label, verdict
  if (difference >= 0.75) {
    tone = 'text-[var(--color-danger)]'
    label = 'Very Different'
    verdict = "RAG produced a substantially different answer from the plain LLM. The document's content materially changed what the user is told — this is where RAG earns its keep."
  } else if (difference >= 0.5) {
    tone = 'text-[var(--color-warning)]'
    label = 'Mostly Different'
    verdict = "Significant portions of the RAG answer are not present in the plain LLM answer. RAG surfaced specific information from the document that the LLM alone did not provide."
  } else if (difference >= 0.25) {
    tone = 'text-[var(--color-info)]'
    label = 'Partially Different'
    verdict = "The two answers share a moderate base of common content, but RAG contributed some specifics the plain LLM missed."
  } else {
    tone = 'text-[var(--color-success)]'
    label = 'Mostly Similar'
    verdict = "The plain LLM already knew most of what the RAG answer contains. RAG mainly confirmed existing knowledge rather than adding new information."
  }

  // Top distinctive words (first 10 of each, sorted by length so meaningful words float up)
  const bySig = (a, b) => b.length - a.length || a.localeCompare(b)
  const topOnlyRag = [...onlyRag].sort(bySig).slice(0, 15)
  const topOnlyLlm = [...onlyLlm].sort(bySig).slice(0, 15)
  const topCommon = [...intersection].sort(bySig).slice(0, 15)

  return (
    <div className="card p-5 anim-in border-[var(--color-info)]/30">
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <h3 className="text-[13px] font-bold text-[var(--color-text)] flex items-center gap-2">
          <Scale size={14} className="text-[var(--color-info)]" />
          Answer Difference Score — RAG vs Plain LLM
        </h3>
        <span className="text-[11px] mono text-[var(--color-text-dim)]">
          {baseline.model ? `${baseline.model} · ` : ''}no-doc baseline · {baseline.latency_ms}ms
        </span>
      </div>

      {/* Big score panel */}
      <div className="p-4 rounded-[var(--radius-card)] border-2 border-[var(--color-info)]/20 bg-[var(--color-info-subtle)]/30 mb-4">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--color-text-muted)]">
              Difference Score
            </div>
            <div className="text-[12px] text-[var(--color-text-muted)] mt-0.5">
              How much our RAG answer diverges from what the plain LLM would have said without any document. Higher = RAG added/changed more.
            </div>
          </div>
          <div className="text-right">
            <div className={`text-[36px] font-bold mono leading-none ${tone}`}>
              {diffPct.toFixed(2)}%
            </div>
            <div className={`text-[10px] uppercase font-semibold mt-1 ${tone}`}>
              {label}
            </div>
          </div>
        </div>

        <div className="h-2 bg-[var(--color-surface-3)] rounded-full overflow-hidden mb-3">
          <div
            className={`h-full transition-all ${
              difference >= 0.75 ? 'bg-[var(--color-danger)]' :
              difference >= 0.5 ? 'bg-[var(--color-warning)]' :
              difference >= 0.25 ? 'bg-[var(--color-info)]' : 'bg-[var(--color-success)]'
            }`}
            style={{ width: `${Math.min(100, diffPct)}%` }}
          />
        </div>

        {/* Formula strip */}
        <div className="mono text-[12px] text-[var(--color-text-muted)] bg-[var(--color-surface)] border border-[var(--color-border)] rounded-[var(--radius-btn)] px-3 py-2 overflow-x-auto">
          <span className="opacity-70">Difference&nbsp;=&nbsp;</span>
          <span className="text-[var(--color-text)] font-semibold">(1 − |RAG ∩ LLM| / |RAG ∪ LLM|) × 100</span>
          <span className="opacity-50">&nbsp;&nbsp;→&nbsp;&nbsp;</span>
          <span className="text-[var(--color-text)]">(1 − {intersection.size}/{unionSize}) × 100</span>
          <span className="opacity-50">&nbsp;=&nbsp;</span>
          <span className="font-bold text-[var(--color-text)]">{diffPct.toFixed(2)}%</span>
        </div>

        {/* Token-set tiles */}
        <div className="grid grid-cols-4 gap-2 mt-3">
          <div className="p-2 rounded-[var(--radius-btn)] bg-[var(--color-surface)] border border-[var(--color-border)] text-center">
            <div className="text-[10px] uppercase font-semibold text-[var(--color-text-dim)]">RAG Words</div>
            <div className="text-[18px] font-bold mono text-[var(--color-text)]">{ragTokens.size}</div>
          </div>
          <div className="p-2 rounded-[var(--radius-btn)] bg-[var(--color-surface)] border border-[var(--color-border)] text-center">
            <div className="text-[10px] uppercase font-semibold text-[var(--color-text-dim)]">LLM Words</div>
            <div className="text-[18px] font-bold mono text-[var(--color-text)]">{llmTokens.size}</div>
          </div>
          <div className="p-2 rounded-[var(--radius-btn)] bg-[var(--color-success-subtle)]/50 border border-[var(--color-success)]/30 text-center">
            <div className="text-[10px] uppercase font-semibold text-[var(--color-success)]">Common</div>
            <div className="text-[18px] font-bold mono text-[var(--color-success)]">{intersection.size}</div>
          </div>
          <div className="p-2 rounded-[var(--radius-btn)] bg-[var(--color-warning-subtle)]/50 border border-[var(--color-warning)]/30 text-center">
            <div className="text-[10px] uppercase font-semibold text-[var(--color-warning)]">Divergent</div>
            <div className="text-[18px] font-bold mono text-[var(--color-warning)]">{onlyRag.size + onlyLlm.size}</div>
          </div>
        </div>

        {/* Similarity hint */}
        <div className="mt-3 text-[11px] text-[var(--color-text-dim)] text-center mono">
          Jaccard similarity: {simPct.toFixed(2)}%  ·  Overlap: {intersection.size}/{unionSize}
        </div>
      </div>

      {/* Verdict */}
      <div className="mb-4 p-3 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)] text-[13px] text-[var(--color-text-muted)] leading-snug">
        <strong className={tone}>{label}.</strong> {verdict}
      </div>

      {/* Distinctive tokens: only in RAG vs only in LLM vs common */}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="p-3 rounded-[var(--radius-btn)] bg-[var(--color-success-subtle)]/40 border border-[var(--color-success)]/20">
          <div className="flex items-center gap-1.5 mb-2">
            <Plus size={12} className="text-[var(--color-success)]" />
            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--color-success)]">
              Only in RAG ({onlyRag.size})
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {topOnlyRag.length === 0 ? (
              <span className="text-[12px] text-[var(--color-text-dim)] italic">(none)</span>
            ) : topOnlyRag.map((w) => (
              <span key={w} className="chip bg-[var(--color-success-subtle)] text-[var(--color-success)] text-[10px] mono">{w}</span>
            ))}
            {onlyRag.size > topOnlyRag.length && (
              <span className="text-[11px] text-[var(--color-text-dim)]">+{onlyRag.size - topOnlyRag.length} more</span>
            )}
          </div>
        </div>

        <div className="p-3 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)]">
          <div className="flex items-center gap-1.5 mb-2">
            <Check size={12} className="text-[var(--color-text-muted)]" />
            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--color-text-muted)]">
              Common ({intersection.size})
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {topCommon.length === 0 ? (
              <span className="text-[12px] text-[var(--color-text-dim)] italic">(none)</span>
            ) : topCommon.map((w) => (
              <span key={w} className="chip bg-[var(--color-surface-3)] text-[var(--color-text-muted)] text-[10px] mono">{w}</span>
            ))}
            {intersection.size > topCommon.length && (
              <span className="text-[11px] text-[var(--color-text-dim)]">+{intersection.size - topCommon.length} more</span>
            )}
          </div>
        </div>

        <div className="p-3 rounded-[var(--radius-btn)] bg-[var(--color-warning-subtle)]/40 border border-[var(--color-warning)]/20">
          <div className="flex items-center gap-1.5 mb-2">
            <Minus size={12} className="text-[var(--color-warning)]" />
            <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--color-warning)]">
              Only in LLM ({onlyLlm.size})
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {topOnlyLlm.length === 0 ? (
              <span className="text-[12px] text-[var(--color-text-dim)] italic">(none)</span>
            ) : topOnlyLlm.map((w) => (
              <span key={w} className="chip bg-[var(--color-warning-subtle)] text-[var(--color-warning)] text-[10px] mono">{w}</span>
            ))}
            {onlyLlm.size > topOnlyLlm.length && (
              <span className="text-[11px] text-[var(--color-text-dim)]">+{onlyLlm.size - topOnlyLlm.length} more</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}


/* ──────────────────── main component ──────────────────── */
function AnswerCard({ query, result, streaming, error, docId, autoHallucination = true, autoBaseline = true, onMetricsReady }) {
  const [showSources, setShowSources] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [showComparison, setShowComparison] = useState(false)
  const [showClaims, setShowClaims] = useState(false)

  // Claim-based hallucination score (primary)
  const [hallu, setHallu] = useState(null) // { loading, error, hallucination_rate, total_claims, supported_claims, unsupported_claims, claims, ... }
  const hasAutoHallu = useRef(false)

  // LLM baseline — used for both the Difference Score card AND the comparison panel.
  // Default to 'no-doc' (plain LLM, no document, no retrieval) — cheap and the cleanest
  // "what would the LLM say on its own" reference for the difference score.
  const [baseline, setBaseline] = useState(null) // { answer, loading, error, mode, meta }
  const [baselineMode, setBaselineMode] = useState('no-doc')
  const hasAutoBaseline = useRef(false)

  const hasReportedMetrics = useRef(false)

  const sources = result?.sources || []
  const citedIndices = useMemo(() => parseCitations(result?.answer || ''), [result?.answer])
  const invalidCitations = useMemo(() => {
    const invalid = []
    citedIndices.forEach(n => { if (n < 1 || n > sources.length) invalid.push(n) })
    return invalid
  }, [citedIndices, sources.length])

  const handleCitationClick = (num) => {
    setShowSources(true)
    setTimeout(() => {
      document.getElementById(`src-${num}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 100)
  }

  const fetchHallucinationScore = async () => {
    if (!result?.answer || hallu?.loading) return
    setHallu({ loading: true })
    try {
      // Send the retrieved chunks so the judge verifies against exactly what grounded the answer.
      const retrieved_chunks = (result.sources || [])
        .map(s => s?.text)
        .filter(Boolean)
      const res = await fetch(`${API}/api/hallucination-score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          answer: result.answer,
          doc_id: docId || '',
          retrieved_chunks,
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.detail || `Hallucination scoring failed (${res.status})`)
      }
      const data = await res.json()
      setHallu({ loading: false, ...data })
    } catch (err) {
      setHallu({ loading: false, error: err.message || 'Hallucination scoring failed' })
    }
  }

  const fetchBaseline = async (mode = baselineMode) => {
    if (!query || baseline?.loading) return
    setBaselineMode(mode)
    setBaseline({ loading: true, mode })
    try {
      const endpoint = mode === 'full-doc' ? '/api/baseline-fulldoc' : '/api/baseline'
      const body = mode === 'full-doc' ? { query, doc_id: docId || '' } : { query }
      const res = await fetch(`${API}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.detail || `Baseline failed (${res.status})`)
      }
      const data = await res.json()
      setBaseline({ loading: false, mode, ...data })
    } catch (err) {
      setBaseline({ loading: false, mode, error: err.message || 'Baseline failed' })
    }
  }

  /* Auto-fetch the CLAIM-BASED hallucination score after the RAG answer completes. */
  useEffect(() => {
    if (!autoHallucination) return
    if (streaming) return
    if (!result || result.is_not_found || !result.answer) return
    if (hasAutoHallu.current) return
    hasAutoHallu.current = true
    fetchHallucinationScore()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming, result?.answer, result?.is_not_found])

  /* Auto-fetch the plain-LLM baseline so the Difference Score card can render.
     Uses 'no-doc' mode (cheap: a few hundred input tokens) rather than 'full-doc'
     (which would send 15k+ tokens of document on every query). */
  useEffect(() => {
    if (!autoBaseline) return
    if (streaming) return
    if (!result || result.is_not_found || !result.answer) return
    if (hasAutoBaseline.current) return
    hasAutoBaseline.current = true
    fetchBaseline('no-doc')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming, result?.answer, result?.is_not_found])

  /* Baseline overlap (optional number in the comparison panel). */
  const similarity = useMemo(() => {
    if (!baseline?.answer || !result?.answer) return null
    return jaccardSimilarity(result.answer, baseline.answer)
  }, [baseline?.answer, result?.answer])

  /* Report metrics to parent once per answer. */
  useEffect(() => {
    if (!onMetricsReady) return
    if (streaming || !result || result.is_not_found) return
    const ready = hallu && !hallu.loading
    if (hasReportedMetrics.current) return
    if (!ready) return
    const grounding = result.grounding
    onMetricsReady({
      query,
      grounding_score: grounding?.score ?? null,
      hallucination_rate: hallu?.hallucination_rate ?? null,       // NEW: claim-based %
      total_claims: hallu?.total_claims ?? null,
      supported_claims: hallu?.supported_claims ?? null,
      unsupported_claims: hallu?.unsupported_claims ?? null,
      // Keep legacy keys for any older DocMetricsPanel reads:
      baseline_hallucination: hallu?.hallucination_rate != null ? hallu.hallucination_rate / 100 : null,
      baseline_mode: 'claim-based',
      latency_ms: result.timings?.total_ms ?? null,
      sources_count: sources.length,
      cited_count: citedIndices.size,
    })
    hasReportedMetrics.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming, result?.answer, hallu?.hallucination_rate, hallu?.loading])

  /* Open the comparison panel → kick off baseline fetch if we don't have one yet.
     Baseline is auto-fetched on answer complete, so this is usually a no-op. */
  const toggleComparison = () => {
    const next = !showComparison
    setShowComparison(next)
    if (next && !baseline) {
      fetchBaseline(baselineMode || 'no-doc')
    }
  }

  /* ── Error state ── */
  if (error) {
    return (
      <div className="card p-5 border-[var(--color-danger)]/30 bg-[var(--color-danger-subtle)]/30">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-[var(--color-danger-subtle)] flex items-center justify-center shrink-0">
            <AlertCircle size={18} className="text-[var(--color-danger)]" />
          </div>
          <div>
            <div className="text-[14px] font-semibold text-[var(--color-text)]">Something went wrong</div>
            <p className="text-[13px] text-[var(--color-text-muted)] mt-1">{error}</p>
          </div>
        </div>
      </div>
    )
  }

  /* ── Skeleton ── */
  if (streaming && (!result || !result.sources?.length)) {
    return (
      <div className="card p-6">
        <div className="flex items-center gap-2 mb-4">
          <Loader2 size={14} className="text-[var(--color-accent)] spin" />
          <span className="text-[13px] font-medium text-[var(--color-accent)]">Searching your documents…</span>
        </div>
        <div className="space-y-2">
          <div className="skeleton h-4 w-full rounded" />
          <div className="skeleton h-4 w-5/6 rounded" />
          <div className="skeleton h-4 w-3/4 rounded" />
        </div>
      </div>
    )
  }

  if (!result) return null

  /* ── Not-found state ── */
  if (result.is_not_found) {
    return (
      <div className="card p-6 border-[var(--color-info)]/30 bg-[var(--color-info-subtle)]/30">
        <div className="flex items-start gap-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-[var(--color-info-subtle)] flex items-center justify-center shrink-0">
            <SearchX size={20} className="text-[var(--color-info)]" />
          </div>
          <div className="flex-1">
            <h3 className="text-[15px] font-semibold text-[var(--color-text)]">Not found in your documents</h3>
            <p className="text-[13px] text-[var(--color-text-muted)] mt-1">
              I searched but couldn't find anything relevant to <span className="italic">"{query}"</span>.
            </p>
          </div>
        </div>
      </div>
    )
  }

  /* ── Normal answer state ── */
  const grounding = result.grounding
  const groundedClaims = grounding?.grounded_claims ?? grounding?.grounded_sentences ?? 0
  const totalClaims = grounding?.total_claims ?? grounding?.total_sentences ?? 0
  const tokenCount = result.tokens_used ? ((result.tokens_used.input_tokens || 0) + (result.tokens_used.output_tokens || 0)) : null
  const cost = result.estimated_cost_usd
  const latency = result.timings?.total_ms

  const rate = hallu?.hallucination_rate
  const hTotal = hallu?.total_claims ?? 0
  const hSupported = hallu?.supported_claims ?? 0
  const hUnsupported = hallu?.unsupported_claims ?? 0
  const claimsList = hallu?.claims || []

  return (
    <div className="space-y-3">
      {/* Answer card */}
      <div className="card p-6 shadow-sm">
        <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {streaming ? (
              <span className="chip bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">
                <PenLine size={11} /> Writing answer…
              </span>
            ) : (
              <>
                <span className="chip bg-[var(--color-success-subtle)] text-[var(--color-success)]">
                  <CheckCircle2 size={11} /> Our RAG Answer
                </span>
                <GroundingMeter score={grounding?.score} grounded={groundedClaims} total={totalClaims} />
                <HallucinationChip
                  rate={rate}
                  totalClaims={hTotal}
                  unsupportedClaims={hUnsupported}
                  loading={hallu?.loading}
                  error={hallu?.error}
                />
              </>
            )}
          </div>
          {result.provider && result.provider !== 'none' && (
            <span className="text-[11px] text-[var(--color-text-dim)] mono">{result.provider}/{result.model}</span>
          )}
        </div>

        {result.rewritten_query && (
          <p className="text-[12px] text-[var(--color-text-dim)] mb-3 italic">
            Interpreted as: "{result.rewritten_query}"
          </p>
        )}

        <div className="text-[15px] text-[var(--color-text)] leading-relaxed">
          <FormattedAnswer text={result.answer} onCitationClick={handleCitationClick} />
          {streaming && result.answer && (
            <span className="inline-block w-2 h-5 bg-[var(--color-accent)] anim-pulse ml-0.5 align-text-bottom rounded-sm" />
          )}
        </div>

        {!streaming && grounding?.score != null && grounding.score < 0.4 && sources.length > 0 && (
          <div className="mt-4 p-3 rounded-[var(--radius-btn)] bg-[var(--color-info-subtle)]/40 border border-[var(--color-info)]/20 text-[13px] text-[var(--color-text-muted)]">
            <div className="flex items-start gap-2">
              <AlertTriangle size={14} className="text-[var(--color-info)] shrink-0 mt-0.5" />
              <div>
                <strong className="text-[var(--color-text)]">Grounding is low.</strong> Some parts of the answer may not be strongly supported by the retrieved passages. Expand <em>Sources</em> below to check, or try increasing Top-K.
              </div>
            </div>
          </div>
        )}

        {!streaming && invalidCitations.length > 0 && (
          <div className="mt-3 p-3 rounded-[var(--radius-btn)] bg-[var(--color-warning-subtle)]/40 border border-[var(--color-warning)]/20 text-[13px] text-[var(--color-text-muted)]">
            <div className="flex items-start gap-2">
              <AlertTriangle size={14} className="text-[var(--color-warning)] shrink-0 mt-0.5" />
              <div>
                Invalid citation{invalidCitations.length > 1 ? 's' : ''}: {invalidCitations.map(n => `[${n}]`).join(', ')} — only {sources.length} source{sources.length !== 1 ? 's' : ''} are available.
              </div>
            </div>
          </div>
        )}

        {/* Actions row */}
        {!streaming && (
          <div className="flex items-center justify-between gap-2 mt-4 pt-4 border-t border-[var(--color-border)] flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <ScoreChip icon={Zap} label="Time" value={latency ? `${(latency / 1000).toFixed(2)}s` : null} tone="bg-[var(--color-surface-3)] text-[var(--color-text-muted)]" />
              <ScoreChip icon={FileText} label="Tokens" value={tokenCount ? tokenCount.toLocaleString() : null} tone="bg-[var(--color-surface-3)] text-[var(--color-text-muted)]" />
              <ScoreChip label="Cost" value={cost != null ? `$${cost < 0.001 ? cost.toFixed(5) : cost.toFixed(3)}` : null} tone="bg-[var(--color-surface-3)] text-[var(--color-text-muted)]" />
              <ScoreChip label="Sources" value={sources.length ? `${citedIndices.size}/${sources.length}` : null} tone="bg-[var(--color-surface-3)] text-[var(--color-text-muted)]" />
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setShowClaims(!showClaims)}
                disabled={!hallu || hallu.loading || hallu.error}
                className="btn-ghost text-[12px] py-1.5 px-2.5 disabled:opacity-40"
                title="Show per-claim verification breakdown"
              >
                <Brain size={13} />
                {showClaims ? 'Hide claims' : 'Show claims'}
              </button>
              <button
                onClick={toggleComparison}
                className="btn-ghost text-[12px] py-1.5 px-2.5"
                title="Compare side-by-side vs non-RAG AI"
              >
                <GitCompare size={13} />
                {showComparison ? 'Hide comparison' : 'Show comparison'}
              </button>
              <CopyBtn text={result.answer} />
              {result.timings && (
                <button
                  onClick={() => setShowDetails(!showDetails)}
                  className="p-1.5 rounded-lg text-[var(--color-text-dim)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-3)] transition-all"
                  title="Show timing details"
                >
                  <Clock size={14} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Timing details */}
        {showDetails && result.timings && (
          <div className="mt-3 p-3 rounded-[var(--radius-btn)] bg-[var(--color-surface-2)] border border-[var(--color-border)] anim-in">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-dim)] mb-2">Pipeline timings</div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12px]">
              {[
                ['Query rewrite', result.timings.rewrite_ms],
                ['Dense search', result.timings.dense_search_ms],
                ['BM25 search', result.timings.bm25_search_ms],
                ['Rerank', result.timings.rerank_ms],
                ['Retrieval total', result.timings.retrieval_total_ms],
                ['Generation', result.timings.generation_ms],
                ['Grounding check', result.timings.grounding_ms],
                ['Total', result.timings.total_ms],
              ].filter(([_, v]) => v != null).map(([label, v]) => (
                <div key={label} className="flex items-center justify-between py-1 border-b border-[var(--color-border)] last:border-0">
                  <span className="text-[var(--color-text-muted)]">{label}</span>
                  <span className="font-semibold mono text-[var(--color-text)]">{v}ms</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Claim-based hallucination panel */}
      {showClaims && hallu && !hallu.loading && !hallu.error && (
        <div className="card p-5 anim-in border-[var(--color-info)]/30">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <h3 className="text-[13px] font-bold text-[var(--color-text)] flex items-center gap-2">
              <Gauge size={14} className="text-[var(--color-info)]" />
              Hallucination Rate — Claim-Based Verification
            </h3>
            <span className="text-[11px] mono text-[var(--color-text-dim)]">
              {hallu.model} · {hallu.latency_ms}ms · {hallu.source_mode === 'retrieved' ? 'vs retrieved chunks' : 'vs full document'}
            </span>
          </div>

          {/* Big score + formula */}
          <div className="mb-4 p-4 rounded-[var(--radius-card)] border-2 border-[var(--color-info)]/20 bg-[var(--color-info-subtle)]/30">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--color-text-muted)]">Hallucination Rate</div>
                <div className="text-[12px] text-[var(--color-text-muted)] mt-0.5">
                  Fraction of atomic claims in the RAG answer that are NOT supported by the source document. Lower = better.
                </div>
              </div>
              <div className="text-right">
                <div className={`text-[36px] font-bold mono leading-none ${
                  rate <= 20 ? 'text-[var(--color-success)]' :
                  rate <= 50 ? 'text-[var(--color-warning)]' : 'text-[var(--color-danger)]'
                }`}>
                  {rate?.toFixed?.(2) ?? rate}%
                </div>
                <div className="text-[10px] text-[var(--color-text-dim)] uppercase font-semibold mt-1">
                  {rate <= 20 ? 'Low' : rate <= 50 ? 'Medium' : 'High'}
                </div>
              </div>
            </div>

            <div className="h-2 bg-[var(--color-surface-3)] rounded-full overflow-hidden mb-3">
              <div
                className={`h-full transition-all ${
                  rate <= 20 ? 'bg-[var(--color-success)]' :
                  rate <= 50 ? 'bg-[var(--color-warning)]' : 'bg-[var(--color-danger)]'
                }`}
                style={{ width: `${Math.min(100, rate || 0)}%` }}
              />
            </div>

            <FormulaStrip unsupported={hUnsupported} total={hTotal} rate={rate} />

            {/* Supported / Unsupported tiles */}
            <div className="grid grid-cols-3 gap-2 mt-3">
              <div className="p-2 rounded-[var(--radius-btn)] bg-[var(--color-surface)] border border-[var(--color-border)] text-center">
                <div className="text-[10px] uppercase font-semibold text-[var(--color-text-dim)]">Total Claims</div>
                <div className="text-[18px] font-bold mono text-[var(--color-text)]">{hTotal}</div>
              </div>
              <div className="p-2 rounded-[var(--radius-btn)] bg-[var(--color-success-subtle)]/50 border border-[var(--color-success)]/30 text-center">
                <div className="text-[10px] uppercase font-semibold text-[var(--color-success)]">Supported</div>
                <div className="text-[18px] font-bold mono text-[var(--color-success)]">{hSupported}</div>
              </div>
              <div className="p-2 rounded-[var(--radius-btn)] bg-[var(--color-danger-subtle)]/50 border border-[var(--color-danger)]/30 text-center">
                <div className="text-[10px] uppercase font-semibold text-[var(--color-danger)]">Unsupported</div>
                <div className="text-[18px] font-bold mono text-[var(--color-danger)]">{hUnsupported}</div>
              </div>
            </div>
          </div>

          {/* Per-claim breakdown */}
          {claimsList.length > 0 ? (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-dim)]">
                Per-claim verification ({claimsList.length})
              </div>
              {claimsList.map((c, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-[var(--radius-btn)] border text-[13px] ${
                    c.supported
                      ? 'bg-[var(--color-success-subtle)]/30 border-[var(--color-success)]/30'
                      : 'bg-[var(--color-danger-subtle)]/30 border-[var(--color-danger)]/30'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {c.supported ? (
                      <CheckCircle2 size={14} className="text-[var(--color-success)] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle size={14} className="text-[var(--color-danger)] shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-[var(--color-text)] leading-snug">{c.claim}</div>
                      {c.evidence && (
                        <div className="mt-1 text-[12px] text-[var(--color-text-muted)] italic border-l-2 border-[var(--color-border)] pl-2">
                          {c.supported ? 'Evidence' : 'Note'}: "{c.evidence}"
                        </div>
                      )}
                    </div>
                    <span className={`chip text-[10px] shrink-0 ${
                      c.supported
                        ? 'bg-[var(--color-success-subtle)] text-[var(--color-success)]'
                        : 'bg-[var(--color-danger-subtle)] text-[var(--color-danger)]'
                    }`}>
                      {c.supported ? 'Supported' : 'Unsupported'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[13px] text-[var(--color-text-muted)] italic text-center py-3">
              No atomic factual claims were extracted (answer was a refusal or non-factual).
            </div>
          )}
        </div>
      )}

      {/* Hallucination loading / error inline */}
      {showClaims && hallu?.loading && (
        <div className="card p-5 anim-in flex items-center gap-2 text-[13px] text-[var(--color-text-muted)]">
          <Loader2 size={14} className="spin text-[var(--color-info)]" />
          Extracting claims and verifying them against the source document…
        </div>
      )}
      {showClaims && hallu?.error && (
        <div className="card p-4 border-[var(--color-danger)]/30 bg-[var(--color-danger-subtle)]/30 text-[13px] text-[var(--color-danger)] flex items-start gap-2">
          <AlertCircle size={14} className="shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Hallucination scoring failed</div>
            <div className="text-[var(--color-text-muted)]">{hallu.error}</div>
          </div>
        </div>
      )}

      {/* ─────────────── Answer Difference Score (auto) ─────────────── */}
      {!streaming && autoBaseline && (
        <DifferenceCard ragAnswer={result?.answer} baseline={baseline} />
      )}

      {/* Baseline comparison panel (optional) */}
      {showComparison && (
        <div className="card p-5 anim-in border-[var(--color-info)]/30">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <h3 className="text-[13px] font-bold text-[var(--color-text)] flex items-center gap-2">
              <GitCompare size={14} className="text-[var(--color-info)]" />
              RAG vs Non-RAG AI Comparison
            </h3>
            <div className="flex items-center gap-1 p-0.5 rounded bg-[var(--color-surface-3)] text-[11px]">
              <button
                onClick={() => { hasAutoBaseline.current = false; fetchBaseline('full-doc') }}
                className={`px-2 py-1 rounded transition-all ${baselineMode === 'full-doc' ? 'bg-[var(--color-surface)] text-[var(--color-text)] font-semibold' : 'text-[var(--color-text-muted)]'}`}
              >
                AI with full doc
              </button>
              <button
                onClick={() => { hasAutoBaseline.current = false; fetchBaseline('no-doc') }}
                className={`px-2 py-1 rounded transition-all ${baselineMode === 'no-doc' ? 'bg-[var(--color-surface)] text-[var(--color-text)] font-semibold' : 'text-[var(--color-text-muted)]'}`}
              >
                AI with no doc
              </button>
            </div>
          </div>

          {!baseline ? (
            <div className="text-[13px] text-[var(--color-text-muted)] italic text-center py-3">
              Click one of the buttons above to fetch a baseline for side-by-side comparison.
            </div>
          ) : baseline.loading ? (
            <div className="flex items-center gap-2 text-[13px] text-[var(--color-text-muted)] py-4">
              <Loader2 size={14} className="spin text-[var(--color-info)]" />
              Asking non-RAG AI the same question{baselineMode === 'full-doc' ? ' with the full document…' : ' without any document…'}
            </div>
          ) : baseline.error ? (
            <div className="flex items-start gap-2 p-3 rounded-[var(--radius-btn)] bg-[var(--color-danger-subtle)] text-[var(--color-danger)] text-[13px]">
              <AlertCircle size={14} /> {baseline.error}
            </div>
          ) : (
            <>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="p-3 rounded-[var(--radius-btn)] bg-[var(--color-success-subtle)]/40 border border-[var(--color-success)]/20">
                  <div className="flex items-center gap-1.5 mb-2">
                    <Shield size={12} className="text-[var(--color-success)]" />
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--color-success)]">Our RAG (grounded)</span>
                  </div>
                  <p className="text-[13px] text-[var(--color-text)] leading-relaxed whitespace-pre-wrap">
                    {result.answer}
                  </p>
                </div>
                <div className="p-3 rounded-[var(--radius-btn)] bg-[var(--color-warning-subtle)]/40 border border-[var(--color-warning)]/20">
                  <div className="flex items-center gap-1.5 mb-2">
                    <Sparkles size={12} className="text-[var(--color-warning)]" />
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--color-warning)]">
                      {baselineMode === 'full-doc' ? 'AI with full doc (no RAG)' : 'AI with no doc'}
                    </span>
                    {baseline.doc_truncated && (
                      <span className="chip bg-[var(--color-warning-subtle)] text-[var(--color-warning)] text-[9px]" title="Doc was truncated to fit the LLM context">truncated</span>
                    )}
                  </div>
                  <p className="text-[13px] text-[var(--color-text)] leading-relaxed whitespace-pre-wrap">
                    {baseline.answer}
                  </p>
                </div>
              </div>

              <div className="mt-3 text-[11px] text-[var(--color-text-dim)] mono text-center">
                Baseline: {baseline.latency_ms}ms
                {baseline.input_tokens ? ` · ${baseline.input_tokens.toLocaleString()} in tokens` : ''}
                {baseline.doc_chars_used ? ` · ${baseline.doc_chars_used.toLocaleString()} doc chars` : ''}
                {similarity != null && (
                  <> · Answer overlap: <span className="font-semibold">{(similarity * 100).toFixed(0)}%</span></>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Sources (collapsible) */}
      {!streaming && sources.length > 0 && (
        <div>
          <button
            onClick={() => setShowSources(!showSources)}
            className="flex items-center gap-2 text-[13px] font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-all"
          >
            <ChevronDown size={14} className={`transition-transform ${showSources ? 'rotate-180' : ''}`} />
            <span>Sources</span>
            <span className="chip bg-[var(--color-surface-3)] text-[var(--color-text-muted)]">{sources.length}</span>
            {citedIndices.size > 0 && (
              <span className="chip bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">
                {citedIndices.size} cited
              </span>
            )}
          </button>
          {showSources && (
            <div className="mt-3 space-y-2 anim-in">
              {sources.map((src, i) => (
                <SourceCard key={src.chunk_id || i} source={src} index={i} isCited={citedIndices.has(i + 1)} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default AnswerCard
