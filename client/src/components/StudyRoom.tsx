import { useCallback, useEffect, useRef, useState } from 'react';
import { playDing } from '../lib/audio';
import { PAL, initial, ls, prettyCode } from '../lib/constants';
import { RoomSocket, type ConnectionStatus } from '../lib/ws';
import type {
  BlockedUser,
  BoardItem,
  Checkin,
  CursorState,
  JoinResponse,
  Lap,
  Participant,
  RemoteDrag,
  Room,
  RoomSnapshot,
  Stroke,
  TimerState,
} from '../types';
import { CheckinModal } from './CheckinModal';
import { ConfirmModal } from './ConfirmModal';
import { RecapView } from './RecapView';
import { SettingsModal } from './SettingsModal';
import { ShareModal } from './ShareModal';
import { TimerSidebar } from './TimerSidebar';
import { Whiteboard } from './Whiteboard';

interface StudyRoomProps {
  initialSession: JoinResponse;
  freshRoom?: boolean;
  onLeave: (reason?: string) => void;
}

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
}

export function StudyRoom({ initialSession, freshRoom = false, onLeave }: StudyRoomProps) {
  const [snap, setSnap] = useState<RoomSnapshot>(initialSession.snapshot);
  const [cursors, setCursors] = useState<Record<string, CursorState>>({});
  const [remoteDrags, setRemoteDrags] = useState<Record<string, RemoteDrag>>({});
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [toast, setToast] = useState('');
  const [clockOffsetMs, setClockOffsetMs] = useState(
    () => (initialSession.snapshot.serverNow || Date.now()) - Date.now(),
  );
  const [muted, setMuted] = useState(() => ls.get<boolean>('muted', false));

  // Modals & Views
  const [shareOpen, setShareOpen] = useState(freshRoom);
  const [shareFresh, setShareFresh] = useState(freshRoom);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [checkinRound, setCheckinRound] = useState<number | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [recapOpen, setRecapOpen] = useState(() => Boolean(initialSession.snapshot.room.ended));
  const [recapFinal, setRecapFinal] = useState(() => Boolean(initialSession.snapshot.room.ended));

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const recapOpenRef = useRef(recapOpen);
  recapOpenRef.current = recapOpen;
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const sockRef = useRef<RoomSocket | null>(null);

  const me = initialSession.me;
  const code = initialSession.code;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2800);
  }, []);

  const send = useCallback((type: string, payload?: unknown) => {
    sockRef.current?.send(type, payload);
  }, []);

  useEffect(() => {
    const sock = new RoomSocket(
      code,
      (env) => {
        switch (env.type) {
          case 'room:snapshot': {
            const p = env.payload as { snapshot: RoomSnapshot; cursors?: CursorState[] };
            if (p?.snapshot) {
              setSnap(p.snapshot);
              if (p.snapshot.serverNow) {
                setClockOffsetMs(p.snapshot.serverNow - Date.now());
              }
              if (p.snapshot.room.ended) {
                setRecapFinal(true);
                setRecapOpen(true);
              }
            }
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
          case 'participant:removed': {
            const p = env.payload as { userId: string; cardId: string };
            setSnap((prev) => {
              const people = { ...prev.people };
              const items = { ...prev.items };
              delete people[p.userId];
              delete items[p.cardId];
              return { ...prev, people, items };
            });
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
          case 'item:upsert': {
            const it = env.payload as BoardItem;
            setSnap((prev) => ({
              ...prev,
              items: { ...prev.items, [it.id]: it },
            }));
            setRemoteDrags((prev) => {
              if (!prev[it.id]) return prev;
              const next = { ...prev };
              delete next[it.id];
              return next;
            });
            break;
          }
          case 'item:delete': {
            const p = env.payload as { id: string };
            setSnap((prev) => {
              const items = { ...prev.items };
              delete items[p.id];
              return { ...prev, items };
            });
            break;
          }
          case 'item:drag': {
            const d = env.payload as RemoteDrag & { done?: boolean };
            setRemoteDrags((prev) => {
              const next = { ...prev };
              if (d.done) delete next[d.id];
              else next[d.id] = { uid: d.uid, id: d.id, x: d.x, y: d.y };
              return next;
            });
            break;
          }
          case 'ink:add': {
            const st = env.payload as Stroke;
            setSnap((prev) => ({
              ...prev,
              ink: { ...prev.ink, [st.id]: st },
            }));
            break;
          }
          case 'ink:delete': {
            const p = env.payload as { id: string };
            setSnap((prev) => {
              const ink = { ...prev.ink };
              delete ink[p.id];
              return { ...prev, ink };
            });
            break;
          }
          case 'ink:clear': {
            setSnap((prev) => ({ ...prev, ink: {} }));
            break;
          }
          case 'timer:update': {
            const p = env.payload as { timer: TimerState; serverNow?: number };
            if (p.serverNow) setClockOffsetMs(p.serverNow - Date.now());
            setSnap((prev) => ({
              ...prev,
              room: { ...prev.room, timer: p.timer },
            }));
            break;
          }
          case 'timer:ended': {
            const p = env.payload as { timer: TimerState; lap: Lap; serverNow?: number };
            if (p.serverNow) setClockOffsetMs(p.serverNow - Date.now());
            setSnap((prev) => ({
              ...prev,
              room: { ...prev.room, timer: p.timer },
              laps: { ...prev.laps, [`r${p.lap.round}`]: p.lap },
            }));
            playDing(mutedRef.current);
            showToast(`Round ${p.lap.round} is done!`);
            const hasCI = Boolean(snapRef.current.checkins[`${me.id}_r${p.lap.round}`]);
            if (!hasCI && !recapOpenRef.current) {
              setCheckinRound(p.lap.round);
            }
            break;
          }
          case 'checkin:upsert': {
            const ci = env.payload as Checkin;
            setSnap((prev) => ({
              ...prev,
              checkins: { ...prev.checkins, [ci.id]: ci },
            }));
            break;
          }
          case 'room:update': {
            const p = env.payload as {
              room: Room;
              blocked?: BlockedUser[];
              serverNow?: number;
            };
            if (p.serverNow) setClockOffsetMs(p.serverNow - Date.now());
            setSnap((prev) => ({
              ...prev,
              room: p.room,
              blocked: p.blocked ?? prev.blocked,
            }));
            if (p.room.ended) {
              setRecapFinal(true);
              setRecapOpen(true);
              setCheckinRound(null);
            } else if (recapOpenRef.current) {
              setRecapFinal(false);
              setRecapOpen(false);
            }
            break;
          }
          case 'room:kicked': {
            const p = env.payload as { reason?: string };
            onLeave(p?.reason || 'The host removed you from this room.');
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
  }, [code, me.id, onLeave, showToast]);

  const isHost = snap.room.owner === me.id;
  const canDraw = isHost || snap.room.set.draw !== 'host';
  const canTimer = isHost || snap.room.set.timer !== 'host';
  const canWrap = isHost || snap.room.set.wrap !== 'host';
  const curRound = Math.max(1, snap.room.timer.round || 1);
  const people = Object.values(snap.people).sort((a, b) => a.joined - b.joined);
  const onlineSet = new Set([...snap.onlineIds, me.id]);

  // Close settings modal if host transferred away
  useEffect(() => {
    if (!isHost && settingsOpen) setSettingsOpen(false);
  }, [isHost, settingsOpen]);

  function doneInRound(round: number): number {
    const card = snap.items['card-' + me.id];
    return (card?.tasks ?? []).filter((t) => t.done && t.dr === round).length;
  }

  function handleWrapClick() {
    if (!canWrap) {
      setRecapFinal(false);
      setRecapOpen(true);
      return;
    }
    setConfirmState({
      title: 'Wrap up the whole session?',
      message:
        'Everyone in the room will see the final recap. You can reopen the board afterwards if you want to keep going.',
      confirmLabel: 'Wrap it up',
      onConfirm: () => {
        setConfirmState(null);
        send('room:wrap');
      },
    });
  }

  const modalOpen = Boolean(shareOpen || settingsOpen || checkinRound !== null || confirmState);

  return (
    <>
      {recapOpen ? (
        <RecapView
          snap={snap}
          me={me}
          final={recapFinal}
          canWrap={canWrap}
          onBack={() => {
            if (recapFinal && snap.room.ended && canWrap) {
              send('room:reopen');
            }
            setRecapOpen(false);
          }}
          onLeave={() => onLeave()}
          onOpenCheckin={(r) => setCheckinRound(r)}
          onToast={showToast}
        />
      ) : (
        <div className="h-screen flex flex-col" style={{ background: 'var(--bg)' }}>
          <header
            className="flex items-center gap-2.5 px-4 py-2 border-b flex-wrap shrink-0"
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

            <button
              type="button"
              onClick={() => {
                setShareFresh(false);
                setShareOpen(true);
              }}
              className="inline-flex items-center gap-1.5 min-h-9 px-3 rounded-[10px] border text-sm font-semibold cursor-pointer"
              style={{ borderColor: 'var(--line2)', background: 'var(--panel)' }}
            >
              Share link
            </button>

            {snap.room.title && (
              <span
                className="text-sm font-semibold truncate max-w-[220px]"
                style={{ color: 'var(--soft)' }}
              >
                {snap.room.title}
              </span>
            )}

            <div className="flex items-center ml-auto pl-2">
              {people.slice(0, 9).map((p) => {
                const isOnline = onlineSet.has(p.id);
                const host = snap.room.owner === p.id;
                return (
                  <span
                    key={p.id}
                    title={`${p.name}${p.id === me.id ? ' (you)' : ''}${host ? ' · host' : ''}`}
                    className="relative w-[30px] h-[30px] rounded-full grid place-items-center text-[13px] font-semibold -ml-1.5 border-2"
                    style={{
                      background: PAL[p.color],
                      color: 'var(--paperink)',
                      borderColor: 'var(--panel)',
                      opacity: isOnline ? 1 : 0.45,
                      boxShadow: host ? '0 0 0 2px var(--sand)' : undefined,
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
              {people.length > 9 && (
                <span
                  className="w-[30px] h-[30px] rounded-full grid place-items-center text-xs font-semibold -ml-1.5 border-2"
                  style={{
                    background: '#8a7fa3',
                    color: 'var(--paperink)',
                    borderColor: 'var(--panel)',
                  }}
                >
                  +{people.length - 9}
                </span>
              )}
            </div>

            {isHost && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="min-h-9 px-3 rounded-[10px] border text-sm font-semibold cursor-pointer"
                style={{ borderColor: 'var(--line2)', background: 'var(--panel)' }}
              >
                Room settings
              </button>
            )}

            <button
              type="button"
              onClick={handleWrapClick}
              className="min-h-9 px-3 rounded-[10px] text-sm font-semibold cursor-pointer hover:opacity-90"
              style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
            >
              {canWrap ? 'Wrap up session' : 'View recap'}
            </button>

            {status !== 'open' && (
              <div
                className="basis-full text-center text-xs font-medium py-1.5 px-3 rounded-lg"
                style={{ background: 'var(--panel2)', color: 'var(--soft)' }}
              >
                {status === 'reconnecting'
                  ? 'Reconnecting to room…'
                  : status === 'connecting'
                    ? 'Connecting to room…'
                    : 'Disconnected from room.'}
              </div>
            )}
          </header>

          <div className="flex-1 min-h-0 flex flex-col md:flex-row">
            <Whiteboard
              snap={snap}
              me={me}
              cursors={cursors}
              remoteDrags={remoteDrags}
              canDraw={canDraw}
              isHost={isHost}
              curRound={curRound}
              send={send}
              onLocalItemUpsert={(item) =>
                setSnap((prev) => ({ ...prev, items: { ...prev.items, [item.id]: item } }))
              }
              onLocalItemDelete={(id) =>
                setSnap((prev) => {
                  const items = { ...prev.items };
                  delete items[id];
                  return { ...prev, items };
                })
              }
              onLocalInkAdd={(st) =>
                setSnap((prev) => ({ ...prev, ink: { ...prev.ink, [st.id]: st } }))
              }
              onLocalInkDelete={(id) =>
                setSnap((prev) => {
                  const ink = { ...prev.ink };
                  delete ink[id];
                  return { ...prev, ink };
                })
              }
              onToast={showToast}
              modalOpen={modalOpen}
            />
            <TimerSidebar
              snap={snap}
              me={me}
              canTimer={canTimer}
              clockOffsetMs={clockOffsetMs}
              muted={muted}
              onToggleMute={() => {
                setMuted((m) => {
                  ls.set('muted', !m);
                  return !m;
                });
              }}
              send={send}
              onOpenCheckin={(round) => setCheckinRound(round)}
              onToast={showToast}
            />
          </div>
        </div>
      )}

      {shareOpen && (
        <ShareModal
          code={code}
          fresh={shareFresh}
          onClose={() => setShareOpen(false)}
          onToast={showToast}
        />
      )}

      {settingsOpen && isHost && (
        <SettingsModal
          snap={snap}
          me={me}
          onlineSet={onlineSet}
          onUpdateSettings={(patch) => {
            if (patch.owner) {
              const target = snap.people[patch.owner];
              const nm = target?.name || 'Someone';
              setConfirmState({
                title: `Make ${nm} the host?`,
                message: 'They get these settings, and you become a regular member of the room.',
                confirmLabel: 'Make host',
                onConfirm: () => {
                  setConfirmState(null);
                  setSettingsOpen(false);
                  send('room:settings', { owner: patch.owner });
                  showToast(`${nm} is the host now.`);
                },
              });
              return;
            }
            send('room:settings', patch);
          }}
          onKick={(userId, name) => {
            setConfirmState({
              title: `Remove ${name}?`,
              message:
                "Their card leaves the board and they can't rejoin this room unless you let them back in.",
              confirmLabel: 'Remove',
              onConfirm: () => {
                setConfirmState(null);
                send('room:kick', { userId });
              },
            });
          }}
          onUnblock={(userId) => send('room:unblock', { userId })}
          onClearInk={() => {
            setConfirmState({
              title: 'Clear every doodle?',
              message:
                'This erases all marker and highlighter drawings for everyone. Cards, notes and stickers stay.',
              confirmLabel: 'Clear doodles',
              onConfirm: () => {
                setConfirmState(null);
                send('ink:clear');
                showToast('Doodles cleared.');
              },
            });
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {checkinRound !== null && (
        <CheckinModal
          round={checkinRound}
          curRound={curRound}
          inRecap={recapOpen}
          existing={snap.checkins[`${me.id}_r${checkinRound}`]}
          doneCount={doneInRound(checkinRound)}
          onSave={(data) => {
            send('checkin:save', data);
            setCheckinRound(null);
            showToast(
              data.round < curRound || recapOpen
                ? 'Check-in saved.'
                : 'Check-in saved! Ready for the next lap?',
            );
          }}
          onClose={() => setCheckinRound(null)}
        />
      )}

      {confirmState && (
        <ConfirmModal
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={confirmState.onConfirm}
          onCancel={() => setConfirmState(null)}
        />
      )}

      {toast && (
        <div
          className="fixed left-1/2 bottom-5 -translate-x-1/2 z-[120] px-4 py-2.5 rounded-[10px] text-sm font-medium shadow-lg"
          style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          role="status"
        >
          {toast}
        </div>
      )}
    </>
  );
}
