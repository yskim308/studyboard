export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface WSEnvelope<T = unknown> {
  type: string;
  payload?: T;
}

export class RoomSocket {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private code: string;
  private onMessage: (env: WSEnvelope) => void;
  private onStatus: (status: ConnectionStatus) => void;

  constructor(
    code: string,
    onMessage: (env: WSEnvelope) => void,
    onStatus: (status: ConnectionStatus) => void,
  ) {
    this.code = code;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.connect();
  }

  private connect() {
    if (this.closedByUser) return;
    this.onStatus('connecting');
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws/rooms/${encodeURIComponent(this.code)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.onStatus('open');
    };

    ws.onmessage = (e) => {
      try {
        const env = JSON.parse(String(e.data)) as WSEnvelope;
        if (env && typeof env.type === 'string') {
          this.onMessage(env);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.onStatus('closed');
    };
  }

  send(type: string, payload?: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, payload }));
    }
  }

  close() {
    this.closedByUser = true;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
