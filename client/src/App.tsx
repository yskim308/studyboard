import { useState } from 'react';
import { Lobby } from './components/Lobby';
import { PAL, canonCode, initial, prettyCode } from './lib/constants';
import type { JoinResponse } from './types';

function readCodeFromURL(): string {
  const pathMatch = location.pathname.match(/^\/r\/([A-Za-z0-9-]{3,20})\/?$/);
  if (pathMatch) return prettyCode(canonCode(pathMatch[1]));
  const hash = (location.hash || '').slice(1);
  if (/^[A-Za-z0-9-]{3,20}$/.test(hash)) return prettyCode(canonCode(hash));
  return '';
}

export function App() {
  const [session, setSession] = useState<JoinResponse | null>(null);
  const [lobbyError, setLobbyError] = useState('');
  const [initialCode] = useState(readCodeFromURL);

  function handleEntered(res: JoinResponse) {
    setLobbyError('');
    setSession(res);
    try {
      history.replaceState(null, '', `/r/${res.code}`);
    } catch {
      // ignore
    }
  }

  function handleLeave(errMsg = '') {
    setSession(null);
    setLobbyError(errMsg);
    try {
      history.replaceState(null, '', '/');
    } catch {
      // ignore
    }
  }

  if (!session) {
    return (
      <Lobby
        initialCode={initialCode}
        initialError={lobbyError}
        onEntered={(res) => handleEntered(res)}
      />
    );
  }

  const people = Object.values(session.snapshot.people).sort((a, b) => a.joined - b.joined);

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--bg)' }}>
      <header
        className="flex items-center gap-3 px-4 py-2.5 border-b"
        style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
      >
        <div className="flex items-center gap-2 font-bold">
          <span
            className="w-6 h-6 rounded-md grid place-items-center text-xs"
            style={{ background: 'var(--btn)', color: 'var(--onbtn)' }}
          >
            ✓
          </span>
          Studyboard
        </div>
        <span
          className="px-2.5 py-1 rounded-lg text-sm font-semibold tracking-wider"
          style={{ background: 'var(--panel2)' }}
        >
          {prettyCode(session.code)}
        </span>
        {session.snapshot.room.title && (
          <span className="text-sm font-semibold" style={{ color: 'var(--soft)' }}>
            {session.snapshot.room.title}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center">
            {people.map((p) => (
              <span
                key={p.id}
                title={p.name}
                className="w-7 h-7 rounded-full grid place-items-center text-xs font-semibold -ml-1.5 border-2"
                style={{
                  background: PAL[p.color],
                  color: 'var(--paperink)',
                  borderColor: 'var(--panel)',
                }}
              >
                {initial(p.name)}
              </span>
            ))}
          </div>
          <button
            onClick={() => handleLeave()}
            className="px-3 py-1.5 rounded-lg border text-sm font-semibold cursor-pointer"
            style={{ borderColor: 'var(--line2)' }}
          >
            Leave
          </button>
        </div>
      </header>
      <main className="flex-1 grid place-items-center p-8 text-center">
        <div className="max-w-md space-y-2">
          <h2 className="text-2xl font-bold">Joined room {prettyCode(session.code)}</h2>
          <p className="text-sm" style={{ color: 'var(--soft)' }}>
            Signed in as <b>{session.me.name}</b> ({session.snapshot.room.owner === session.me.id ? 'host' : 'member'}).
            WebSockets and the live whiteboard arrive in Phases 3 &amp; 4.
          </p>
        </div>
      </main>
    </div>
  );
}
