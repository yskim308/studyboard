export type ColorKey = 'pink' | 'sun' | 'mint' | 'sky' | 'grape' | 'tang';
export type PermLevel = 'all' | 'host';

export interface Permissions {
  timer: PermLevel;
  wrap: PermLevel;
  draw: PermLevel;
}

export interface TimerState {
  status: 'idle' | 'running' | 'paused' | 'done';
  base: number;
  dur: number;
  left: number;
  endsAt: number;
  round: number;
}

export interface Room {
  code: string;
  title: string;
  owner: string;
  ended: boolean;
  endedAt?: number;
  created: number;
  updated: number;
  set: Permissions;
  timer: TimerState;
}

export interface Participant {
  id: string;
  name: string;
  color: ColorKey;
  joined: number;
  seen: number;
}

export interface Task {
  id: string;
  t: string;
  done: boolean;
  dr: number;
}

export interface BoardItem {
  id: string;
  kind: 'card' | 'sticky' | 'stamp';
  by: string;
  x: number;
  y: number;
  r: number;
  c?: ColorKey;
  text?: string;
  e?: string;
  tasks?: Task[];
}

export interface Stroke {
  id: string;
  by: string;
  c: string;
  w: number;
  hl: boolean;
  pts: number[];
  at: number;
}

export interface Lap {
  round: number;
  min: number;
  at: number;
}

export interface Checkin {
  id: string;
  by: string;
  round: number;
  mood: number;
  focus: number;
  tags: string[];
  note: string;
  done: number;
  at: number;
}

export interface BlockedUser {
  id: string;
  name: string;
}

export interface RoomSnapshot {
  room: Room;
  people: Record<string, Participant>;
  items: Record<string, BoardItem>;
  ink: Record<string, Stroke>;
  laps: Record<string, Lap>;
  checkins: Record<string, Checkin>;
  blocked: BlockedUser[];
  onlineIds: string[];
  serverNow: number;
}

export interface JoinResponse {
  code: string;
  me: Participant;
  snapshot: RoomSnapshot;
}

export interface CursorState {
  connId: string;
  uid: string;
  name: string;
  color: ColorKey;
  x: number;
  y: number;
}

export interface RemoteDrag {
  uid: string;
  id: string;
  x: number;
  y: number;
}
