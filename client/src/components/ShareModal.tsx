import { useEffect, useState } from 'react';
import { prettyCode } from '../lib/constants';

interface ShareModalProps {
  code: string;
  fresh: boolean;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function ShareModal({ code, fresh, onClose, onToast }: ShareModalProps) {
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/r/${code}`;
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onToast('Select the link and copy it.');
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/30 backdrop-blur-[3px] grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-[460px] rounded-[18px] border p-6 grid gap-4"
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--line)',
          boxShadow: 'var(--shadow2)',
        }}
      >
        <h2 className="text-2xl font-bold tracking-tight m-0">
          {fresh ? 'Your room is ready' : 'Invite your study pals'}
        </h2>
        <p className="text-sm font-medium m-0" style={{ color: 'var(--soft)' }}>
          Send this link. It opens straight to your room. They just add their name.
        </p>

        <div className="flex gap-2">
          <input
            readOnly
            value={url}
            aria-label="Room link"
            onFocus={(e) => e.currentTarget.select()}
            className="flex-1 h-11 rounded-[10px] border px-3 text-sm font-semibold outline-none"
            style={{
              background: 'var(--panel)',
              borderColor: 'var(--line2)',
              color: 'var(--ink)',
            }}
          />
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-11 px-4 rounded-[10px] font-semibold text-sm cursor-pointer hover:opacity-90"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>

        <p className="text-sm m-0" style={{ color: 'var(--soft)' }}>
          Or tell them the room code:{' '}
          <b style={{ color: 'var(--ink)' }}>{prettyCode(code)}</b>
        </p>

        <div className="flex gap-2 justify-end">
          {canNativeShare && (
            <button
              type="button"
              onClick={() => {
                navigator
                  .share({
                    title: 'Study with me on Studyboard',
                    text: `Join my study room ${prettyCode(code)}`,
                    url,
                  })
                  .catch(() => {});
              }}
              className="min-h-11 px-4 rounded-[10px] border font-semibold text-sm cursor-pointer"
              style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
            >
              Share…
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-4 rounded-[10px] border font-semibold text-sm cursor-pointer"
            style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
