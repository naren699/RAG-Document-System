import { useState, useEffect, useCallback } from 'react'
import { Play, Loader2, CheckCircle2, XCircle, Target, Shield, Zap, Search, FileText, BarChart3, Users, Ban, RefreshCw, Download, ArrowRight, AlertCircle } from 'lucide-react'

const API = 'http://localhost:8000'

const METRIC_META = {
  accuracy: { icon: Target, label: 'Accuracy', desc: 'Correct answers / total (treats correct refusals as correct)' },
  faithfulness: { icon: Shield, label: 'Faithfulness', desc: 'Supported claims / total claims' },
  answer_relevance: { icon: CheckCircle2, label: 'Answer Relevance', desc: 'Judged relevant answers / total answers' },
  context_relevance: { icon: Search, label: 'Context Relevance', desc: 'Avg relevant chunks / retrieved chunks' },
  human_agreement_accuracy: { icon: Users, label: 'Human Agreement', desc: 'Matching verdicts between human & judge' },
  retrieval_precision_at_k: { icon: BarChart3, label: 'Retrieval Precision@k', desc: '|retrieved ∩ gold| / k' },
  retrieval_recall_at_k: { icon: BarChart3, label: 'Retrieval Recall@k', desc: '|retrieved ∩ gold| / |gold|' },
  refusal_precision: { icon: Ban, label: 'Refusal Precision', desc: 'Correct refusals / total refusals' },
  refusal_recall: { icon: Ban, label: 'Refusal Recall', desc: 'Correct refusals / unanswerable' },
  token_f1: { icon: FileText, label: 'Token F1', desc: '2PR/(P+R) on normalized tokens' },
  exact_match: { icon: FileText, label: 'Exact Match', desc: '1 if normalized prediction == gold' },
}

function formatMetricValue(v, key) {
  if (v == null) return '—'
  if (typeof v !== 'number') return String(v)
  if (['latency_ms', 'avg_latency_ms'].includes(key)) return `${v}ms`
  if (v >= 0 && v <= 1) return `${(v * 100).toFixed(1)}%`
  return v.toFixed(2)
}

function MetricTile({ keyName, meta, value, n, target }) {
  const Icon = meta?.icon || BarChart3
  const label = meta?.label || keyName
  const desc = meta?.desc

  const hasValue = value != null
  const pct = hasValue && value >= 0 && value <= 1 ? Math.round(value * 100) : null

  let tone = 'text-[var(--color-text)]'
  if (pct != null) {
    if (pct >= 70) tone = 'text-[var(--color-success)]'
    else if (pct >= 40) tone = 'text-[var(--color-warning)]'
    else tone = 'text-[var(--color-danger)]'
  }

  return (
    <div className="card p-5 theme-tx card-hoverable">
      <div className="flex items-start justify-between mb-3">
        <div className="w-9 h-9 rounded-[var(--radius-btn)] bg-[var(--color-accent-subtle)] flex items-center justify-center">
          <Icon size={17} className="text-[var(--color-accent)]" />
        </div>
        {n != null && <span className="text-[11px] text-[var(--color-text-dim)] mono">n={n}</span>}
      </div>
      <div className="text-[12px] text-[var(--color-text-muted)] font-medium">{label}</div>
      <div className={`text-[26px] font-bold mt-1 mono ${tone}`}>
        {hasValue ? formatMetricValue(value, keyName) : '—'}
      </div>
      {target != null && (
        <div className="text-[11px] text-[var(--color-text-dim)] mt-1 mono">
          target: {formatMetricValue(target, keyName)}
        </div>
      )}
      {desc && <div className="text-[11px] text-[var(--color-text-dim)] mt-2 leading-snug">{desc}</div>}
    </div>
  )
}

function StatSummary({ label, value, tone = 'default' }) {
  const tones = {
    default: 'text-[var(--color-text)]',
    success: 'text-[var(--color-success)]',
    warning: 'text-[var(--color-warning)]',
    danger: 'text-[var(--color-danger)]',
    accent: 'text-[var(--color-accent)]',
  }
  return (
    <div className="flex-1 text-center">
      <div className="text-[11px] uppercase tracking-wide text-[var(--color-text-dim)] font-semibold">{label}</div>
      <div className={`text-[28px] font-bold mono mt-1 ${tones[tone]}`}>{value}</div>
    </div>
  )
}

function EvaluateView({ documents, onToast, onGoToDocuments }) {
  const [mode, setMode] = useState('quick') // 'quick' | 'full'

  // Quick eval state
  const [quickRunning, setQuickRunning] = useState(false)
  const [quickResults, setQuickResults] = useState(null)
  const [quickError, setQuickError] = useState(null)

  // Full eval state
  const [runs, setRuns] = useState([])
  const [selectedRunId, setSelectedRunId] = useState(null)
  const [metrics, setMetrics] = useState(null)
  const [loadingMetrics, setLoadingMetrics] = useState(false)
  const [startingRun, setStartingRun] = useState(false)

  const hasDocuments = documents.length > 0

  const fetchRuns = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/eval/runs`)
      if (res.ok) {
        const data = await res.json()
        setRuns(data.runs || [])
      }
    } catch { setRuns([]) }
  }, [])

  const loadMetrics = useCallback(async (runId) => {
    if (!runId) return
    setLoadingMetrics(true)
    setMetrics(null)
    try {
      const res = await fetch(`${API}/api/eval/runs/${runId}/metrics`)
      if (res.ok) setMetrics(await res.json())
    } catch {}
    setLoadingMetrics(false)
  }, [])

  useEffect(() => { fetchRuns() }, [fetchRuns])

  useEffect(() => {
    if (runs.length > 0 && !selectedRunId) {
      const latest = runs.find(r => r.status === 'completed') || runs[0]
      setSelectedRunId(latest.run_id)
      loadMetrics(latest.run_id)
    }
  }, [runs, selectedRunId, loadMetrics])

  const handleQuickEval = async () => {
    if (!hasDocuments) {
      onToast('Upload a document first', 'error')
      return
    }
    setQuickRunning(true)
    setQuickError(null)
    setQuickResults(null)
    try {
      const res = await fetch(`${API}/api/eval/quick`, { method: 'POST' })
      if (!res.ok) throw new Error(`Quick eval failed (${res.status})`)
      const data = await res.json()
      setQuickResults(data)
      onToast(`Quick eval: ${data.passed}/${data.total} passed`, data.passed === data.total ? 'success' : 'info')
    } catch (err) {
      setQuickError(err.message)
      onToast(err.message, 'error')
    } finally {
      setQuickRunning(false)
    }
  }

  const handleStartFullRun = async () => {
    if (!hasDocuments) { onToast('Upload a document first', 'error'); return }
    setStartingRun(true)
    try {
      const res = await fetch(`${API}/api/eval/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ k: 5, method: 'hybrid' }),
      })
      if (!res.ok) throw new Error('Could not start run')
      const data = await res.json()
      onToast(`Started run ${data.run_id}`, 'success')
      setTimeout(fetchRuns, 1000)
    } catch (err) {
      onToast(err.message, 'error')
    } finally {
      setStartingRun(false)
    }
  }

  return (
    <div className="flex-1 overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-10 pt-8 pb-6 border-b border-[var(--color-border)]">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-[22px] font-bold text-[var(--color-text)]">Evaluate</h1>
            <p className="text-[13px] text-[var(--color-text-muted)] mt-1">
              Measure answer quality with faithfulness, accuracy, retrieval, and refusal metrics.
            </p>
          </div>
          <div className="flex gap-1 p-1 rounded-[var(--radius-btn)] bg-[var(--color-surface-3)]">
            <button
              onClick={() => setMode('quick')}
              className={`px-4 py-1.5 text-[13px] font-medium rounded-md transition-all ${
                mode === 'quick' ? 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm' : 'text-[var(--color-text-muted)]'
              }`}
            >
              Quick (7 tests)
            </button>
            <button
              onClick={() => setMode('full')}
              className={`px-4 py-1.5 text-[13px] font-medium rounded-md transition-all ${
                mode === 'full' ? 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm' : 'text-[var(--color-text-muted)]'
              }`}
            >
              Full Eval Run
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 scroll-y px-10 py-8">
        {!hasDocuments ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="w-16 h-16 rounded-full bg-[var(--color-accent-subtle)] flex items-center justify-center mb-4">
              <FileText size={28} className="text-[var(--color-accent)]" />
            </div>
            <h2 className="text-[18px] font-semibold text-[var(--color-text)] mb-2">No documents to evaluate</h2>
            <p className="text-[14px] text-[var(--color-text-muted)] mb-6 max-w-sm">
              The evaluation runs queries against your documents. Upload one first.
            </p>
            <button onClick={onGoToDocuments} className="btn-primary">
              Go to Documents <ArrowRight size={16} />
            </button>
          </div>
        ) : mode === 'quick' ? (
          /* ───── Quick eval ───── */
          <div>
            <section className="card p-6 mb-6">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--color-text)]">Quick evaluation</h2>
                  <p className="text-[13px] text-[var(--color-text-muted)] mt-1 max-w-xl">
                    Runs 7 test questions through your pipeline — some that should be answerable from the docs, some that should be refused. Instant results, no setup needed.
                  </p>
                </div>
                <button
                  onClick={handleQuickEval}
                  disabled={quickRunning}
                  className="btn-primary"
                >
                  {quickRunning ? <><Loader2 size={15} className="spin" /> Running…</> : <><Play size={15} /> Run Quick Eval</>}
                </button>
              </div>

              {quickError && (
                <div className="mt-4 flex items-start gap-2 p-3 rounded-[var(--radius-btn)] bg-[var(--color-danger-subtle)] text-[var(--color-danger)] border border-[var(--color-danger)]/20 text-[13px]">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" />
                  <span>{quickError}</span>
                </div>
              )}
            </section>

            {quickResults && (
              <section className="space-y-6 anim-in">
                {/* Summary */}
                <div className="card p-6">
                  <div className="flex gap-4 flex-wrap">
                    <StatSummary
                      label="Passed"
                      value={`${quickResults.passed}/${quickResults.total}`}
                      tone={quickResults.passed === quickResults.total ? 'success' : quickResults.passed > quickResults.total / 2 ? 'warning' : 'danger'}
                    />
                    <StatSummary label="Pass rate" value={`${quickResults.pass_rate}%`} tone="accent" />
                    <StatSummary label="Faithfulness" value={`${(quickResults.avg_faithfulness * 100).toFixed(0)}%`} />
                    <StatSummary label="Recall@k" value={`${(quickResults.recall_at_k * 100).toFixed(0)}%`} />
                    <StatSummary label="Avg latency" value={`${(quickResults.avg_latency_ms / 1000).toFixed(1)}s`} />
                  </div>
                </div>

                {/* Per-question results */}
                <div className="card overflow-hidden">
                  <div className="px-6 py-4 border-b border-[var(--color-border)]">
                    <h3 className="text-[14px] font-semibold text-[var(--color-text)]">Per-question results</h3>
                  </div>
                  <div className="divide-y divide-[var(--color-border)]">
                    {quickResults.results.map((r, i) => (
                      <div key={i} className="px-6 py-4 hover:bg-[var(--color-surface-2)] transition-all">
                        <div className="flex items-start gap-3">
                          <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                            r.passed ? 'bg-[var(--color-success-subtle)]' : 'bg-[var(--color-danger-subtle)]'
                          }`}>
                            {r.passed
                              ? <CheckCircle2 size={14} className="text-[var(--color-success)]" />
                              : <XCircle size={14} className="text-[var(--color-danger)]" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[13px] font-medium text-[var(--color-text)]">{r.query}</span>
                              <span className={`chip ${r.should_find ? 'bg-[var(--color-info-subtle)] text-[var(--color-info)]' : 'bg-[var(--color-surface-3)] text-[var(--color-text-muted)]'}`}>
                                {r.should_find ? 'should answer' : 'should refuse'}
                              </span>
                            </div>
                            {r.answer_snippet && (
                              <p className="text-[12px] text-[var(--color-text-muted)] mt-1 line-clamp-2">{r.answer_snippet}</p>
                            )}
                            <div className="flex items-center gap-3 mt-2 flex-wrap text-[11px] text-[var(--color-text-dim)] mono">
                              {r.faithfulness != null && <span>faith {(r.faithfulness * 100).toFixed(0)}%</span>}
                              {r.latency_ms != null && <span>{r.latency_ms}ms</span>}
                              {r.num_chunks != null && <span>{r.num_chunks} chunks</span>}
                              {r.top_score != null && <span>top {r.top_score.toFixed(2)}</span>}
                              {r.error && <span className="text-[var(--color-danger)]">{r.error}</span>}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </div>
        ) : (
          /* ───── Full Eval Run ───── */
          <div>
            <section className="card p-6 mb-6">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--color-text)]">Full evaluation run</h2>
                  <p className="text-[13px] text-[var(--color-text-muted)] mt-1 max-w-xl">
                    Runs the full test dataset through the pipeline in the background. Computes all 11 metrics: accuracy, faithfulness, answer/context relevance, retrieval precision/recall, refusal metrics, token F1, exact match.
                  </p>
                </div>
                <div className="flex gap-2 flex-wrap">
                  <button onClick={fetchRuns} className="btn-outline" title="Refresh runs">
                    <RefreshCw size={14} /> Refresh
                  </button>
                  <button onClick={handleStartFullRun} disabled={startingRun} className="btn-primary">
                    {startingRun ? <><Loader2 size={15} className="spin" /> Starting…</> : <><Play size={15} /> Start Run</>}
                  </button>
                </div>
              </div>
            </section>

            {runs.length > 0 && (
              <section className="card p-4 mb-6">
                <div className="flex items-center gap-3">
                  <span className="text-[12px] font-semibold text-[var(--color-text-dim)] uppercase tracking-wide">Run</span>
                  <select
                    value={selectedRunId || ''}
                    onChange={(e) => { setSelectedRunId(e.target.value); loadMetrics(e.target.value) }}
                    className="flex-1 text-[13px] px-3 py-2 rounded-[var(--radius-input)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)] mono"
                  >
                    {runs.map(r => (
                      <option key={r.run_id} value={r.run_id}>
                        {r.run_id} — {r.status}
                      </option>
                    ))}
                  </select>
                  {selectedRunId && (
                    <a
                      href={`${API}/api/eval/runs/${selectedRunId}/export/csv`}
                      download
                      className="btn-outline text-[13px]"
                    >
                      <Download size={14} /> CSV
                    </a>
                  )}
                </div>
              </section>
            )}

            {loadingMetrics ? (
              <div className="text-center py-20">
                <Loader2 size={24} className="text-[var(--color-accent)] spin mx-auto mb-3" />
                <p className="text-[14px] text-[var(--color-text-muted)]">Loading metrics…</p>
              </div>
            ) : metrics?.metrics?.length > 0 ? (
              <section className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 anim-in">
                {metrics.metrics.map(m => (
                  <MetricTile
                    key={m.key}
                    keyName={m.key}
                    meta={METRIC_META[m.key]}
                    value={m.measured}
                    n={m.n}
                    target={m.target}
                  />
                ))}
              </section>
            ) : runs.length === 0 ? (
              <div className="text-center py-20">
                <BarChart3 size={32} className="text-[var(--color-text-dim)] mx-auto mb-3" />
                <p className="text-[14px] text-[var(--color-text-muted)]">
                  No runs yet. Click <strong>Start Run</strong> to kick off your first full evaluation.
                </p>
              </div>
            ) : (
              <div className="text-center py-20">
                <p className="text-[14px] text-[var(--color-text-muted)]">
                  No metrics yet for this run — it may still be running or may need to be re-computed.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default EvaluateView
