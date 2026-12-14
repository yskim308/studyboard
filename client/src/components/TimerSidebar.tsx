import { useEffect, useState } from 'react';
import { playDing, unlockAudio } from '../lib/audio';
import { MOODS, PAL, PRESETS, clamp, fmtMs, initial, sanitizeColor } from '../lib/constants';
import type { Participant, RoomSnapshot } from '../types';

const RING_C = 540.35;

interface TimerSidebarProps {
  snap: RoomSnapshot;
  me: Participant;
  canTimer: boolean;
  clockOffsetMs: number;
  muted: boolean;
  onToggleMute: () => void;
  send: (type: string, payload?: unknown) => void;
  onOpenCheckin: (round: number) => void;
  onToast: (msg: string) => void;
}

export function TimerSidebar({
  snap,
  me,
  canTimer,
  clockOffsetMs,
  muted,
  onToggleMute,
  send,
  onOpenCheckin,
  onToast,
}: TimerSidebarProps) {
  const [customMin, setCustomMin] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const t = snap.room.timer;
  const round = Math.max(1, t.round || 1);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  const left =
    t.status === 'running'
      ? Math.max(0, t.endsAt - (now + clockOffsetMs))
      : t.status === 'done'
        ? 0
        : Math.max(0, t.left);

  const dur = Math.max(1, t.dur || 1);
  const progress = clamp(left / dur, 0, 1);
  const dashOffset = RING_C * (1 - progress);

  // Sync browser tab title with timer
  useEffect(() => {
    if (t.status === 'running') {
      document.title = `${fmtMs(left)} · Round ${round} · Studyboard`;
    } else if (t.status === 'done') {
      document.title = "Time's up! · Studyboard";
    } else {
      document.title = 'Studyboard study room';
    }
    return () => {
      document.title = 'Studyboard';
    };
  }, [left, round, t.status]);

  const ringColor =
    t.status === 'running'
      ? 'var(--sage)'
      : t.status === 'paused'
        ? 'var(--sand)'
        : t.status === 'done'
          ? 'var(--rose)'
          : 'var(--ink)';

  const stateLabel =
    t.status === 'running'
      ? 'Focus time'
      : t.status === 'paused'
        ? 'Paused'
        : t.status === 'done'
          ? "Time's up! Take a breather"
          : '';

  const mainLabel =
    t.status === 'idle'
      ? 'Start lap'
      : t.status === 'running'
        ? 'Pause'
        : t.status === 'paused'
          ? 'Resume'
          : `Start round ${round + 1}`;

  const baseMins = Math.round((t.base || 1500000) / 60000);
  const myCI = (r: number) => snap.checkins[`${me.id}_r${r}`];

  function act(action: string, extra?: Record<string, unknown>) {
    unlockAudio();
    send('timer:action', { action, ...extra });
  }

  function handleCustomSubmit(e: React.FormEvent) {
    e.preventDefault();
    const v = Math.round(Number(customMin));
    if (Number.isFinite(v) && v >= 1 && v <= 180) {
      act('setLen', { minutes: v });
      setCustomMin('');
    } else {
      onToast('Pick between 1 and 180 minutes.');
    }
  }

  const lapRows: number[] = [];
  for (let i = round; i >= 1; i--) {
    const lap = snap.laps[`r${i}`];
    const isCur = i === round && t.status !== 'done';
    if (isCur && t.status === 'idle' && !lap) continue;
    lapRows.push(i);
  }

  return (
    <aside
      className="w-full md:w-[320px] shrink-0 border-t md:border-t-0 md:border-l overflow-auto p-5 grid content-start gap-5 max-h-[42vh] md:max-h-none"
      style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
    >
      {/* Timer Ring */}
      <div className="relative w-[170px] md:w-[210px] aspect-square mx-auto">
        <svg viewBox="0 0 200 200" className="w-full h-full -rotate-90">
          <circle cx="100" cy="100" r="86" fill="none" strokeWidth="7" stroke="var(--panel2)" />
          <circle
            cx="100"
            cy="100"
            r="86"
            fill="none"
            strokeWidth="7"
            strokeLinecap="round"
            stroke={ringColor}
            strokeDasharray={RING_C}
            strokeDashoffset={dashOffset}
            style={{ transition: 'stroke-dashoffset 0.25s linear' }}
          />
        </svg>
        <div className="absolute inset-0 grid place-content-center text-center gap-0.5">
          <span
            className="text-xs font-semibold uppercase tracking-wider"
            style={{ color: 'var(--soft)' }}
          >
            Round {round}
          </span>
          <b className="text-4xl md:text-[50px] font-light leading-none tracking-tight tabular-nums">
            {fmtMs(left)}
          </b>
          {stateLabel && (
            <small className="text-[13px] font-medium" style={{ color: 'var(--soft)' }}>
              {stateLabel}
            </small>
          )}
        </div>
      </div>

      {/* Presets & Custom */}
      {canTimer && (
        <>
          <div className="flex flex-wrap gap-1.5 justify-center" role="group" aria-label="Lap length">
            {PRESETS.map((m) => (
              <button
                key={m}
                type="button"
                disabled={t.status === 'running'}
                aria-pressed={baseMins === m}
                onClick={() => act('setLen', { minutes: m })}
                className="min-h-[34px] px-2.5 rounded-lg font-semibold text-[13px] cursor-pointer disabled:opacity-50 disabled:cursor-default"
                style={{
                  background: baseMins === m ? 'var(--btn)' : 'var(--panel2)',
                  color: baseMins === m ? 'var(--onbtn)' : 'var(--soft)',
                }}
              >
                {m} min
              </button>
            ))}
          </div>

          <form
            onSubmit={handleCustomSubmit}
            className="flex gap-1.5 justify-center items-center text-[13px] font-medium"
            style={{ color: 'var(--soft)' }}
          >
            <label htmlFor="customMin">Custom</label>
            <input
              id="customMin"
              type="number"
              min={1}
              max={180}
              placeholder="min"
              value={customMin}
              onChange={(e) => setCustomMin(e.target.value)}
              className="w-[70px] h-[34px] rounded-lg border px-2 text-sm"
              style={{
                background: 'var(--panel)',
                borderColor: 'var(--line2)',
                color: 'var(--ink)',
              }}
            />
            <button
              type="submit"
              className="min-h-[34px] px-3 rounded-lg font-semibold text-[13px] cursor-pointer"
              style={{ background: 'var(--panel2)', color: 'var(--ink)' }}
            >
              Set
            </button>
          </form>
        </>
      )}

      {/* Timer Controls */}
      <div className="flex flex-wrap gap-2 justify-center">
        {canTimer && (
          <>
            <button
              type="button"
              onClick={() => act('toggle')}
              className="min-h-[42px] min-w-[140px] px-4 rounded-[10px] font-semibold text-[15px] cursor-pointer hover:opacity-90"
              style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
            >
              {mainLabel}
            </button>
            {t.status !== 'done' && (
              <button
                type="button"
                onClick={() => act('plus1')}
                className="min-h-[42px] px-3.5 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
                style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
              >
                +1 min
              </button>
            )}
            {(t.status === 'running' || t.status === 'paused') && (
              <>
                <button
                  type="button"
                  onClick={() => act('reset')}
                  className="min-h-[42px] px-3.5 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
                  style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => act('finish')}
                  className="min-h-[42px] px-3.5 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
                  style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
                >
                  Finish lap now
                </button>
              </>
            )}
          </>
        )}

        {t.status === 'done' && !myCI(round) && (
          <button
            type="button"
            onClick={() => onOpenCheckin(round)}
            className="min-h-[42px] px-4 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
            style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
          >
            Check in for round {round}
          </button>
        )}
      </div>

      {!canTimer && (
        <p className="text-center text-[13px] font-medium m-0" style={{ color: 'var(--soft)' }}>
          The host is running the timer for everyone.
        </p>
      )}

      {/* Laps List */}
      <div>
        <div className="flex items-center justify-between">
          <h3 className="text-[17px] font-bold tracking-tight">Laps</h3>
          <button
            type="button"
            onClick={() => {
              const nextMuted = !muted;
              onToggleMute();
              if (!nextMuted) {
                unlockAudio();
                playDing(false);
              }
            }}
            className="text-xs font-medium min-h-[30px] cursor-pointer"
            style={{ color: 'var(--soft)' }}
          >
            {muted ? '🔕 Sound off' : '🔔 Sound on'}
          </button>
        </div>

        <ol
          className="list-none mt-2.5 p-0 grid border-t"
          style={{ borderColor: 'var(--line)' }}
        >
          {lapRows.length === 0 ? (
            <li className="py-3 text-sm font-semibold" style={{ color: 'var(--soft)' }}>
              Pick a length and start your first lap. Every lap shows up here with everyone’s
              check-ins.
            </li>
          ) : (
            lapRows.map((rNum) => {
              const lap = snap.laps[`r${rNum}`];
              const isCur = rNum === round && t.status !== 'done';
              const cis = Object.values(snap.checkins).filter((c) => c.round === rNum);
              const minsLabel = lap
                ? `${lap.min} min`
                : `${Math.max(1, Math.round((t.dur || 1500000) / 60000))} min`;

              return (
                <li
                  key={rNum}
                  className="py-3 px-0.5 grid gap-1.5 border-b"
                  style={{ borderColor: 'var(--line)' }}
                >
                  <div className="flex justify-between items-center text-sm font-semibold">
                    <span className="flex items-center">
                      {isCur && (
                        <span
                          className="inline-block w-[7px] h-[7px] rounded-full mr-2 animate-pulse"
                          style={{ background: 'var(--sage)' }}
                        />
                      )}
                      Round {rNum}
                    </span>
                    <span className="font-medium whitespace-nowrap" style={{ color: 'var(--soft)' }}>
                      {isCur ? (t.status === 'paused' ? 'paused' : 'in progress') : minsLabel}
                    </span>
                  </div>

                  {cis.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {cis.map((c) => {
                        const p = snap.people[c.by];
                        const m = clamp(c.mood || 3, 1, 5);
                        const f = clamp(c.focus || 3, 1, 5);
                        return (
                          <span
                            key={c.id}
                            title={`${p?.name || 'Someone'}: ${MOODS[m - 1][1]}, focus ${f}/5`}
                            className="inline-flex items-center gap-1 rounded-md py-0.5 pr-1.5 pl-0.5 text-[13px] font-medium"
                            style={{ background: 'var(--panel2)' }}
                          >
                            <i
                              className="w-5 h-5 rounded-[5px] not-italic grid place-items-center text-[10px] font-semibold"
                              style={{
                                background: PAL[sanitizeColor(p?.color)],
                                color: 'var(--paperink)',
                              }}
                            >
                              {initial(p?.name)}
                            </i>
                            {MOODS[m - 1][0]}
                          </span>
                        );
                      })}
                    </div>
                  ) : !isCur ? (
                    <small style={{ color: 'var(--soft)' }}>No check-ins yet</small>
                  ) : null}

                  {!isCur && (
                    <button
                      type="button"
                      onClick={() => onOpenCheckin(rNum)}
                      className="justify-self-start text-[13px] font-semibold py-1 underline underline-offset-4 cursor-pointer"
                      style={{ color: 'var(--soft)', textDecorationColor: 'var(--line2)' }}
                    >
                      {myCI(rNum) ? 'Edit my check-in' : '+ Add my check-in'}
                    </button>
                  )}
                </li>
              );
            })
          )}
        </ol>
      </div>
    </aside>
  );
}
