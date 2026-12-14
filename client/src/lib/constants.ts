import type { ColorKey } from '../types';

export const BOARD_W = 2400;
export const BOARD_H = 1600;

export const PAL: Record<ColorKey, string> = {
  pink: '#d4899c',
  sun: '#cfa865',
  mint: '#86b394',
  sky: '#7fa8d4',
  grape: '#a294d1',
  tang: '#dc9a78',
};

export const CNAME: Record<ColorKey, string> = {
  pink: 'rose',
  sun: 'sand',
  mint: 'sage',
  sky: 'sky',
  grape: 'lilac',
  tang: 'peach',
};

export const PAPER: Record<ColorKey, string> = {
  pink: '#f7e1e7',
  sun: '#f5ecd6',
  mint: '#e0efe4',
  sky: '#dfe9f5',
  grape: '#e8e4f5',
  tang: '#f7e5da',
};

export const COLOR_KEYS = Object.keys(PAL) as ColorKey[];

export function sanitizeColor(k?: string): ColorKey {
  return k && k in PAL ? (k as ColorKey) : 'pink';
}

export const MOODS: readonly [string, string][] = [
  ['😫', 'Rough'],
  ['😕', 'Meh'],
  ['😐', 'Okay'],
  ['🙂', 'Good'],
  ['🤩', 'Amazing'],
];

export const TAGS = [
  '🔥 In the zone',
  '🧠 Learned a lot',
  '✅ Got stuff done',
  '📱 Distracted',
  '😴 Sleepy',
  '🤝 Helped a pal',
  '☕ Need a break',
] as const;

export const STICKERS = [
  '⭐', '💖', '🔥', '✅', '🎉', '📚', '☕', '🍅',
  '🌈', '💡', '🐱', '🍀', '🧠', '🏆', '🍓', '✏️',
] as const;

export const PRESETS = [5, 10, 15, 25, 45, 60] as const;

export function canonCode(v: string): string {
  return v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
}

export function prettyCode(c: string): string {
  if (!c || c.includes('-') || c.length < 4) return c;
  const mid = Math.ceil(c.length / 2);
  return `${c.slice(0, mid)}-${c.slice(mid)}`;
}

export function initial(name?: string): string {
  const s = (name ?? '').trim();
  const first = [...s][0];
  return (first || '?').toUpperCase();
}

export function fmtMs(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  if (m >= 60) {
    return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function rid(): string {
  return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
}

export function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v));
}

export const ls = {
  get<T>(k: string, fallback: T): T {
    try {
      const v = localStorage.getItem('studyboard.' + k);
      return v == null ? fallback : (JSON.parse(v) as T);
    } catch {
      return fallback;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem('studyboard.' + k, JSON.stringify(v));
    } catch {
      // ignore storage quota errors
    }
  },
};
