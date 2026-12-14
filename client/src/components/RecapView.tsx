import { useMemo } from 'react';
import { MOODS, PAL, TAGS, clamp, initial, prettyCode, sanitizeColor } from '../lib/constants';
import type { Checkin, Participant, RoomSnapshot } from '../types';

interface RecapViewProps {
  snap: RoomSnapshot;
  me: Participant;
  final: boolean;
  canWrap: boolean;
  onBack: () => void;
  onLeave: () => void;
  onOpenCheckin: (round: number) => void;
  onToast: (msg: string) => void;
}

const avg = (arr: number[]): number | null =>
  arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

const moodEntry = (v: number | null) =>
  v != null ? MOODS[clamp(Math.round(v), 1, 5) - 1] : null;

export function RecapView({
  snap,
  me,
  final,
  canWrap,
  onBack,
  onLeave,
  onOpenCheckin,
  onToast,
}: RecapViewProps) {
  const stats = useMemo(() => {
    const people = Object.values(snap.people).sort((a, b) => a.joined - b.joined);
    const cis = Object.values(snap.checkins).filter((c) => c.round > 0);
    const laps = Object.values(snap.laps).filter((l) => l.round > 0);
    const maxRound = Math.max(0, ...laps.map((l) => l.round), ...cis.map((c) => c.round));
    const rounds = Array.from({ length: maxRound }, (_, i) => i + 1);
    const lapMin = (r: number) => laps.find((l) => l.round === r)?.min ?? 0;

    const per = people.map((p) => {
      const card = snap.items['card-' + p.id];
      const tasks = card?.tasks ?? [];
      const mine = cis.filter((c) => c.by === p.id);
      const by: Record<number, Checkin> = {};
      mine.forEach((c) => {
        by[c.round] = c;
      });
      const tags: Record<string, number> = {};
      mine.forEach((c) =>
        (c.tags || []).forEach((t) => {
          if ((TAGS as readonly string[]).includes(t)) {
            tags[t] = (tags[t] || 0) + 1;
          }
        }),
      );
      return {
        ...p,
        colorHex: PAL[sanitizeColor(p.color)],
        tasks,
        done: tasks.filter((t) => t.done).length,
        by,
        n: mine.length,
        focus: avg(mine.map((c) => clamp(c.focus || 3, 1, 5))),
        mood: avg(mine.map((c) => clamp(c.mood || 3, 1, 5))),
        tags,
        mins: rounds.reduce((s, r) => s + (by[r] ? lapMin(r) : 0), 0),
        notes: mine
          .filter((c) => c.note)
          .sort((a, b) => a.round - b.round)
          .map((c) => ({ r: c.round, t: c.note })),
      };
    });

    const group = rounds.map((r) => {
      const c = cis.filter((x) => x.round === r);
      return {
        r,
        min: lapMin(r),
        mood: avg(c.map((x) => clamp(x.mood || 3, 1, 5))),
        focus: avg(c.map((x) => clamp(x.focus || 3, 1, 5))),
      };
    });

    const tagCounts: Record<string, number> = {};
    per.forEach((p) => {
      for (const [k, v] of Object.entries(p.tags)) {
        tagCounts[k] = (tagCounts[k] || 0) + v;
      }
    });

    return {
      per,
      rounds,
      group,
      tags: Object.entries(tagCounts).sort((a, b) => b[1] - a[1]),
      mins: rounds.reduce((s, r) => s + lapMin(r), 0),
      done: per.reduce((s, p) => s + p.done, 0),
      total: per.reduce((s, p) => s + p.tasks.length, 0),
      mood: avg(cis.map((c) => clamp(c.mood || 3, 1, 5))),
    };
  }, [snap]);

  const overallMood = moodEntry(stats.mood);
  const groupPct = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;

  const pctOf = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);

  const awards = useMemo(() => {
    const out: [string, string, string][] = [];
    const pickBest = <T extends (typeof stats.per)[number]>(
      score: (p: T) => number,
      ok: (p: T) => boolean,
    ) => [...(stats.per as T[])].filter(ok).sort((a, b) => score(b) - score(a))[0];

    const mostComplete = pickBest(
      (p) => pctOf(p.done, p.tasks.length) * 1000 + p.done,
      (p) => p.done > 0,
    );
    if (mostComplete) {
      out.push([
        '🏆',
        'Most complete',
        `${mostComplete.name} finished ${pctOf(mostComplete.done, mostComplete.tasks.length)}% of their list`,
      ]);
    }
    const laser = pickBest(
      (p) => p.focus ?? 0,
      (p) => p.focus != null,
    );
    if (laser && laser.focus != null) {
      out.push(['🎯', 'Laser focus', `${laser.name} averaged ${laser.focus.toFixed(1)}/5 focus`]);
    }
    const vibes = pickBest(
      (p) => p.mood ?? 0,
      (p) => p.mood != null,
    );
    if (vibes && vibes.mood != null) {
      const m = moodEntry(vibes.mood)!;
      out.push(['🌈', 'Good vibes', `${vibes.name}’s average mood: ${m[1].toLowerCase()} ${m[0]}`]);
    }
    const marathon = pickBest(
      (p) => p.n,
      (p) => p.n > 1,
    );
    if (marathon) {
      out.push(['🏃', 'Marathoner', `${marathon.name} checked in after ${marathon.n} laps`]);
    }
    return out;
  }, [stats]);

  function handleCopySummary() {
    const lines = [
      `Studyboard recap${snap.room.title ? ' – ' + snap.room.title : ''}, room ${prettyCode(snap.room.code)}`,
      `${stats.mins} focus minutes, ${stats.rounds.length} laps, ${groupPct}% of all to-dos done`,
      '',
    ];
    stats.per.forEach((p) => {
      lines.push(p.name);
      const moodStr =
        stats.rounds
          .map((r) => (p.by[r] ? MOODS[clamp(p.by[r].mood || 3, 1, 5) - 1][0] : '·'))
          .join(' ') || 'none';
      lines.push(
        `  ${p.tasks.length ? `${pctOf(p.done, p.tasks.length)}% of to-dos done` : 'no to-do list'}${
          p.focus != null ? `, focus ${p.focus.toFixed(1)}/5` : ''
        }, moods: ${moodStr}`,
      );
    });
    navigator.clipboard
      ?.writeText(lines.join('\n'))
      .then(() => onToast('Summary copied!'))
      .catch(() => onToast("Couldn't copy here, sorry."));
  }

  // SVG chart coordinates (responsive via viewBox 640x240)
  const chartW = 640;
  const chartH = 240;
  const pl = 34;
  const pr = 18;
  const pt = 14;
  const pb = 28;
  const n = stats.group.length;
  const cx = (i: number) => pl + (n < 2 ? (chartW - pl - pr) / 2 : (i * (chartW - pl - pr)) / (n - 1));
  const cy = (v: number) => pt + ((5 - v) * (chartH - pt - pb)) / 4;

  function buildLine(key: 'mood' | 'focus') {
    let d = '';
    let on = false;
    stats.group.forEach((g, i) => {
      const val = g[key];
      if (val == null) {
        on = false;
        return;
      }
      d += `${on ? 'L' : 'M'}${cx(i).toFixed(1)} ${cy(val).toFixed(1)}`;
      on = true;
    });
    return d;
  }

  return (
    <section className="min-h-screen" style={{ background: 'var(--bg)' }}>
      <header
        className="px-[max(6vw,16px)] py-8 md:py-12 border-b flex flex-wrap gap-5 items-end justify-between"
        style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
      >
        <div>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight m-0">
            {final ? 'Session complete! 🎉' : 'Your session so far'}
          </h1>
          <p className="mt-3 text-[17px] max-w-[40em] m-0" style={{ color: 'var(--soft)' }}>
            {stats.per.length} {stats.per.length === 1 ? 'person' : 'people'} studied for{' '}
            {stats.mins} minutes across {stats.rounds.length}{' '}
            {stats.rounds.length === 1 ? 'lap' : 'laps'} and ticked off {stats.done} to-do
            {stats.done === 1 ? '' : 's'}
            {overallMood ? `. Overall vibe: ${overallMood[1].toLowerCase()} ${overallMood[0]}` : ''}.
          </p>
        </div>

        <div className="flex gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleCopySummary}
            className="min-h-11 px-4 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
            style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
          >
            Copy summary
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="min-h-11 px-4 rounded-[10px] border font-semibold text-[15px] cursor-pointer"
            style={{ background: 'var(--panel)', borderColor: 'var(--line2)' }}
          >
            Leave room
          </button>
          <button
            type="button"
            onClick={onBack}
            className="min-h-11 px-4 rounded-[10px] font-semibold text-[15px] cursor-pointer hover:opacity-90"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            {final && canWrap ? 'Reopen the board' : 'Back to the board'}
          </button>
        </div>
      </header>

      <div className="px-[max(6vw,16px)] py-8">
        <div className="max-w-[1160px] mx-auto grid gap-5">
          {/* To-do Completion */}
          <div
            className="rounded-2xl border p-5 sm:p-7"
            style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
          >
            <div className="flex flex-wrap justify-between items-end gap-3 mb-3.5">
              <div>
                <h2 className="text-[22px] font-bold m-0">To-do completion</h2>
                <p className="mt-1 m-0 text-[15px]" style={{ color: 'var(--soft)' }}>
                  How much of their own list each person got through.
                </p>
              </div>
              <div className="text-right">
                <b className="block text-4xl sm:text-5xl font-light leading-none tracking-tight">
                  {groupPct}%
                </b>
                <span className="text-[13px] font-medium" style={{ color: 'var(--soft)' }}>
                  {stats.done} of {stats.total}
                </span>
              </div>
            </div>

            <div className="h-2 rounded-lg overflow-hidden mb-5" style={{ background: 'var(--panel2)' }}>
              <span
                className="block h-full rounded-lg"
                style={{ width: `${groupPct}%`, background: 'var(--ink)' }}
              />
            </div>

            <div className="grid gap-3.5">
              {stats.per.map((p) => {
                const v = pctOf(p.done, p.tasks.length);
                return (
                  <div
                    key={p.id}
                    className="grid grid-cols-[150px_minmax(0,1fr)_52px_72px] gap-3.5 items-center font-semibold text-[15px]"
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <span
                        className="w-7 h-7 rounded-full grid place-items-center text-xs font-semibold shrink-0"
                        style={{ background: p.colorHex, color: 'var(--paperink)' }}
                      >
                        {initial(p.name)}
                      </span>
                      <span className="truncate">{p.name}</span>
                    </span>
                    <span
                      className="h-2.5 rounded-full overflow-hidden"
                      style={{ background: 'var(--panel2)' }}
                    >
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${v}%`, background: p.colorHex }}
                      />
                    </span>
                    <span className="text-right tabular-nums">
                      {p.tasks.length ? `${v}%` : '–'}
                    </span>
                    <small className="text-[13px] font-medium whitespace-nowrap" style={{ color: 'var(--faint)' }}>
                      {p.tasks.length ? `${p.done} of ${p.tasks.length}` : 'no list'}
                    </small>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Summary Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['var(--rose)', stats.mins, 'focus minutes'],
              ['var(--sand)', stats.rounds.length, stats.rounds.length === 1 ? 'lap' : 'laps'],
              ['var(--sky)', overallMood ? overallMood[0] : '–', 'average vibe'],
              ['var(--lilac)', stats.per.length, 'study pals'],
            ].map(([c, val, label]) => (
              <div
                key={String(label)}
                className="rounded-[14px] border p-4 grid gap-1.5"
                style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
              >
                <span className="w-2 h-2 rounded-full" style={{ background: String(c) }} />
                <b className="text-3xl sm:text-4xl font-semibold leading-none tracking-tight">
                  {val}
                </b>
                <span className="text-[13px] font-medium" style={{ color: 'var(--soft)' }}>
                  {label}
                </span>
              </div>
            ))}
          </div>

          {/* Lap by Lap Grid */}
          <div
            className="rounded-2xl border p-5 sm:p-7"
            style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
          >
            <h2 className="text-[22px] font-bold mb-1">Lap by lap</h2>
            <p className="mt-0 mb-4 text-[15px]" style={{ color: 'var(--soft)' }}>
              Everyone’s check-in after each timer.
            </p>
            {stats.rounds.length === 0 ? (
              <p className="m-0" style={{ color: 'var(--soft)' }}>
                No laps finished yet. Run a lap and check in to fill this in.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <div
                    className="grid gap-1 min-w-max"
                    style={{
                      gridTemplateColumns: `150px repeat(${stats.rounds.length}, minmax(60px, 1fr))`,
                    }}
                  >
                    <span />
                    {stats.group.map((g) => (
                      <span
                        key={g.r}
                        className="text-center text-xs font-medium pb-1"
                        style={{ color: 'var(--faint)' }}
                      >
                        <b className="block text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                          R{g.r}
                        </b>
                        {g.min ? `${g.min} min` : ''}
                      </span>
                    ))}

                    {stats.per.map((p) => (
                      <div key={p.id} className="contents">
                        <span className="flex items-center gap-2 font-semibold text-sm truncate pr-2">
                          <span
                            className="w-7 h-7 rounded-full grid place-items-center text-xs shrink-0"
                            style={{ background: p.colorHex, color: 'var(--paperink)' }}
                          >
                            {initial(p.name)}
                          </span>
                          <span className="truncate">{p.name}</span>
                        </span>
                        {stats.rounds.map((r) => {
                          const c = p.by[r];
                          const isMe = p.id === me.id;
                          if (!c) {
                            return isMe ? (
                              <button
                                key={r}
                                type="button"
                                onClick={() => onOpenCheckin(r)}
                                title={`Add your check-in for round ${r}`}
                                className="h-[50px] rounded-lg grid place-items-center text-lg cursor-pointer"
                                style={{
                                  background: 'var(--panel2)',
                                  color: 'var(--soft)',
                                  boxShadow: 'inset 0 0 0 1px var(--line2)',
                                }}
                              >
                                +
                              </button>
                            ) : (
                              <span
                                key={r}
                                className="h-[50px] rounded-lg grid place-items-center text-sm"
                                style={{ background: 'var(--panel2)', color: 'var(--faint)' }}
                              >
                                ·
                              </span>
                            );
                          }
                          const m = clamp(c.mood || 3, 1, 5);
                          const f = clamp(c.focus || 3, 1, 5);
                          const bg = `color-mix(in srgb, ${p.colorHex} ${f * 16}%, var(--panel2))`;
                          if (isMe) {
                            return (
                              <button
                                key={r}
                                type="button"
                                onClick={() => onOpenCheckin(r)}
                                title={`Edit your check-in for round ${r}`}
                                className="h-[50px] rounded-lg grid place-items-center text-2xl cursor-pointer"
                                style={{
                                  background: bg,
                                  boxShadow: 'inset 0 0 0 1px var(--line2)',
                                }}
                              >
                                {MOODS[m - 1][0]}
                              </button>
                            );
                          }
                          return (
                            <span
                              key={r}
                              title={`${p.name}, round ${r}: ${MOODS[m - 1][1]}, focus ${f}/5`}
                              className="h-[50px] rounded-lg grid place-items-center text-2xl"
                              style={{ background: bg }}
                            >
                              {MOODS[m - 1][0]}
                            </span>
                          );
                        })}
                      </div>
                    ))}

                    <span className="flex items-center text-sm font-medium" style={{ color: 'var(--soft)' }}>
                      Group average
                    </span>
                    {stats.group.map((g) => {
                      const e = moodEntry(g.mood);
                      return (
                        <span
                          key={g.r}
                          className="h-[50px] rounded-lg grid place-items-center text-2xl"
                          style={{ background: 'var(--panel2)', color: e ? undefined : 'var(--faint)' }}
                        >
                          {e ? e[0] : '·'}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <p className="mt-2.5 mb-0 text-[13px] font-medium" style={{ color: 'var(--soft)' }}>
                  Emoji = mood. Deeper colour = higher focus rating. Tap your own row to add or edit
                  a check-in.
                </p>
              </>
            )}
          </div>

          {/* Energy Chart */}
          {stats.rounds.length >= 2 && (
            <div
              className="rounded-2xl border p-5 sm:p-7"
              style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
            >
              <h2 className="text-[22px] font-bold mb-1">Energy across the session</h2>
              <p className="mt-0 mb-3 text-[15px]" style={{ color: 'var(--soft)' }}>
                Group average mood and focus each lap, from 1 to 5.
              </p>
              <div className="flex gap-4 text-[13px] font-medium mb-2" style={{ color: 'var(--soft)' }}>
                <span className="flex items-center gap-1.5">
                  <i className="inline-block w-3.5 h-[3px] rounded" style={{ background: 'var(--rose)' }} />
                  Mood
                </span>
                <span className="flex items-center gap-1.5">
                  <i className="inline-block w-3.5 h-[3px] rounded" style={{ background: 'var(--sky)' }} />
                  Focus
                </span>
              </div>
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="w-full h-[240px]"
                role="img"
                aria-label="Line chart of average mood and focus by lap"
              >
                {[1, 2, 3, 4, 5].map((v) => (
                  <g key={v}>
                    <line
                      x1={pl}
                      x2={chartW - pr}
                      y1={cy(v)}
                      y2={cy(v)}
                      stroke="var(--line)"
                      strokeWidth="1.5"
                    />
                    <text
                      x={pl - 10}
                      y={cy(v) + 4}
                      textAnchor="end"
                      fontSize="12"
                      fontWeight="700"
                      fill="var(--soft)"
                    >
                      {v}
                    </text>
                  </g>
                ))}
                {stats.group.map((g, i) => (
                  <text
                    key={g.r}
                    x={cx(i)}
                    y={chartH - 8}
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="800"
                    fill="var(--soft)"
                  >
                    R{g.r}
                  </text>
                ))}
                <path
                  d={buildLine('focus')}
                  fill="none"
                  stroke="var(--sky)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {stats.group.map(
                  (g, i) =>
                    g.focus != null && (
                      <circle
                        key={`f-${g.r}`}
                        cx={cx(i)}
                        cy={cy(g.focus)}
                        r="6"
                        fill="var(--sky)"
                        stroke="var(--panel)"
                        strokeWidth="3"
                      >
                        <title>{`Round ${g.r} focus: ${g.focus.toFixed(1)}`}</title>
                      </circle>
                    ),
                )}
                <path
                  d={buildLine('mood')}
                  fill="none"
                  stroke="var(--rose)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {stats.group.map(
                  (g, i) =>
                    g.mood != null && (
                      <circle
                        key={`m-${g.r}`}
                        cx={cx(i)}
                        cy={cy(g.mood)}
                        r="6"
                        fill="var(--rose)"
                        stroke="var(--panel)"
                        strokeWidth="3"
                      >
                        <title>{`Round ${g.r} mood: ${g.mood.toFixed(1)}`}</title>
                      </circle>
                    ),
                )}
              </svg>
            </div>
          )}

          {/* Who did what */}
          <div
            className="rounded-2xl border p-5 sm:p-7"
            style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
          >
            <h2 className="text-[22px] font-bold mb-1">Who did what</h2>
            <p className="mt-0 mb-4 text-[15px]" style={{ color: 'var(--soft)' }}>
              Moods and notes from each person.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {stats.per.map((p) => (
                <article
                  key={p.id}
                  className="rounded-xl p-4 grid gap-2.5 content-start"
                  style={{ background: 'var(--panel2)' }}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="w-10 h-10 rounded-full grid place-items-center text-lg font-semibold shrink-0"
                      style={{ background: p.colorHex, color: 'var(--paperink)' }}
                    >
                      {initial(p.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-[17px] font-bold truncate m-0">{p.name}</h3>
                      <div className="flex gap-3 flex-wrap text-xs font-medium" style={{ color: 'var(--soft)' }}>
                        <span>{p.mins} min</span>
                        <span>
                          {p.n} check-in{p.n === 1 ? '' : 's'}
                        </span>
                        {p.focus != null && <span>focus {p.focus.toFixed(1)}/5</span>}
                      </div>
                    </div>
                  </div>
                  {stats.rounds.some((r) => p.by[r]) && (
                    <div className="flex gap-1 flex-wrap text-xl">
                      {stats.rounds.map((r) =>
                        p.by[r] ? (
                          <span key={r} title={`Round ${r}`}>
                            {MOODS[clamp(p.by[r].mood || 3, 1, 5) - 1][0]}
                          </span>
                        ) : null,
                      )}
                    </div>
                  )}
                  {p.notes.map((nt) => (
                    <p
                      key={nt.r}
                      className="text-sm m-0 pl-2.5 border-l-2"
                      style={{ color: 'var(--soft)', borderColor: 'var(--line2)' }}
                    >
                      <b style={{ color: 'var(--ink)' }}>R{nt.r}:</b> {nt.t}
                    </p>
                  ))}
                </article>
              ))}
            </div>
          </div>

          {/* Trophies */}
          {awards.length > 0 && (
            <div
              className="rounded-2xl border p-5 sm:p-7"
              style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
            >
              <h2 className="text-[22px] font-bold mb-1">Little trophies</h2>
              <p className="mt-0 mb-4 text-[15px]" style={{ color: 'var(--soft)' }}>
                Given out from the check-ins and completion meters.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {awards.map(([icon, title, desc]) => (
                  <div
                    key={title}
                    className="rounded-xl p-4 grid gap-1 justify-items-start"
                    style={{ background: 'var(--panel2)' }}
                  >
                    <span className="text-[28px]">{icon}</span>
                    <b className="text-base font-semibold">{title}</b>
                    <span className="text-sm" style={{ color: 'var(--soft)' }}>
                      {desc}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Session Vibes Cloud */}
          {stats.tags.length > 0 && (
            <div
              className="rounded-2xl border p-5 sm:p-7"
              style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
            >
              <h2 className="text-[22px] font-bold mb-1">Session vibes</h2>
              <p className="mt-0 mb-4 text-[15px]" style={{ color: 'var(--soft)' }}>
                Tags people picked when checking in.
              </p>
              <div className="flex flex-wrap gap-2">
                {stats.tags.map(([tag, count]) => (
                  <span
                    key={tag}
                    className="rounded-lg px-3 py-1 font-medium"
                    style={{
                      background: 'var(--panel2)',
                      fontSize: `${14 + Math.min(count, 6) * 2}px`,
                    }}
                  >
                    {tag}{' '}
                    <small style={{ color: 'var(--soft)' }}>×{count}</small>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
