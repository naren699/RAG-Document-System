import { useEffect } from 'react'
import { CheckCircle2, XCircle, Info, X } from 'lucide-react'

function Toast({ message, type = 'success', onClose }) {
  useEffect(() => {
    if (!message) return
    const t = setTimeout(onClose, 4200)
    return () => clearTimeout(t)
  }, [message, onClose])

  if (!message) return null

  const configs = {
    success: { Icon: CheckCircle2, cls: 'bg-[var(--color-success-subtle)] text-[var(--color-success)] border-[var(--color-success)]/30' },
    error:   { Icon: XCircle,      cls: 'bg-[var(--color-danger-subtle)]  text-[var(--color-danger)]  border-[var(--color-danger)]/30'  },
    info:    { Icon: Info,         cls: 'bg-[var(--color-info-subtle)]    text-[var(--color-info)]    border-[var(--color-info)]/30'    },
  }
  const { Icon, cls } = configs[type] || configs.info

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 anim-slide-up">
      <div className={`flex items-center gap-3 px-4 py-3 rounded-[var(--radius-card)] border shadow-lg min-w-[280px] max-w-[500px] ${cls} bg-[var(--color-surface)]`}>
        <Icon size={16} className="shrink-0" />
        <span className="text-[13px] font-medium text-[var(--color-text)] flex-1">{message}</span>
        <button onClick={onClose} className="text-[var(--color-text-dim)] hover:text-[var(--color-text)] p-1 -m-1">
          <X size={14} />
        </button>
      </div>
    </div>
  )
}

export default Toast
