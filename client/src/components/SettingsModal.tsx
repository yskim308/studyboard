import { useEffect, useState } from 'react';
import { PAL, initial, sanitizeColor } from '../lib/constants';
import type { Participant, PermLevel, RoomSnapshot } from '../types';

interface SettingsModalProps {
  snap: RoomSnapshot;
  me: Participant;
  onlineSet: Set<string>;
  onUpdateSettings: (patch: {
    title?: string;
    owner?: string;
    set?: Partial<{ timer: PermLevel; wrap: PermLevel; draw: PermLevel }>;
  }) => void;
  onKick: (userId: string, name: string) => void;
  onUnblock: (userId: string) => void;
  onClearInk: () => void;
  onClose: () => void;
}

const PERM_ROWS: { key: 'timer' | 'wrap' | 'draw'; label: string }[] = [
  { key: 'timer', label: 'Who can start, pause and change the timer?' },
  { key: 'wrap', label: 'Who can wrap up or reopen the session?' },
  { key: 'draw', label: 'Who can doodle and add notes or stickers?' },
];

export function SettingsModal({
  snap,
  me,
  onlineSet,
  onUpdateSettings,
  onKick,
  onUnblock,
  onClearInk,
  onClose,
}: SettingsModalProps) {
  const [title, setTitle] = useState(snap.room.title || '');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (title.trim() !== snap.room.title) {
          onUpdateSettings({ title: title.trim().slice(0, 40) });
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onUpdateSettings, snap.room.title, title]);

  const others = Object.values(snap.people)
    .filter((p) => p.id !== me.id)
    .sort((a, b) => a.joined - b.joined);

  function saveTitle() {
    const trimmed = title.trim().slice(0, 40);
    if (trimmed !== snap.room.title) {
      onUpdateSettings({ title: trimmed });
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/30 backdrop-blur-[3px] grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          saveTitle();
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-[540px] max-h-[92vh] overflow-auto rounded-[18px] border p-6 grid gap-4"
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--line)',
          boxShadow: 'var(--shadow2)',
        }}
      >
        <h2 className="text-[26px] font-bold tracking-tight m-0">Room settings</h2>
        <p className="text-sm font-medium -mt-2 m-0" style={{ color: 'var(--soft)' }}>
          You’re the host of this room. Only you can see this.
        </p>

        <label className="grid gap-1.5 text-[13px] font-semibold" style={{ color: 'var(--soft)' }}>
          Room name
          <input
            value={title}
            maxLength={40}
            placeholder="e.g. Bio 101 cram session"
            onChange={(e) => setTitle(e.target.value)}
            onBlur={saveTitle}
            className="h-11 rounded-[10px] border px-3 text-base font-normal outline-none"
            style={{
              background: 'var(--panel)',
              borderColor: 'var(--line2)',
              color: 'var(--ink)',
            }}
          />
        </label>

        {PERM_ROWS.map((row) => {
          const cur = snap.room.set[row.key] === 'host' ? 'host' : 'all';
          return (
            <div key={row.key} className="grid gap-2">
              <span className="text-[13px] font-semibold" style={{ color: 'var(--soft)' }}>
                {row.label}
              </span>
              <div className="grid grid-cols-2 gap-2">
                {(['all', 'host'] as const).map((val) => {
                  const active = cur === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onUpdateSettings({ set: { [row.key]: val } })}
                      className="min-h-[42px] rounded-[10px] border text-sm flex items-center justify-center gap-2 cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--ink)' : 'var(--line2)',
                        boxShadow: active ? 'inset 0 0 0 1px var(--ink)' : undefined,
                        fontWeight: active ? 600 : 500,
                      }}
                    >
                      {active && <span className="text-xs">✓</span>}
                      {val === 'all' ? 'Everyone' : 'Only me'}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="grid gap-2">
          <span className="text-[13px] font-semibold" style={{ color: 'var(--soft)' }}>
            People in this room
          </span>
          <ul className="list-none m-0 p-0 grid border-t" style={{ borderColor: 'var(--line)' }}>
            {others.length === 0 ? (
              <li className="py-2.5 text-sm" style={{ color: 'var(--soft)' }}>
                Nobody else yet. Use Share link to invite people.
              </li>
            ) : (
              others.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center gap-2.5 py-2 border-b flex-wrap"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <span
                    className="w-7 h-7 rounded-full grid place-items-center text-[13px] font-semibold shrink-0"
                    style={{
                      background: PAL[sanitizeColor(p.color)],
                      color: 'var(--paperink)',
                    }}
                  >
                    {initial(p.name)}
                  </span>
                  <b className="flex-1 truncate font-semibold">{p.name}</b>
                  <small style={{ color: 'var(--soft)' }}>
                    {onlineSet.has(p.id) ? 'here now' : 'away'}
                  </small>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ owner: p.id })}
                    className="min-h-8 px-2.5 rounded-lg text-[13px] font-medium border cursor-pointer"
                    style={{ borderColor: 'var(--line2)' }}
                  >
                    Make host
                  </button>
                  <button
                    type="button"
                    onClick={() => onKick(p.id, p.name)}
                    className="min-h-8 px-2.5 rounded-lg text-[13px] font-medium border cursor-pointer"
                    style={{ borderColor: 'var(--line2)', color: 'var(--danger)' }}
                  >
                    Remove
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>

        {snap.blocked.length > 0 && (
          <div className="grid gap-2">
            <span className="text-[13px] font-semibold" style={{ color: 'var(--soft)' }}>
              Removed
            </span>
            <ul className="list-none m-0 p-0 grid border-t" style={{ borderColor: 'var(--line)' }}>
              {snap.blocked.map((b) => (
                <li
                  key={b.id}
                  className="flex items-center gap-2.5 py-2 border-b"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <b className="flex-1 truncate font-semibold">{b.name}</b>
                  <button
                    type="button"
                    onClick={() => onUnblock(b.id)}
                    className="min-h-8 px-2.5 rounded-lg text-[13px] font-medium border cursor-pointer"
                    style={{ borderColor: 'var(--line2)' }}
                  >
                    Let back in
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex gap-2 justify-end flex-wrap pt-1">
          <button
            type="button"
            onClick={onClearInk}
            className="min-h-11 px-4 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
            style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
          >
            Clear all doodles
          </button>
          <button
            type="button"
            onClick={() => {
              saveTitle();
              onClose();
            }}
            className="min-h-11 px-4 rounded-[10px] font-semibold text-[15px] cursor-pointer hover:opacity-90"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
