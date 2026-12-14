import { useEffect, useRef, useState } from 'react';
import { PAL, initial, prettyCode } from '../lib/constants';
import { RoomSocket, type ConnectionStatus } from '../lib/ws';
import type { BoardItem, CursorState, JoinResponse, Participant, RoomSnapshot } from '../types';

interface StudyRoomProps {
  initialSession: JoinResponse;
  onLeave: (reason?: string) => void;
}

export function StudyRoom({ initialSession, onLeave }: StudyRoomProps) {
  const [snap, setSnap] = useState<RoomSnapshot>(initialSession.snapshot);
  const [cursors, setCursors] = useState<Record<string, CursorState>>({});
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [toast, setToast] = useState('');
  const sockRef = useRef<RoomSocket | null>(null);
  const lastCursorSent = useRef(0);

  const me = initialSession.me;
  const code = initialSession.code;

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2800);
  }

  useEffect(() => {
    const sock = new RoomSocket(
      code,
      (env) => {
        switch (env.type) {
          case 'room:snapshot': {
            const p = env.payload as { snapshot: RoomSnapshot; cursors?: CursorState[] };
            if (p?.snapshot) setSnap(p.snapshot);
            if (Array.isArray(p?.cursors)) {
              const map: Record<string, CursorState> = {};
              p.cursors.forEach((c) => {
                map[c.connId] = c;
              });
              setCursors(map);
            }
            break;
          }
          case 'presence:update': {
            const p = env.payload as { onlineIds: string[] };
            setSnap((prev) => ({ ...prev, onlineIds: p.onlineIds || [] }));
            break;
          }
          case 'participant:joined': {
            const p = env.payload as { person: Participant; card: BoardItem };
            setSnap((prev) => ({
              ...prev,
              people: { ...prev.people, [p.person.id]: p.person },
              items: { ...prev.items, [p.card.id]: p.card },
            }));
            break;
          }
          case 'cursor:update': {
            const c = env.payload as CursorState;
            setCursors((prev) => ({ ...prev, [c.connId]: c }));
            break;
          }
          case 'cursor:leave': {
            const p = env.payload as { connId: string };
            setCursors((prev) => {
              const next = { ...prev };
              delete next[p.connId];
              return next;
            });
            break;
          }
        }
      },
      setStatus,
    );
    sockRef.current = sock;
    return () => {
      sock.close();
      sockRef.current = null;
    };
  }, [code]);

  const people = Object.values(snap.people).sort((a, b) => a.joined - b.joined);
  const onlineSet = new Set([...snap.onlineIds, me.id]);

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const now = Date.now();
    if (now - lastCursorSent.current < 50) return;
    lastCursorSent.current = now;
    const rect = e.currentTarget.getBoundingClientRect();
    sockRef.current?.send('cursor', {
      x: Math.round(e.clientX - rect.left),
      y: Math.round(e.clientY - rect.top),
    });
  }

  function handlePointerLeave() {
    sockRef.current?.send('cursor', { clear: true });
  }

  return (
    <div className="h-screen flex flex-col" style={{ background: 'var(--bg)' }}>
      <header
        className="flex items-center gap-2.5 px-4 py-2 border-b flex-wrap"
        style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
      >
        <div className="flex items-center gap-2 font-bold text-base">
          <span
            className="w-6 h-6 rounded-[7px] grid place-items-center text-xs"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            ✓
          </span>
          <span className="hidden sm:inline">Studyboard</span>
        </div>

        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(prettyCode(code)).catch(() => {});
            showToast(`Room code copied: ${prettyCode(code)}`);
          }}
          className="inline-flex items-center gap-2 min-h-[34px] px-2.5 rounded-lg text-sm font-semibold tracking-wider cursor-pointer"
          style={{ background: 'var(--panel2)' }}
          title="Copy room code"
        >
          <small className="font-medium text-xs tracking-normal" style={{ color: 'var(--soft)' }}>
            Room
          </small>
          <span>{prettyCode(code)}</span>
        </button>

        {snap.room.title && (
          <span className="text-sm font-semibold truncate max-w-[240px]" style={{ color: 'var(--soft)' }}>
            {snap.room.title}
          </span>
        )}

        <div className="flex items-center ml-auto pl-2">
          {people.slice(0, 9).map((p) => {
            const isOnline = onlineSet.has(p.id);
            const isHost = snap.room.owner === p.id;
            return (
              <span
                key={p.id}
                title={`${p.name}${p.id === me.id ? ' (you)' : ''}${isHost ? ' · host' : ''}`}
                className="relative w-[30px] h-[30px] rounded-full grid place-items-center text-[13px] font-semibold -ml-1.5 border-2"
                style={{
                  background: PAL[p.color],
                  color: 'var(--paperink)',
                  borderColor: 'var(--panel)',
                  opacity: isOnline ? 1 : 0.45,
                  boxShadow: isHost ? '0 0 0 2px var(--sand)' : undefined,
                }}
              >
                {initial(p.name)}
                {isOnline && (
                  <span
                    className="absolute -right-0.5 -bottom-0.5 w-[9px] h-[9px] rounded-full border-2"
                    style={{ background: '#5fae7a', borderColor: 'var(--panel)' }}
                  />
                )}
              </span>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => onLeave()}
          className="min-h-9 px-3 rounded-[10px] border text-sm font-semibold cursor-pointer"
          style={{ borderColor: 'var(--line2)', background: 'var(--panel)' }}
        >
          Leave
        </button>

        {status !== 'open' && (
          <div
            className="basis-full text-center text-xs font-medium py-1.5 px-3 rounded-lg"
            style={{ background: 'var(--panel2)', color: 'var(--soft)' }}
          >
            {status === 'connecting' ? 'Connecting to room…' : 'Disconnected from room.'}
          </div>
        )}
      </header>

      <div
        className="relative flex-1 overflow-hidden m-4 rounded-[14px] border"
        style={{
          background:
            'var(--board) radial-gradient(var(--dot) 1.2px, transparent 1.4px) 0 0 / 24px 24px',
          borderColor: 'var(--line)',
        }}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        <div className="absolute inset-0 grid place-items-center pointer-events-none select-none">
          <div className="text-center space-y-1">
            <p className="font-semibold text-base">Live WebSocket room connected</p>
            <p className="text-sm" style={{ color: 'var(--soft)' }}>
              Open this room in a second tab to see live cursors &amp; presence. Whiteboard tools arrive next in Phase 4.
            </p>
          </div>
        </div>

        <div className="absolute inset-0 pointer-events-none z-50">
          {Object.values(cursors).map((c) => (
            <div
              key={c.connId}
              className="absolute left-0 top-0 transition-transform duration-75 ease-linear"
              style={{ transform: `translate(${c.x}px, ${c.y}px)` }}
            >
              <svg width="20" height="20" viewBox="0 0 20 20">
                <path
                  d="M2 2l6 16 2.4-6.6L17 9z"
                  fill={PAL[c.color]}
                  stroke="#fff"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>
              <span
                className="absolute left-3.5 top-3.5 text-xs font-semibold px-1.5 py-0.5 rounded-md whitespace-nowrap"
                style={{ background: PAL[c.color], color: 'var(--paperink)' }}
              >
                {c.name || 'Someone'}
              </span>
            </div>
          ))}
        </div>
      </div>

      {toast && (
        <div
          className="fixed left-1/2 bottom-5 -translate-x-1/2 z-50 px-4 py-2.5 rounded-[10px] text-sm font-medium shadow-lg"
          style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          role="status"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
