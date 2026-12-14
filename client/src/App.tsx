import { useState } from 'react';
import { Lobby } from './components/Lobby';
import { StudyRoom } from './components/StudyRoom';
import { canonCode, prettyCode } from './lib/constants';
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

  return <StudyRoom initialSession={session} onLeave={handleLeave} />;
}
