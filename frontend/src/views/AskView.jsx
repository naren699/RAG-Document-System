import { useState, useRef, useEffect, useMemo } from 'react'
import { Send, Square, FileText, Sparkles, Loader2, ArrowUp, X, ChevronDown, Filter } from 'lucide-react'
import AnswerCard from '../components/AnswerCard'

const API = 'http://localhost:8000'

const SUGGESTIONS = [
  'Summarize this document',
  'What are the key points?',
  'What is this document about?',
  'List the main topics covered',
]

function AskView({ documents, selectedDocId, onSelectDoc, onToast, onGoToDocuments }) {
  const [query, setQuery] = useState('')
  const [messages, setMessages] = useState([]) // [{ role, content, result?, query?, metrics? }]
  const [isStreaming, setIsStreaming] = useState(false)
  const [error, setError] = useState(null)
  const [topK, setTopK] = useState(5)
  const [showSettings, setShowSettings] = useState(false)
  const abortRef = useRef(null)
  const scrollRef = useRef(null)
  const textareaRef = useRef(null)

  const hasDocuments = documents.length > 0
  const selectedDoc = useMemo(() => documents.find(d => d.doc_id === selectedDocId), [documents, selectedDocId])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, isStreaming])

  const handleStop = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setIsStreaming(false)
  }

  const handleSearch = async (q) => {
    const text = (q ?? query).trim()
    if (!text || isStreaming) return
    setQuery('')
    setError(null)

    const activeQuery = text
    // Push user message immediately
    setMessages(prev => [...prev, { role: 'user', content: activeQuery }])
    // Push placeholder assistant message
    setMessages(prev => [...prev, { role: 'assistant', query: activeQuery, result: null, streaming: true }])
    setIsStreaming(true)

    const controller = new AbortController()
    abortRef.current = controller
    const timeoutId = setTimeout(() => controller.abort(), 120_000)

    try {
      const res = await fetch(`${API}/api/query/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: activeQuery,
          k: topK,
          method: 'hybrid',
          doc_id: selectedDocId,
          mask_pii: true,
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({ detail: 'Query failed' }))
        throw new Error(data.detail || 'Query failed')
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let answerSoFar = ''
      let sources = []
      let finalResult = null
      let rewrittenQuery = null

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        let eventType = null
        for (const line of lines) {
          if (line.startsWith('event: ')) {
            eventType = line.slice(7).trim()
          } else if (line.startsWith('data: ') && eventType) {
            try {
              const data = JSON.parse(line.slice(6))
              if (eventType === 'rewritten_query') rewrittenQuery = data
              else if (eventType === 'sources') {
                sources = data
                setMessages(prev => {
                  const copy = [...prev]
                  copy[copy.length - 1] = {
                    ...copy[copy.length - 1],
                    result: { answer: '', sources: data, is_not_found: false },
                  }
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
              } else if (eventType === 'done') {
                finalResult = data
              } else if (eventType === 'error') {
                throw new Error(data.error || 'Streaming error')
              }
            } catch (e) {
              if (eventType === 'error') throw e
            }
            eventType = null
          }
        }
      }

      const finalAnswer = finalResult?.answer || answerSoFar
      setMessages(prev => {
        const copy = [...prev]
        copy[copy.length - 1] = {
          role: 'assistant',
          query: activeQuery,
          streaming: false,
          result: {
            answer: finalAnswer,
            sources,
            is_not_found: finalResult?.is_not_found || false,
            provider: finalResult?.provider,
            model: finalResult?.model,
            tokens_used: finalResult?.tokens_used,
            grounding: finalResult?.grounding,
            timings: finalResult?.timings,
            estimated_cost_usd: finalResult?.estimated_cost_usd,
            rewritten_query: rewrittenQuery,
          },
        }
        return copy
      })
    } catch (err) {
      const msg = err.name === 'AbortError'
        ? 'Query stopped'
        : err.message.includes('fetch')
          ? 'Cannot reach backend. Is it running on port 8000?'
          : (err.message || 'Something went wrong')
      setError(msg)
      setMessages(prev => {
        const copy = [...prev]
        copy[copy.length - 1] = {
          role: 'assistant',
          query: activeQuery,
          streaming: false,
          error: msg,
        }
        return copy
      })
    } finally {
      clearTimeout(timeoutId)
      setIsStreaming(false)
      abortRef.current = null
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSearch()
    }
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* ── Top bar ── */}
      <div className="px-10 pt-6 pb-4 border-b border-[var(--color-border)] flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-bold text-[var(--color-text)]">Ask</h1>
          <p className="text-[13px] text-[var(--color-text-muted)] mt-1 truncate">
            {selectedDoc
              ? <>Filtering to <span className="font-medium text-[var(--color-accent)]">{selectedDoc.doc_id}</span></>
              : hasDocuments
                ? 'Searching across all documents'
                : 'Upload a document first to start asking questions'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {documents.length > 0 && (
            <div className="relative">
              <button
                onClick={() => setShowSettings(!showSettings)}
                className="btn-outline text-[13px]"
              >
                <Filter size={14} />
                {selectedDoc ? '1 doc' : 'All docs'}
                <span className="chip bg-[var(--color-surface-3)] text-[var(--color-text-muted)] text-[10px] ml-1">k={topK}</span>
                <ChevronDown size={13} className={`transition-transform ${showSettings ? 'rotate-180' : ''}`} />
              </button>
              {showSettings && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowSettings(false)} />
                  <div className="absolute right-0 top-full mt-2 w-72 card shadow-lg p-4 z-20 anim-in">
                    <div className="mb-3">
                      <div className="text-[11px] font-semibold text-[var(--color-text-dim)] uppercase tracking-wide mb-2">Filter by document</div>
                      <select
                        value={selectedDocId || ''}
                        onChange={(e) => onSelectDoc(e.target.value || null)}
                        className="w-full text-[13px] px-3 py-2 rounded-[var(--radius-input)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
                      >
                        <option value="">All documents</option>
                        {documents.map(d => <option key={d.doc_id} value={d.doc_id}>{d.doc_id}</option>)}
                      </select>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold text-[var(--color-text-dim)] uppercase tracking-wide mb-2">Top-K chunks to retrieve</div>
                      <div className="flex items-center gap-3">
                        <input
                          type="range"
                          min="1"
                          max="20"
                          value={topK}
                          onChange={(e) => setTopK(parseInt(e.target.value))}
                          className="flex-1 accent-[var(--color-accent)]"
                        />
                        <span className="text-[14px] font-semibold text-[var(--color-text)] w-6 text-center">{topK}</span>
                      </div>
                      <p className="text-[11px] text-[var(--color-text-dim)] mt-2">More chunks = more context but slower response.</p>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Messages area ── */}
      <div ref={scrollRef} className="flex-1 scroll-y">
        <div className="max-w-3xl mx-auto px-6 py-8 space-y-6">
          {!hasDocuments ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="w-16 h-16 rounded-full bg-[var(--color-accent-subtle)] flex items-center justify-center mb-4">
                <FileText size={28} className="text-[var(--color-accent)]" />
              </div>
              <h2 className="text-[18px] font-semibold text-[var(--color-text)] mb-2">No documents to ask about</h2>
              <p className="text-[14px] text-[var(--color-text-muted)] mb-6 max-w-sm">
                Upload a PDF first — then you can ask any question and get grounded answers with citations.
              </p>
              <button onClick={onGoToDocuments} className="btn-primary">
                <ArrowUp size={16} /> Go upload a document
              </button>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="w-14 h-14 rounded-2xl brand-gradient flex items-center justify-center mb-4 shadow-lg">
                <Sparkles size={24} className="text-white" />
              </div>
              <h2 className="text-[20px] font-bold text-[var(--color-text)] mb-2">Ask anything about your documents</h2>
              <p className="text-[14px] text-[var(--color-text-muted)] mb-8 max-w-md">
                The system will retrieve relevant chunks, cite its sources, and show you a grounding score for every answer.
              </p>
              <div className="grid gap-2 w-full max-w-xl">
                {SUGGESTIONS.map(s => (
                  <button
                    key={s}
                    onClick={() => handleSearch(s)}
                    className="group text-left px-4 py-3 rounded-[var(--radius-btn)] border border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-accent)] hover:bg-[var(--color-accent-subtle)] transition-all text-[14px] text-[var(--color-text)] flex items-center gap-3"
                  >
                    <Sparkles size={14} className="text-[var(--color-accent)] shrink-0" />
                    <span className="flex-1">{s}</span>
                    <ArrowUp size={14} className="rotate-90 text-[var(--color-text-dim)] group-hover:text-[var(--color-accent)]" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, i) => (
              <div key={i} className="anim-in">
                {msg.role === 'user' ? (
                  <div className="flex justify-end">
                    <div className="max-w-[80%] px-4 py-2.5 rounded-2xl rounded-br-sm chat-user text-[14px]">
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <AnswerCard
                    query={msg.query}
                    result={msg.result}
                    streaming={msg.streaming}
                    error={msg.error}
                  />
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Input bar ── */}
      <div className="px-6 py-4 border-t border-[var(--color-border)] bg-[var(--color-surface)] theme-tx">
        <div className="max-w-3xl mx-auto">
          {error && (
            <div className="mb-3 flex items-center justify-between gap-2 px-3 py-2 rounded-[var(--radius-btn)] bg-[var(--color-danger-subtle)] text-[var(--color-danger)] border border-[var(--color-danger)]/20 text-[13px]">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="hover:opacity-70"><X size={14} /></button>
            </div>
          )}
          <div className={`flex items-end gap-2 rounded-2xl border transition-all ${
            hasDocuments
              ? 'border-[var(--color-border)] bg-[var(--color-surface-2)] focus-within:border-[var(--color-accent)] focus-within:shadow-[var(--shadow-glow)]'
              : 'border-[var(--color-border)] bg-[var(--color-surface-3)] opacity-60'
          }`}>
            <textarea
              ref={textareaRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!hasDocuments || isStreaming}
              placeholder={hasDocuments ? 'Ask a question about your documents…' : 'Upload a document first'}
              rows={1}
              className="flex-1 bg-transparent px-4 py-3 text-[14px] text-[var(--color-text)] placeholder:text-[var(--color-text-dim)] resize-none outline-none max-h-32"
              style={{ minHeight: '44px' }}
            />
            {isStreaming ? (
              <button onClick={handleStop} className="m-1.5 p-2.5 rounded-xl bg-[var(--color-danger)] text-white hover:opacity-90 transition-all" title="Stop">
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                onClick={() => handleSearch()}
                disabled={!hasDocuments || !query.trim()}
                className="m-1.5 p-2.5 rounded-xl bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                title="Send"
              >
                <Send size={14} />
              </button>
            )}
          </div>
          <p className="text-[11px] text-[var(--color-text-dim)] mt-2 text-center">
            Press <kbd className="px-1.5 py-0.5 rounded bg-[var(--color-surface-3)] text-[var(--color-text-muted)] font-mono text-[10px]">Enter</kbd> to send, <kbd className="px-1.5 py-0.5 rounded bg-[var(--color-surface-3)] text-[var(--color-text-muted)] font-mono text-[10px]">Shift+Enter</kbd> for new line
          </p>
        </div>
      </div>
    </div>
  )
}

export default AskView
