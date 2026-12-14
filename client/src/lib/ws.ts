export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface WSEnvelope<T = unknown> {
  type: string;
  payload?: T;
}

export class RoomSocket {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private attempt = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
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
    this.connect(false);
  }

  private connect(isReconnect: boolean) {
    if (this.closedByUser) return;
    this.onStatus(isReconnect ? 'reconnecting' : 'connecting');

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws/rooms/${encodeURIComponent(this.code)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.onStatus('open');
      this.startPing();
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

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.stopPing();
      // 1008 = Policy Violation (e.g. removed by host): do not reconnect.
      if (this.closedByUser || ev.code === 1008) {
        this.onStatus('closed');
        return;
      }
      this.scheduleReconnect();
    };
  }

  private startPing() {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      this.send('ping');
    }, 25000);
  }

  private stopPing() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect() {
    if (this.closedByUser) return;
    this.onStatus('reconnecting');
    const delay = Math.min(10000, 800 * Math.pow(2, this.attempt));
    this.attempt++;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(true);
    }, delay);
  }

  send(type: string, payload?: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, payload }));
    }
  }

  close() {
    this.closedByUser = true;
    this.stopPing();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
