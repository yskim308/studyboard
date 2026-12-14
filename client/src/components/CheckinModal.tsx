import { useEffect, useMemo, useState } from 'react';
import { MOODS, PAL, TAGS } from '../lib/constants';
import type { Checkin } from '../types';

interface CheckinModalProps {
  round: number;
  curRound: number;
  inRecap: boolean;
  existing?: Checkin;
  doneCount: number;
  onSave: (data: {
    round: number;
    mood: number;
    focus: number;
    tags: string[];
    note: string;
    done: number;
  }) => void;
  onClose: () => void;
}

export function CheckinModal({
  round,
  curRound,
  inRecap,
  existing,
  doneCount,
  onSave,
  onClose,
}: CheckinModalProps) {
  const [mood, setMood] = useState(existing?.mood ?? 0);
  const [focus, setFocus] = useState(existing?.focus ?? 3);
  const [tags, setTags] = useState<string[]>(existing?.tags ?? []);
  const [note, setNote] = useState(existing?.note ?? '');

  const confetti = useMemo(() => {
    const colors = Object.values(PAL);
    return Array.from({ length: 24 }, (_, i) => ({
      id: i,
      left: `${Math.random() * 100}%`,
      bg: colors[i % colors.length],
      delay: `${(Math.random() * 0.6).toFixed(2)}s`,
    }));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const past = round < curRound || inRecap;
  const title = existing
    ? `Edit your round ${round} check-in`
    : past
      ? `Check in for round ${round}`
      : `Round ${round} done!`;

  const subtitle = doneCount
    ? `You ticked off ${doneCount} to-do${doneCount > 1 ? 's' : ''} this lap. Nice!`
    : 'Every lap counts, even the slow ones.';

  function toggleTag(t: string) {
    setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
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
        className="relative w-full max-w-[460px] max-h-[92vh] overflow-auto rounded-[18px] border p-6 grid gap-4"
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--line)',
          boxShadow: 'var(--shadow2)',
        }}
      >
        <div className="absolute inset-0 pointer-events-none overflow-hidden rounded-[18px]" aria-hidden="true">
          {confetti.map((c) => (
            <i
              key={c.id}
              className="absolute -top-3 w-1.5 h-2.5 rounded-sm opacity-80"
              style={{
                left: c.left,
                background: c.bg,
                animation: `confetti-fall 1.8s ease-in ${c.delay} forwards`,
              }}
            />
          ))}
        </div>

        <h2 className="text-2xl font-bold tracking-tight m-0">{title}</h2>
        <p className="text-sm font-semibold -mt-2 m-0" style={{ color: 'var(--soft)' }}>
          {subtitle}
        </p>

        <fieldset className="border-0 p-0 m-0 grid gap-2">
          <legend className="text-[13px] font-semibold mb-2" style={{ color: 'var(--soft)' }}>
            How did that lap feel?
          </legend>
          <div className="grid grid-cols-5 gap-1.5">
            {MOODS.map(([emoji, label], idx) => {
              const val = idx + 1;
              const active = mood === val;
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMood(val)}
                  className="grid justify-items-center gap-0.5 py-2.5 px-1 rounded-[10px] border text-xs font-medium cursor-pointer"
                  style={{
                    background: active ? 'var(--panel)' : 'var(--panel2)',
                    borderColor: active ? 'var(--ink)' : 'transparent',
                    color: active ? 'var(--ink)' : 'var(--soft)',
                  }}
                >
                  <span className="text-[28px] leading-tight">{emoji}</span>
                  {label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="border-0 p-0 m-0 grid gap-2">
          <legend className="text-[13px] font-semibold mb-2" style={{ color: 'var(--soft)' }}>
            Focus level
          </legend>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((v) => (
              <button
                key={v}
                type="button"
                aria-label={`Focus ${v} of 5`}
                aria-pressed={focus === v}
                onClick={() => setFocus(v)}
                className="w-[42px] h-[42px] text-2xl rounded-lg cursor-pointer transition-opacity"
                style={{
                  filter: v <= focus ? 'saturate(0.7)' : 'grayscale(1)',
                  opacity: v <= focus ? 1 : 0.25,
                }}
              >
                ⭐
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="border-0 p-0 m-0 grid gap-2">
          <legend className="text-[13px] font-semibold mb-2" style={{ color: 'var(--soft)' }}>
            Vibes (pick any)
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {TAGS.map((t) => {
              const active = tags.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleTag(t)}
                  className="min-h-[34px] px-2.5 rounded-lg border text-[13px] font-medium cursor-pointer"
                  style={{
                    background: active ? 'var(--panel)' : 'var(--panel2)',
                    borderColor: active ? 'var(--ink)' : 'transparent',
                  }}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </fieldset>

        <label className="grid gap-1.5 text-sm font-bold">
          A one-line note (optional)
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={120}
            placeholder="e.g. finally got the chain rule"
            className="h-11 rounded-[10px] border px-3 text-base font-normal outline-none"
            style={{
              background: 'var(--panel)',
              borderColor: 'var(--line2)',
              color: 'var(--ink)',
            }}
          />
        </label>

        <div className="flex gap-2 justify-end flex-wrap">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 px-4 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
            style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
          >
            Skip
          </button>
          <button
            type="button"
            disabled={!mood}
            onClick={() =>
              onSave({
                round,
                mood,
                focus,
                tags,
                note: note.trim().slice(0, 120),
                done: doneCount,
              })
            }
            className="min-h-11 px-4 rounded-[10px] font-semibold text-[15px] cursor-pointer disabled:opacity-45 hover:opacity-90"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            Save check-in
          </button>
        </div>
      </div>
    </div>
  );
}
