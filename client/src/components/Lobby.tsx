import { useState, type FormEvent } from 'react';
import { ApiError, createRoom, joinRoom } from '../lib/api';
import { CNAME, COLOR_KEYS, PAL, canonCode, ls, prettyCode, sanitizeColor } from '../lib/constants';
import type { ColorKey, JoinResponse } from '../types';

interface LobbyProps {
  initialCode?: string;
  initialError?: string;
  onEntered: (res: JoinResponse, fresh: boolean) => void;
}

export function Lobby({ initialCode = '', initialError = '', onEntered }: LobbyProps) {
  const [mode, setMode] = useState<'join' | 'new'>('join');
  const [name, setName] = useState(() => ls.get<string>('name', ''));
  const [code, setCode] = useState(() => initialCode || prettyCode(ls.get<string>('code', '')));
  const [title, setTitle] = useState('');
  const [color, setColor] = useState<ColorKey>(() => sanitizeColor(ls.get<string>('color', 'pink')));
  const [error, setError] = useState(initialError);
  const [notFoundCode, setNotFoundCode] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim().slice(0, 24);
    if (!trimmed) {
      setError('Add your name first.');
      setNotFoundCode('');
      return;
    }

    const want = canonCode(code);
    if (mode === 'join' && want.length < 3) {
      setError('Type the room code you were given.');
      setNotFoundCode('');
      return;
    }

    setError('');
    setNotFoundCode('');
    setBusy(true);
    try {
      const res =
        mode === 'new'
          ? await createRoom({ name: trimmed, color, title: title.trim().slice(0, 40) })
          : await joinRoom(want, { name: trimmed, color });

      ls.set('name', trimmed);
      ls.set('color', color);
      ls.set('code', res.code);
      onEntered(res, mode === 'new');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_found') {
        setError('Room does not exist.');
        setNotFoundCode(prettyCode(want));
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Couldn't reach the server. Check your connection.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="min-h-screen grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-10 lg:gap-16 items-center px-[max(6vw,16px)] py-10"
      style={{ background: 'var(--bg)' }}
    >
      <div>
        <div className="flex items-center gap-2.5 font-bold text-[19px] tracking-tight mb-7">
          <span
            className="w-7 h-7 rounded-lg grid place-items-center text-sm"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            ✓
          </span>
          Studyboard
        </div>

        <h1 className="text-4xl sm:text-5xl font-bold tracking-tight leading-[1.08]">
          Study together.
          <span className="block" style={{ color: 'var(--faint)' }}>
            One lap at a time.
          </span>
        </h1>

        <p className="text-[17px] max-w-[32em] mt-4 mb-7" style={{ color: 'var(--soft)' }}>
          Put your to-do lists on a shared whiteboard, work through timed laps with friends, check in
          after each one, and see how everyone did at the end.
        </p>

        <form
          onSubmit={handleSubmit}
          autoComplete="off"
          className="rounded-2xl border p-5 pt-1.5 shadow-sm grid gap-4 max-w-[440px]"
          style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
        >
          <div
            className="flex gap-5 border-b -mx-5 px-5"
            style={{ borderColor: 'var(--line)' }}
            role="tablist"
            aria-label="Join or create"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'join'}
              onClick={() => {
                setMode('join');
                setError('');
                setNotFoundCode('');
              }}
              className="min-h-12 font-semibold border-b-2 -mb-px cursor-pointer transition-colors"
              style={{
                color: mode === 'join' ? 'var(--ink)' : 'var(--soft)',
                borderColor: mode === 'join' ? 'var(--ink)' : 'transparent',
              }}
            >
              Join a room
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'new'}
              onClick={() => {
                setMode('new');
                setError('');
                setNotFoundCode('');
              }}
              className="min-h-12 font-semibold border-b-2 -mb-px cursor-pointer transition-colors"
              style={{
                color: mode === 'new' ? 'var(--ink)' : 'var(--soft)',
                borderColor: mode === 'new' ? 'var(--ink)' : 'transparent',
              }}
            >
              Create a room
            </button>
          </div>

          <label className="grid gap-1.5 text-[13px] font-semibold" style={{ color: 'var(--soft)' }}>
            Your name
            <input
              className="h-12 rounded-[10px] border px-3.5 text-base font-normal outline-none"
              style={{
                background: 'var(--panel)',
                borderColor: 'var(--line2)',
                color: 'var(--ink)',
              }}
              maxLength={24}
              placeholder="e.g. Maya"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>

          {mode === 'join' ? (
            <label className="grid gap-1.5 text-[13px] font-semibold" style={{ color: 'var(--soft)' }}>
              Room code
              <input
                className="h-12 rounded-[10px] border px-3.5 text-lg font-semibold uppercase tracking-[0.14em] outline-none"
                style={{
                  background: 'var(--panel)',
                  borderColor: notFoundCode ? 'var(--danger)' : 'var(--line2)',
                  color: 'var(--ink)',
                }}
                maxLength={20}
                placeholder="K7Q-M2X"
                autoCapitalize="characters"
                spellCheck={false}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (notFoundCode) {
                    setNotFoundCode('');
                    setError('');
                  }
                }}
              />
            </label>
          ) : (
            <label className="grid gap-1.5 text-[13px] font-semibold" style={{ color: 'var(--soft)' }}>
              <span>
                Room name <span className="font-normal">(optional)</span>
              </span>
              <input
                className="h-12 rounded-[10px] border px-3.5 text-base font-normal outline-none"
                style={{
                  background: 'var(--panel)',
                  borderColor: 'var(--line2)',
                  color: 'var(--ink)',
                }}
                maxLength={40}
                placeholder="e.g. Bio 101 cram session"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
          )}

          <div>
            <span className="block text-[13px] font-semibold mb-2" style={{ color: 'var(--soft)' }}>
              Your colour
            </span>
            <div className="flex gap-2.5 flex-wrap" role="group" aria-label="Your colour">
              {COLOR_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-label={CNAME[k]}
                  aria-pressed={color === k}
                  onClick={() => setColor(k)}
                  className="w-8 h-8 rounded-full cursor-pointer transition-shadow"
                  style={{
                    background: PAL[k],
                    boxShadow:
                      color === k
                        ? '0 0 0 2px var(--panel), 0 0 0 4px var(--ink)'
                        : '0 0 0 2px var(--panel)',
                  }}
                />
              ))}
            </div>
          </div>

          {error && (
            <p className="text-sm font-semibold m-0" style={{ color: 'var(--danger)' }} role="alert">
              {error}
              {notFoundCode && (
                <span className="block font-normal mt-0.5" style={{ color: 'var(--soft)' }}>
                  No room uses the code {notFoundCode}. Check it with the host, or{' '}
                  <button
                    type="button"
                    className="font-semibold underline underline-offset-2 cursor-pointer"
                    style={{ color: 'var(--ink)' }}
                    onClick={() => {
                      setMode('new');
                      setError('');
                      setNotFoundCode('');
                    }}
                  >
                    create a new room
                  </button>
                  .
                </span>
              )}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="min-h-11 rounded-[10px] font-semibold text-[15px] cursor-pointer disabled:opacity-45 transition-opacity hover:opacity-90"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            {busy ? (mode === 'new' ? 'Creating…' : 'Joining…') : mode === 'new' ? 'Create room' : 'Join room'}
          </button>

          {mode === 'new' && (
            <p className="text-sm m-0" style={{ color: 'var(--soft)' }}>
              You will be the host of the room with a unique code to share with others.
            </p>
          )}
        </form>

        <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-6 p-0 list-none text-sm" style={{ color: 'var(--soft)' }}>
          <li><b style={{ color: 'var(--ink)' }}>1</b> List to-dos</li>
          <li><b style={{ color: 'var(--ink)' }}>2</b> Run a lap</li>
          <li><b style={{ color: 'var(--ink)' }}>3</b> Check in</li>
          <li><b style={{ color: 'var(--ink)' }}>4</b> See the recap</li>
        </ul>
      </div>

      <div className="order-first lg:order-none max-w-[560px] lg:max-w-none w-full" aria-hidden="true">
        <svg
          viewBox="0 0 620 470"
          className="w-full h-auto block drop-shadow-[0_24px_40px_rgba(0,0,0,0.08)]"
          fontFamily="Helvetica Neue, Helvetica, Arial, sans-serif"
        >
          <defs>
            <pattern id="dp" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.2" fill="#dedee3" />
            </pattern>
          </defs>
          <rect x="10" y="14" width="600" height="440" rx="18" fill="#fff" stroke="#e4e4e8" />
          <rect x="10" y="14" width="600" height="440" rx="18" fill="url(#dp)" />
          <g>
            <rect x="48" y="62" width="212" height="196" rx="12" fill="#fff" stroke="#e4e4e8" />
            <circle cx="74" cy="92" r="13" fill="#d4899c" />
            <text x="74" y="97" fontSize="13" fontWeight="600" fill="#1d1d1f" textAnchor="middle">M</text>
            <text x="96" y="98" fontSize="16" fontWeight="600" fill="#1d1d1f">Maya</text>
            <g fontSize="13" fill="#1d1d1f">
              <rect x="64" y="122" width="16" height="16" rx="5" fill="#d4899c" />
              <text x="90" y="135" fill="#a1a1a6" textDecoration="line-through">Read chapter 4</text>
              <line x1="62" x2="246" y1="148" y2="148" stroke="#ededf0" />
              <rect x="64" y="156" width="16" height="16" rx="5" fill="#d4899c" />
              <text x="90" y="169" fill="#a1a1a6" textDecoration="line-through">Flashcards</text>
              <line x1="62" x2="246" y1="182" y2="182" stroke="#ededf0" />
              <rect x="64.75" y="190.75" width="14.5" height="14.5" rx="4.5" fill="#fff" stroke="#d2d2d7" strokeWidth="1.5" />
              <text x="90" y="203">Practice quiz</text>
              <line x1="62" x2="246" y1="216" y2="216" stroke="#ededf0" />
              <text x="64" y="240" fill="#a1a1a6">+ add a to-do</text>
            </g>
          </g>
          <g transform="rotate(2 350 160)">
            <rect x="284" y="96" width="140" height="128" rx="3" fill="#f5ecd6" />
            <text fontSize="16" fontWeight="500" fill="#1d1d1f">
              <tspan x="298" y="134">snacks at</tspan>
              <tspan x="298" y="156">the break</tspan>
            </text>
          </g>
          <g transform="rotate(-2 320 350)">
            <rect x="254" y="286" width="140" height="120" rx="3" fill="#e0efe4" />
            <text fontSize="15" fontWeight="500" fill="#1d1d1f">
              <tspan x="268" y="322">ask Leo about</tspan>
              <tspan x="268" y="342">problem 6</tspan>
            </text>
          </g>
          <path d="M70 380c30-26 58 16 88-6s50-16 70 6" fill="none" stroke="#7fa8d4" strokeWidth="4" strokeLinecap="round" />
          <g transform="translate(508 150)">
            <circle r="76" fill="#fff" stroke="#e4e4e8" />
            <circle r="60" fill="none" stroke="#f1f1f3" strokeWidth="6" />
            <circle r="60" fill="none" stroke="#86b394" strokeWidth="6" strokeLinecap="round" strokeDasharray="377" strokeDashoffset="115" transform="rotate(-90)" />
            <text y="-14" textAnchor="middle" fontSize="10" fontWeight="600" letterSpacing="1" fill="#a1a1a6">ROUND 2</text>
            <text y="16" textAnchor="middle" fontSize="30" fontWeight="300" fill="#1d1d1f">17:42</text>
          </g>
          <g fontSize="26" textAnchor="middle">
            <text x="470" y="300">🙂</text>
            <text x="512" y="300">🤩</text>
            <text x="554" y="300">😐</text>
          </g>
          <g transform="translate(436 344)">
            <rect width="140" height="52" rx="10" fill="#f4f4f6" />
            <text x="70" y="32" textAnchor="middle" fontSize="15" fontWeight="600" fill="#1d1d1f">3 laps done</text>
          </g>
          <g transform="translate(424 232)">
            <path d="M0 0l6 15 2.2-6.2L14.6 6.6z" fill="#a294d1" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
            <rect x="12" y="13" width="34" height="18" rx="5" fill="#a294d1" />
            <text x="29" y="26" textAnchor="middle" fontSize="11" fontWeight="600" fill="#1d1d1f">Leo</text>
          </g>
        </svg>
      </div>
    </section>
  );
}
