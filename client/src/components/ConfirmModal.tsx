import { useEffect } from 'react';

interface ConfirmModalProps {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[110] bg-black/30 backdrop-blur-[3px] grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="w-full max-w-[440px] rounded-[18px] border p-6 grid gap-4"
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--line)',
          boxShadow: 'var(--shadow2)',
        }}
      >
        <h2 className="text-2xl font-bold tracking-tight m-0">{title}</h2>
        <p className="text-sm m-0" style={{ color: 'var(--soft)' }}>
          {message}
        </p>
        <div className="flex gap-2 justify-end flex-wrap">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-11 px-4 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
            style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
          >
            Not yet
          </button>
          <button
            type="button"
            autoFocus
            onClick={onConfirm}
            className="min-h-11 px-4 rounded-[10px] font-semibold text-[15px] cursor-pointer hover:opacity-90"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
