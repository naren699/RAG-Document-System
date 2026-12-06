import { useState, useRef, useCallback } from 'react'
import { Upload, FileText, Trash2, Loader2, CheckCircle2, AlertCircle, File, ArrowRight, X } from 'lucide-react'

const API = 'http://localhost:8000'

function formatBytes(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(ts) {
  if (!ts) return ''
  try {
    const d = new Date(ts * 1000)
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  } catch { return '' }
}

function DocumentsView({ documents, onDocumentsChange, selectedDocId, onSelectDoc, onToast, onSwitchToAsk }) {
  const [isDragging, setIsDragging] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadingFile, setUploadingFile] = useState(null)
  const [uploadError, setUploadError] = useState(null)
  const [deleteConfirm, setDeleteConfirm] = useState(null)
  const fileInputRef = useRef(null)

  const uploadFile = useCallback(async (file) => {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setUploadError('Only PDF files are supported')
      setTimeout(() => setUploadError(null), 4000)
      return
    }

    setIsUploading(true)
    setUploadProgress(0)
    setUploadingFile(file)
    setUploadError(null)

    const formData = new FormData()
    formData.append('file', file)

    try {
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('POST', `${API}/api/ingest`)
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) setUploadProgress(Math.round((e.loaded / e.total) * 100))
        }
        xhr.onload = () => {
          try {
            const json = JSON.parse(xhr.responseText)
            if (xhr.status >= 200 && xhr.status < 300) resolve(json)
            else reject(new Error(json.detail || 'Upload failed'))
          } catch { reject(new Error('Invalid response from server')) }
        }
        xhr.onerror = () => reject(new Error('Cannot reach backend. Is it running on port 8000?'))
        xhr.send(formData)
      }).then(data => {
        onToast(`Uploaded "${file.name}" — ${data.chunks_count} chunks from ${data.total_pages} pages`, 'success')
        onDocumentsChange()
      })
    } catch (err) {
      setUploadError(err.message)
      onToast(err.message, 'error')
    } finally {
      setIsUploading(false)
      setUploadingFile(null)
      setUploadProgress(0)
    }
  }, [onDocumentsChange, onToast])

  const handleDrop = (e) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) uploadFile(file)
  }

  const handleDelete = async (docId) => {
    try {
      const res = await fetch(`${API}/api/documents/${encodeURIComponent(docId)}`, { method: 'DELETE' })
      if (res.ok) {
        onToast('Document deleted', 'success')
        onDocumentsChange()
        if (selectedDocId === docId) onSelectDoc(null)
      } else {
        onToast('Failed to delete document', 'error')
      }
    } catch { onToast('Failed to delete document', 'error') }
    setDeleteConfirm(null)
  }

  return (
    <div className="flex-1 overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-10 pt-8 pb-6 border-b border-[var(--color-border)]">
        <h1 className="text-[22px] font-bold text-[var(--color-text)]">Documents</h1>
        <p className="text-[13px] text-[var(--color-text-muted)] mt-1">
          Upload PDFs to build your knowledge base. The system will extract text, images, and tables automatically.
        </p>
      </div>

      {/* Content */}
      <div className="flex-1 scroll-y px-10 py-8">
        {/* ── Upload Zone ── */}
        <section className="mb-10">
          <label
            htmlFor="file-upload-input"
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`block relative rounded-[var(--radius-card)] border-2 border-dashed transition-all cursor-pointer ${
              isDragging
                ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)] scale-[1.01]'
                : isUploading
                ? 'border-[var(--color-accent)] bg-[var(--color-accent-subtle)]'
                : 'border-[var(--color-border-strong)] bg-[var(--color-surface)] hover:border-[var(--color-accent)] hover:bg-[var(--color-accent-subtle)]'
            }`}
          >
            <input
              ref={fileInputRef}
              id="file-upload-input"
              type="file"
              accept=".pdf"
              className="hidden"
              onChange={(e) => uploadFile(e.target.files[0])}
              disabled={isUploading}
            />
            <div className="px-10 py-14 flex flex-col items-center text-center">
              {isUploading ? (
                <>
                  <div className="w-14 h-14 rounded-full bg-[var(--color-accent-soft)] flex items-center justify-center mb-4">
                    <Loader2 size={26} className="text-[var(--color-accent)] spin" />
                  </div>
                  <div className="text-[16px] font-semibold text-[var(--color-text)] mb-1">
                    Uploading {uploadingFile?.name}
                  </div>
                  <div className="text-[13px] text-[var(--color-text-muted)] mb-4">
                    {uploadProgress}% — processing PDF, extracting text, building index…
                  </div>
                  <div className="w-full max-w-md h-2 bg-[var(--color-surface-3)] rounded-full overflow-hidden">
                    <div
                      className="h-full brand-gradient transition-all duration-300"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className={`w-14 h-14 rounded-full flex items-center justify-center mb-4 transition-colors ${
                    isDragging ? 'brand-gradient' : 'bg-[var(--color-accent-subtle)]'
                  }`}>
                    <Upload size={24} className={isDragging ? 'text-white' : 'text-[var(--color-accent)]'} />
                  </div>
                  <div className="text-[16px] font-semibold text-[var(--color-text)] mb-1">
                    {isDragging ? 'Drop your PDF here' : 'Drop a PDF here, or click to browse'}
                  </div>
                  <div className="text-[13px] text-[var(--color-text-muted)]">
                    Supports PDFs with text, scanned pages, and images
                  </div>
                </>
              )}
            </div>
          </label>

          {uploadError && (
            <div className="mt-3 flex items-center gap-2 px-4 py-2.5 rounded-[var(--radius-btn)] bg-[var(--color-danger-subtle)] text-[var(--color-danger)] border border-[var(--color-danger)]/20 text-[13px]">
              <AlertCircle size={14} />
              <span>{uploadError}</span>
            </div>
          )}
        </section>

        {/* ── Document list ── */}
        {documents.length > 0 ? (
          <section>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[14px] font-semibold text-[var(--color-text)]">
                Your documents <span className="text-[var(--color-text-dim)] font-normal">({documents.length})</span>
              </h2>
              <button onClick={onSwitchToAsk} className="btn-ghost text-[13px]">
                Go to Ask <ArrowRight size={14} />
              </button>
            </div>

            <div className="grid gap-3 grid-cols-1 lg:grid-cols-2 xl:grid-cols-3">
              {documents.map(doc => {
                const isSelected = selectedDocId === doc.doc_id
                return (
                  <div
                    key={doc.doc_id}
                    onClick={() => onSelectDoc(isSelected ? null : doc.doc_id)}
                    className={`card card-hoverable p-4 cursor-pointer transition-all theme-tx ${
                      isSelected ? 'border-[var(--color-accent)] shadow-md ring-1 ring-[var(--color-accent)]' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`w-10 h-10 rounded-[var(--radius-btn)] flex items-center justify-center shrink-0 ${
                        isSelected ? 'bg-[var(--color-accent)]' : 'bg-[var(--color-accent-subtle)]'
                      }`}>
                        <FileText size={18} className={isSelected ? 'text-white' : 'text-[var(--color-accent)]'} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[14px] font-semibold text-[var(--color-text)] truncate" title={doc.doc_id}>
                          {doc.doc_id}
                        </div>
                        <div className="text-[12px] text-[var(--color-text-muted)] mt-0.5">
                          {doc.chunks_count || 0} chunks
                          {doc.total_pages ? ` · ${doc.total_pages} pages` : ''}
                        </div>
                        {doc.ingested_at && (
                          <div className="text-[11px] text-[var(--color-text-dim)] mt-1">
                            Uploaded {formatDate(doc.ingested_at)}
                          </div>
                        )}
                      </div>
                      <button
                        onClick={(e) => { e.stopPropagation(); setDeleteConfirm(doc.doc_id) }}
                        className="p-1.5 rounded-[var(--radius-btn)] text-[var(--color-text-dim)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-subtle)] transition-all"
                        title="Delete document"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    {isSelected && (
                      <div className="mt-3 pt-3 border-t border-[var(--color-border)] flex items-center gap-2">
                        <span className="chip bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">
                          <CheckCircle2 size={11} /> Selected for Ask
                        </span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {selectedDocId && (
              <div className="mt-4 text-[12px] text-[var(--color-text-muted)]">
                Click a selected card again to deselect. When none is selected, Ask searches across all documents.
              </div>
            )}
          </section>
        ) : (
          <section className="text-center py-10">
            <File size={32} className="text-[var(--color-text-dim)] mx-auto mb-3" />
            <div className="text-[14px] text-[var(--color-text-muted)]">No documents yet — upload one above to get started.</div>
          </section>
        )}
      </div>

      {/* Delete confirmation modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 anim-in" onClick={() => setDeleteConfirm(null)}>
          <div className="card p-6 max-w-sm mx-4 shadow-lg" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-[var(--color-danger-subtle)] flex items-center justify-center shrink-0">
                <Trash2 size={18} className="text-[var(--color-danger)]" />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold text-[var(--color-text)]">Delete document?</h3>
                <p className="text-[13px] text-[var(--color-text-muted)] mt-1">
                  This will remove <span className="font-medium">{deleteConfirm}</span> and all its chunks. This cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setDeleteConfirm(null)} className="btn-ghost">Cancel</button>
              <button
                onClick={() => handleDelete(deleteConfirm)}
                className="px-4 py-2 rounded-[var(--radius-btn)] bg-[var(--color-danger)] text-white font-semibold text-[13px] hover:opacity-90"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default DocumentsView
