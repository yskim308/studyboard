import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BOARD_H,
  BOARD_W,
  CNAME,
  COLOR_KEYS,
  MOODS,
  PAL,
  PAPER,
  STICKERS,
  clamp,
  initial,
  rid,
  sanitizeColor,
} from '../lib/constants';
import type {
  BoardItem,
  ColorKey,
  CursorState,
  Participant,
  RemoteDrag,
  RoomSnapshot,
  Stroke,
  Task,
} from '../types';

export type Tool = 'move' | 'pen' | 'hl' | 'erase' | 'sticky' | 'stamp';

interface UndoEntry {
  kind: 'ink' | 'item';
  id: string;
}

interface WhiteboardProps {
  snap: RoomSnapshot;
  me: Participant;
  cursors: Record<string, CursorState>;
  remoteDrags: Record<string, RemoteDrag>;
  canDraw: boolean;
  isHost: boolean;
  curRound: number;
  send: (type: string, payload?: unknown) => void;
  onLocalItemUpsert: (item: BoardItem) => void;
  onLocalItemDelete: (id: string) => void;
  onLocalInkAdd: (stroke: Stroke) => void;
  onLocalInkDelete: (id: string) => void;
  onToast: (msg: string) => void;
  modalOpen: boolean;
}

function pathD(pts: number[]): string {
  if (pts.length < 4) return `M${pts[0] ?? 0} ${pts[1] ?? 0}l.1 0`;
  let d = `M${pts[0]} ${pts[1]}`;
  for (let i = 2; i < pts.length - 2; i += 2) {
    d += `Q${pts[i]} ${pts[i + 1]} ${(pts[i] + pts[i + 2]) / 2} ${(pts[i + 1] + pts[i + 3]) / 2}`;
  }
  return `${d}L${pts[pts.length - 2]} ${pts[pts.length - 1]}`;
}

export function Whiteboard({
  snap,
  me,
  cursors,
  remoteDrags,
  canDraw,
  isHost,
  curRound,
  send,
  onLocalItemUpsert,
  onLocalItemDelete,
  onLocalInkAdd,
  onLocalInkDelete,
  onToast,
  modalOpen,
}: WhiteboardProps) {
  const [tool, setTool] = useState<Tool>('move');
  const [penColor, setPenColor] = useState<string>('ink');
  const [penWidth, setPenWidth] = useState<number>(5);
  const [stickyColor, setStickyColor] = useState<ColorKey>('sun');
  const [stampEmoji, setStampEmoji] = useState<string>('⭐');
  const [scale, setScale] = useState<number>(() => (window.innerWidth < 760 ? 0.6 : 1));
  const [activeStroke, setActiveStroke] = useState<{
    pts: number[];
    c: string;
    w: number;
    hl: boolean;
  } | null>(null);
  const [dragging, setDragging] = useState<{
    id: string;
    x: number;
    y: number;
    dx: number;
    dy: number;
    pid: number;
  } | null>(null);
  const [focusStickyId, setFocusStickyId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const vpRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ x: number; y: number; l: number; t: number; pid: number } | null>(null);
  const erasingRef = useRef(false);
  const undoRef = useRef<UndoEntry[]>([]);
  const scrolledRef = useRef(false);
  const lastCursorSent = useRef(0);
  const lastDragSent = useRef(0);
  const itemElsRef = useRef<Map<string, HTMLDivElement>>(new Map());

  // Reset tool to move if host disables drawing
  useEffect(() => {
    if (!canDraw && tool !== 'move') {
      setTool('move');
    }
  }, [canDraw, tool]);

  // Auto-scroll to user's own card once on mount
  useEffect(() => {
    if (scrolledRef.current) return;
    const myCard = snap.items['card-' + me.id];
    const vp = vpRef.current;
    if (myCard && vp) {
      scrolledRef.current = true;
      vp.scrollTo({
        left: Math.max(0, myCard.x * scale - 110),
        top: Math.max(0, myCard.y * scale - 50),
      });
    }
  }, [snap.items, me.id, scale]);

  const toBoardPt = useCallback(
    (clientX: number, clientY: number) => {
      const rect = boardRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left) / scale,
        y: (clientY - rect.top) / scale,
      };
    },
    [scale],
  );

  const setZoom = useCallback(
    (next: number) => {
      const vp = vpRef.current;
      const clamped = clamp(Math.round(next * 10) / 10, 0.3, 1.6);
      if (vp) {
        const cx = (vp.scrollLeft + vp.clientWidth / 2) / scale;
        const cy = (vp.scrollTop + vp.clientHeight / 2) / scale;
        setScale(clamped);
        requestAnimationFrame(() => {
          vp.scrollLeft = cx * clamped - vp.clientWidth / 2;
          vp.scrollTop = cy * clamped - vp.clientHeight / 2;
        });
      } else {
        setScale(clamped);
      }
    },
    [scale],
  );

  const doUndo = useCallback(() => {
    const entry = undoRef.current.pop();
    if (!entry) {
      onToast('Nothing to undo yet.');
      return;
    }
    if (entry.kind === 'ink') {
      onLocalInkDelete(entry.id);
      send('ink:delete', { id: entry.id });
    } else {
      onLocalItemDelete(entry.id);
      send('item:delete', { id: entry.id });
    }
  }, [onLocalInkDelete, onLocalItemDelete, onToast, send]);

  // Keyboard shortcuts
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (modalOpen) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('input, textarea, [contenteditable]')) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        doUndo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const map: Record<string, Tool> = {
        v: 'move',
        p: 'pen',
        h: 'hl',
        e: 'erase',
        n: 'sticky',
        s: 'stamp',
      };
      const next = map[e.key.toLowerCase()];
      if (next && (next === 'move' || canDraw)) {
        setTool(next);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canDraw, doUndo, modalOpen]);

  const eraseAt = useCallback(
    (p: { x: number; y: number }) => {
      const R = 14 / scale;
      for (const st of Object.values(snap.ink)) {
        if (!isHost && st.by !== me.id) continue;
        const rr = R + (st.w || 5) / 2;
        for (let i = 0; i < st.pts.length; i += 2) {
          if (Math.abs(st.pts[i] - p.x) < rr && Math.abs(st.pts[i + 1] - p.y) < rr) {
            onLocalInkDelete(st.id);
            send('ink:delete', { id: st.id });
            break;
          }
        }
      }
      for (const it of Object.values(snap.items)) {
        if (it.kind === 'card' || (!isHost && it.by !== me.id)) continue;
        const el = itemElsRef.current.get(it.id);
        const w = el?.offsetWidth ?? (it.kind === 'sticky' ? 200 : 56);
        const h = el?.offsetHeight ?? (it.kind === 'sticky' ? 170 : 56);
        if (p.x >= it.x && p.x <= it.x + w && p.y >= it.y && p.y <= it.y + h) {
          onLocalItemDelete(it.id);
          send('item:delete', { id: it.id });
        }
      }
    },
    [isHost, me.id, onLocalInkDelete, onLocalItemDelete, scale, send, snap.ink, snap.items],
  );

  function handleVpPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button > 0) return;
    const target = e.target as HTMLElement;
    const p = toBoardPt(e.clientX, e.clientY);

    if (tool === 'move') {
      if (e.pointerType === 'mouse' && !target.closest('[data-item-id]')) {
        const vp = vpRef.current;
        if (vp) {
          panRef.current = {
            x: e.clientX,
            y: e.clientY,
            l: vp.scrollLeft,
            t: vp.scrollTop,
            pid: e.pointerId,
          };
          vp.setPointerCapture(e.pointerId);
          setIsPanning(true);
        }
      }
      return;
    }

    if (!canDraw) return;
    if (p.x < 0 || p.y < 0 || p.x > BOARD_W || p.y > BOARD_H) return;
    e.preventDefault();

    if (tool === 'sticky') {
      const id = 'st_' + rid();
      const item: BoardItem = {
        id,
        kind: 'sticky',
        by: me.id,
        x: Math.round(clamp(p.x - 100, 0, BOARD_W - 200)),
        y: Math.round(clamp(p.y - 20, 0, BOARD_H - 180)),
        r: Math.round(Math.random() * 60 - 30) / 10,
        c: stickyColor,
        text: '',
      };
      onLocalItemUpsert(item);
      undoRef.current.push({ kind: 'item', id });
      send('item:add', item);
      setFocusStickyId(id);
      setTool('move');
      return;
    }

    if (tool === 'stamp') {
      const id = 'sp_' + rid();
      const item: BoardItem = {
        id,
        kind: 'stamp',
        by: me.id,
        x: Math.round(clamp(p.x - 32, 0, BOARD_W - 70)),
        y: Math.round(clamp(p.y - 32, 0, BOARD_H - 70)),
        r: 0,
        e: stampEmoji,
      };
      onLocalItemUpsert(item);
      undoRef.current.push({ kind: 'item', id });
      send('item:add', item);
      return;
    }

    if (tool === 'erase') {
      erasingRef.current = true;
      vpRef.current?.setPointerCapture(e.pointerId);
      eraseAt(p);
      return;
    }

    const hl = tool === 'hl';
    vpRef.current?.setPointerCapture(e.pointerId);
    setActiveStroke({
      pts: [Math.round(p.x), Math.round(p.y)],
      c: penColor,
      w: hl ? 20 : penWidth,
      hl,
    });
  }

  function handleVpPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const p = toBoardPt(e.clientX, e.clientY);

    if (!dragging) {
      const now = Date.now();
      if (now - lastCursorSent.current >= 55) {
        lastCursorSent.current = now;
        send('cursor', { x: Math.round(p.x), y: Math.round(p.y) });
      }
    }

    if (panRef.current && vpRef.current) {
      vpRef.current.scrollLeft = panRef.current.l - (e.clientX - panRef.current.x);
      vpRef.current.scrollTop = panRef.current.t - (e.clientY - panRef.current.y);
      return;
    }

    if (erasingRef.current) {
      eraseAt(p);
      return;
    }

    if (activeStroke) {
      const a = activeStroke.pts;
      const lx = a[a.length - 2];
      const ly = a[a.length - 1];
      if (Math.hypot(p.x - lx, p.y - ly) < 2.5 / scale || a.length >= 2400) return;
      setActiveStroke({
        ...activeStroke,
        pts: [...a, Math.round(p.x), Math.round(p.y)],
      });
    }
  }

  function handleVpPointerUp() {
    if (panRef.current) {
      panRef.current = null;
      setIsPanning(false);
    }
    erasingRef.current = false;
    if (activeStroke) {
      const st: Stroke = {
        id: 'sk_' + rid(),
        by: me.id,
        c: activeStroke.c,
        w: activeStroke.w,
        hl: activeStroke.hl,
        pts: activeStroke.pts,
        at: Date.now(),
      };
      setActiveStroke(null);
      onLocalInkAdd(st);
      undoRef.current.push({ kind: 'ink', id: st.id });
      send('ink:add', st);
    }
  }

  function startDrag(e: React.PointerEvent, item: BoardItem) {
    if (tool !== 'move' || e.button > 0) return;
    if (item.kind === 'card' && item.by !== me.id) return;
    e.preventDefault();
    e.stopPropagation();
    const p = toBoardPt(e.clientX, e.clientY);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragging({
      id: item.id,
      x: item.x,
      y: item.y,
      dx: p.x - item.x,
      dy: p.y - item.y,
      pid: e.pointerId,
    });
  }

  function moveDrag(e: React.PointerEvent) {
    if (!dragging || e.pointerId !== dragging.pid) return;
    const p = toBoardPt(e.clientX, e.clientY);
    const nx = Math.round(clamp(p.x - dragging.dx, 0, BOARD_W - 80));
    const ny = Math.round(clamp(p.y - dragging.dy, 0, BOARD_H - 80));
    setDragging((d) => (d ? { ...d, x: nx, y: ny } : null));

    const now = Date.now();
    if (now - lastDragSent.current >= 45) {
      lastDragSent.current = now;
      send('item:drag', { id: dragging.id, x: nx, y: ny });
      send('cursor', { x: Math.round(p.x), y: Math.round(p.y) });
    }
  }

  function endDrag(e: React.PointerEvent) {
    if (!dragging || e.pointerId !== dragging.pid) return;
    const d = dragging;
    setDragging(null);
    send('item:drag', { id: d.id, x: d.x, y: d.y, done: true });
    const it = snap.items[d.id];
    if (it && (it.x !== d.x || it.y !== d.y)) {
      onLocalItemUpsert({ ...it, x: d.x, y: d.y });
      send('item:move', { id: d.id, x: d.x, y: d.y });
    }
  }

  function latestMood(uid: string): number {
    let bestRound = 0;
    let mood = 0;
    for (const c of Object.values(snap.checkins)) {
      if (c.by === uid && c.round >= bestRound) {
        bestRound = c.round;
        mood = clamp(c.mood, 1, 5);
      }
    }
    return mood;
  }

  const strokes = Object.values(snap.ink);
  const hlStrokes = strokes.filter((s) => s.hl);
  const penStrokes = strokes.filter((s) => !s.hl);

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : tool === 'pen' || tool === 'hl'
      ? 'cursor-crosshair'
      : tool === 'erase'
        ? 'cursor-cell'
        : tool === 'sticky' || tool === 'stamp'
          ? 'cursor-copy'
          : '';

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={vpRef}
        className={`absolute inset-0 overflow-auto overscroll-contain ${cursorClass}`}
        style={{ background: 'var(--bg)' }}
        onPointerDown={handleVpPointerDown}
        onPointerMove={handleVpPointerMove}
        onPointerUp={handleVpPointerUp}
        onPointerCancel={handleVpPointerUp}
        onPointerLeave={() => send('cursor', { clear: true })}
      >
        <div
          className="relative m-6"
          style={{ width: BOARD_W * scale, height: BOARD_H * scale }}
        >
          <div
            ref={boardRef}
            className="absolute left-0 top-0 origin-top-left rounded-[14px] border overflow-hidden"
            style={{
              width: BOARD_W,
              height: BOARD_H,
              transform: `scale(${scale})`,
              background:
                'var(--board) radial-gradient(var(--dot) 1.2px, transparent 1.4px) 0 0 / 24px 24px',
              borderColor: 'var(--line)',
              touchAction: tool !== 'move' ? 'none' : undefined,
            }}
          >
            {/* Items Layer */}
            <div
              className="absolute inset-0"
              style={{ pointerEvents: tool !== 'move' ? 'none' : undefined }}
            >
              {Object.values(snap.items).map((it) => {
                const isDraggingThis = dragging?.id === it.id;
                const rDrag = remoteDrags[it.id];
                const x = isDraggingThis ? dragging.x : rDrag ? rDrag.x : it.x;
                const y = isDraggingThis ? dragging.y : rDrag ? rDrag.y : it.y;

                if (it.kind === 'card') {
                  const person = snap.people[it.by];
                  const mine = it.by === me.id;
                  const pColor = PAL[sanitizeColor(person?.color)];
                  const mood = latestMood(it.by);
                  return (
                    <PersonCard
                      key={it.id}
                      item={it}
                      x={x}
                      y={y}
                      lifted={isDraggingThis}
                      person={person}
                      mine={mine}
                      isOwner={snap.room.owner === it.by}
                      color={pColor}
                      mood={mood}
                      curRound={curRound}
                      onRef={(el) => {
                        if (el) itemElsRef.current.set(it.id, el);
                        else itemElsRef.current.delete(it.id);
                      }}
                      onGripDown={(e) => startDrag(e, it)}
                      onGripMove={moveDrag}
                      onGripUp={endDrag}
                      onTasksChange={(tasks) => {
                        onLocalItemUpsert({ ...it, tasks });
                        send('card:tasks', { tasks });
                      }}
                    />
                  );
                }

                if (it.kind === 'sticky') {
                  const person = snap.people[it.by];
                  const canDelete = isHost || it.by === me.id;
                  return (
                    <StickyNote
                      key={it.id}
                      item={it}
                      x={x}
                      y={y}
                      lifted={isDraggingThis}
                      authorName={person?.name || 'Someone'}
                      canDelete={canDelete}
                      autoFocus={focusStickyId === it.id}
                      onAutoFocused={() => setFocusStickyId(null)}
                      onRef={(el) => {
                        if (el) itemElsRef.current.set(it.id, el);
                        else itemElsRef.current.delete(it.id);
                      }}
                      onGripDown={(e) => startDrag(e, it)}
                      onGripMove={moveDrag}
                      onGripUp={endDrag}
                      onTextChange={(text) => {
                        onLocalItemUpsert({ ...it, text });
                        send('item:text', { id: it.id, text });
                      }}
                      onDelete={() => {
                        onLocalItemDelete(it.id);
                        send('item:delete', { id: it.id });
                      }}
                    />
                  );
                }

                return (
                  <div
                    key={it.id}
                    data-item-id={it.id}
                    ref={(el) => {
                      if (el) itemElsRef.current.set(it.id, el);
                      else itemElsRef.current.delete(it.id);
                    }}
                    onPointerDown={(e) => startDrag(e, it)}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    className={`absolute text-[48px] leading-none p-1 select-none cursor-grab touch-none ${
                      isDraggingThis ? 'z-50 scale-105' : 'z-[3]'
                    }`}
                    style={{
                      left: x,
                      top: y,
                      filter: 'drop-shadow(0 3px 4px rgba(0,0,0,0.12))',
                    }}
                  >
                    {it.e || '⭐'}
                  </div>
                );
              })}
            </div>

            {/* SVG Ink Layer */}
            <svg
              viewBox={`0 0 ${BOARD_W} ${BOARD_H}`}
              className="absolute left-0 top-0 pointer-events-none"
              style={{ width: BOARD_W, height: BOARD_H }}
            >
              {hlStrokes.map((s) => (
                <path
                  key={s.id}
                  d={pathD(s.pts)}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  stroke={s.c === 'ink' ? 'var(--ink)' : PAL[sanitizeColor(s.c)]}
                  strokeWidth={s.w}
                  strokeOpacity={0.35}
                />
              ))}
              {penStrokes.map((s) => (
                <path
                  key={s.id}
                  d={pathD(s.pts)}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  stroke={s.c === 'ink' ? 'var(--ink)' : PAL[sanitizeColor(s.c)]}
                  strokeWidth={s.w}
                  strokeOpacity={1}
                />
              ))}
              {activeStroke && (
                <path
                  d={pathD(activeStroke.pts)}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  stroke={activeStroke.c === 'ink' ? 'var(--ink)' : PAL[sanitizeColor(activeStroke.c)]}
                  strokeWidth={activeStroke.w}
                  strokeOpacity={activeStroke.hl ? 0.35 : 1}
                />
              )}
            </svg>

            {/* Remote Cursors Layer */}
            <div className="absolute inset-0 pointer-events-none z-[60]">
              {Object.values(cursors).map((c) => (
                <div
                  key={c.connId}
                  className="absolute left-0 top-0 transition-transform duration-75 ease-linear"
                  style={{ transform: `translate(${c.x}px, ${c.y}px)` }}
                >
                  <svg width="20" height="20" viewBox="0 0 20 20">
                    <path
                      d="M2 2l6 16 2.4-6.6L17 9z"
                      fill={PAL[sanitizeColor(c.color)]}
                      stroke="#fff"
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span
                    className="absolute left-3.5 top-3.5 text-xs font-semibold px-1.5 py-0.5 rounded-md whitespace-nowrap"
                    style={{
                      background: PAL[sanitizeColor(c.color)],
                      color: 'var(--paperink)',
                    }}
                  >
                    {c.name || 'Someone'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Floating Tool Rail */}
      <div
        role="toolbar"
        aria-label="Board tools"
        className="absolute left-3.5 top-1/2 -translate-y-1/2 z-10 flex flex-col gap-0.5 p-1.5 rounded-xl border"
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--line)',
          boxShadow: 'var(--shadow)',
        }}
      >
        <ToolBtn active={tool === 'move'} title="Move and type (V)" onClick={() => setTool('move')}>
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 13V5.5a1.5 1.5 0 013 0V12m0-1V4.5a1.5 1.5 0 013 0V12m0-6.5a1.5 1.5 0 013 0V13m0-4.5a1.5 1.5 0 013 0V15a6 6 0 01-6 6h-2a6 6 0 01-5-2.7L4.3 15a1.6 1.6 0 012.6-1.8L8 14.5" />
          </svg>
        </ToolBtn>
        {canDraw && (
          <>
            <ToolBtn active={tool === 'pen'} title="Marker (P)" onClick={() => setTool('pen')}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M16.5 3.5a2.1 2.1 0 013 3L8 18l-4 1 1-4z" />
                <path d="M14.5 5.5l3 3" />
              </svg>
            </ToolBtn>
            <ToolBtn active={tool === 'hl'} title="Highlighter (H)" onClick={() => setTool('hl')}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 11l-4 4v3h3l4-4" />
                <path d="M9 11l6-6 4 4-6 6z" />
                <path d="M4 21h16" strokeWidth="3" opacity=".5" />
              </svg>
            </ToolBtn>
            <ToolBtn active={tool === 'erase'} title="Eraser (E)" onClick={() => setTool('erase')}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M7 21h12" />
                <path d="M4.5 14.5l9-9a2 2 0 012.8 0l3.2 3.2a2 2 0 010 2.8L12 19H8.5z" />
                <path d="M9 10l5.5 5.5" />
              </svg>
            </ToolBtn>
            <hr className="border-0 h-px my-1 mx-1.5" style={{ background: 'var(--line)' }} />
            <ToolBtn active={tool === 'sticky'} title="Sticky note (N)" onClick={() => setTool('sticky')}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                <path d="M4 4h16v10l-6 6H4z" />
                <path d="M14 20v-6h6" />
              </svg>
            </ToolBtn>
            <ToolBtn active={tool === 'stamp'} title="Stickers (S)" onClick={() => setTool('stamp')}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
              </svg>
            </ToolBtn>
            <hr className="border-0 h-px my-1 mx-1.5" style={{ background: 'var(--line)' }} />
            <ToolBtn active={false} title="Undo my last add (Ctrl+Z)" onClick={doUndo}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 14L4 9l5-5" />
                <path d="M4 9h10.5a5.5 5.5 0 010 11H11" />
              </svg>
            </ToolBtn>
          </>
        )}
      </div>

      {/* Sub-toolbar */}
      {tool !== 'move' && canDraw && (
        <div
          className="absolute left-[70px] top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-xl border grid gap-2 max-w-[220px]"
          style={{
            background: 'var(--panel)',
            borderColor: 'var(--line)',
            boxShadow: 'var(--shadow)',
          }}
        >
          {(tool === 'pen' || tool === 'hl') && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {(['ink', ...COLOR_KEYS] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-label={k === 'ink' ? 'dark marker' : `${CNAME[k]} marker`}
                    onClick={() => setPenColor(k)}
                    className="w-7 h-7 rounded-full cursor-pointer"
                    style={{
                      background: k === 'ink' ? 'var(--ink)' : PAL[k],
                      boxShadow:
                        penColor === k
                          ? '0 0 0 2px var(--panel), 0 0 0 4px var(--ink)'
                          : 'inset 0 0 0 1px rgba(0,0,0,0.08)',
                    }}
                  />
                ))}
              </div>
              {tool === 'pen' && (
                <div className="flex gap-1.5">
                  {[3, 5, 10].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setPenWidth(w)}
                      className="w-8 h-8 rounded-lg grid place-items-center cursor-pointer"
                      style={{
                        background: 'var(--panel2)',
                        boxShadow: penWidth === w ? 'inset 0 0 0 1.5px var(--ink)' : undefined,
                      }}
                    >
                      <span
                        className="block rounded-full"
                        style={{ width: w + 3, height: w + 3, background: 'var(--ink)' }}
                      />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {tool === 'sticky' && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {COLOR_KEYS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-label={`${CNAME[k]} note`}
                    onClick={() => setStickyColor(k)}
                    className="w-7 h-7 rounded-full cursor-pointer"
                    style={{
                      background: PAPER[k],
                      boxShadow:
                        stickyColor === k
                          ? '0 0 0 2px var(--panel), 0 0 0 4px var(--ink)'
                          : 'inset 0 0 0 1px rgba(0,0,0,0.08)',
                    }}
                  />
                ))}
              </div>
              <small className="font-semibold text-xs" style={{ color: 'var(--soft)' }}>
                Tap the board to place a note
              </small>
            </>
          )}

          {tool === 'stamp' && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {STICKERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStampEmoji(s)}
                    className="w-9 h-9 rounded-lg text-xl cursor-pointer"
                    style={{
                      background: 'var(--panel2)',
                      boxShadow: stampEmoji === s ? 'inset 0 0 0 1.5px var(--ink)' : undefined,
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <small className="font-semibold text-xs" style={{ color: 'var(--soft)' }}>
                Tap the board to stick it
              </small>
            </>
          )}

          {tool === 'erase' && (
            <small className="font-semibold text-xs" style={{ color: 'var(--soft)' }}>
              Drag over doodles, notes or stickers to erase them
            </small>
          )}
        </div>
      )}

      {/* Zoom Controls */}
      <div
        className="absolute right-3.5 bottom-3.5 z-10 flex items-center gap-0.5 p-1 rounded-[10px] border"
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--line)',
          boxShadow: 'var(--shadow)',
        }}
      >
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => setZoom(scale - 0.1)}
          className="w-8 h-8 rounded-md text-lg font-medium cursor-pointer hover:opacity-80"
        >
          −
        </button>
        <span className="text-xs font-semibold w-11 text-center" style={{ color: 'var(--soft)' }}>
          {Math.round(scale * 100)}%
        </span>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => setZoom(scale + 0.1)}
          className="w-8 h-8 rounded-md text-lg font-medium cursor-pointer hover:opacity-80"
        >
          +
        </button>
      </div>
    </div>
  );
}

function ToolBtn({
  active,
  title,
  onClick,
  children,
}: {
  active: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onClick}
      className="w-[42px] h-[42px] rounded-lg grid place-items-center cursor-pointer transition-colors"
      style={{
        background: active ? 'var(--btn)' : 'transparent',
        color: active ? 'var(--onbtn)' : 'var(--soft)',
      }}
    >
      {children}
    </button>
  );
}

function PersonCard({
  item,
  x,
  y,
  lifted,
  person,
  mine,
  isOwner,
  color,
  mood,
  curRound,
  onRef,
  onGripDown,
  onGripMove,
  onGripUp,
  onTasksChange,
}: {
  item: BoardItem;
  x: number;
  y: number;
  lifted: boolean;
  person?: Participant;
  mine: boolean;
  isOwner: boolean;
  color: string;
  mood: number;
  curRound: number;
  onRef: (el: HTMLDivElement | null) => void;
  onGripDown: (e: React.PointerEvent) => void;
  onGripMove: (e: React.PointerEvent) => void;
  onGripUp: (e: React.PointerEvent) => void;
  onTasksChange: (tasks: Task[]) => void;
}) {
  const [newTask, setNewTask] = useState('');
  const tasks = item.tasks ?? [];

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const v = newTask.trim().slice(0, 80);
    if (!v) return;
    setNewTask('');
    onTasksChange([...tasks, { id: rid(), t: v, done: false, dr: 0 }].slice(0, 40));
  }

  function toggleTask(tid: string) {
    onTasksChange(
      tasks.map((t) =>
        t.id === tid ? { ...t, done: !t.done, dr: !t.done ? curRound : 0 } : t,
      ),
    );
  }

  function removeTask(tid: string) {
    onTasksChange(tasks.filter((t) => t.id !== tid));
  }

  return (
    <div
      ref={onRef}
      data-item-id={item.id}
      className={`absolute w-[300px] rounded-[14px] border p-3.5 ${lifted ? 'z-50' : 'z-[1]'}`}
      style={{
        left: x,
        top: y,
        background: 'var(--card)',
        borderColor: 'var(--line)',
        boxShadow: lifted ? 'var(--shadow2)' : 'var(--shadow)',
      }}
    >
      <div
        onPointerDown={mine ? onGripDown : undefined}
        onPointerMove={mine ? onGripMove : undefined}
        onPointerUp={mine ? onGripUp : undefined}
        onPointerCancel={mine ? onGripUp : undefined}
        className={`flex items-center gap-2 -mx-1.5 -mt-1 mb-1.5 px-1.5 py-1 rounded-lg select-none ${
          mine ? 'cursor-grab touch-none' : ''
        }`}
      >
        <span
          className="w-7 h-7 rounded-full grid place-items-center text-[13px] font-semibold shrink-0"
          style={{ background: color, color: 'var(--paperink)' }}
        >
          {initial(person?.name)}
        </span>
        <b className="text-[17px] font-semibold truncate">{person?.name || 'Someone'}</b>
        {mine && (
          <em
            className="not-italic text-[11px] font-semibold rounded px-1.5 py-0.5"
            style={{ background: 'var(--panel2)', color: 'var(--soft)' }}
          >
            you
          </em>
        )}
        {isOwner && (
          <em
            className="not-italic text-[11px] font-semibold rounded px-1.5 py-0.5 whitespace-nowrap"
            style={{
              background: 'light-dark(#f1e7cf, #3a3224)',
              color: 'light-dark(#7a5d1c, #e3c88d)',
            }}
          >
            👑 host
          </em>
        )}
        {mood > 0 && (
          <span className="ml-auto text-xl" title={`Latest check-in: ${MOODS[mood - 1][1]}`}>
            {MOODS[mood - 1][0]}
          </span>
        )}
      </div>

      <ul className="list-none m-0 p-0 grid">
        {tasks.length === 0 && !mine && (
          <li className="text-sm py-2" style={{ color: 'var(--soft)' }}>
            Nothing listed yet
          </li>
        )}
        {tasks.map((t) => (
          <li
            key={t.id}
            className="flex items-center gap-2.5 min-h-9 text-[15px] border-b last:border-b-0"
            style={{ borderColor: 'var(--line)' }}
          >
            {mine ? (
              <button
                type="button"
                aria-pressed={t.done}
                aria-label="Mark done"
                onClick={() => toggleTask(t.id)}
                className="w-5 h-5 shrink-0 rounded-md border-[1.5px] grid place-items-center text-xs font-bold cursor-pointer"
                style={{
                  background: t.done ? color : 'var(--card)',
                  borderColor: t.done ? color : 'var(--line2)',
                  color: t.done ? 'var(--paperink)' : 'transparent',
                }}
              >
                ✓
              </button>
            ) : (
              <span
                className="w-5 h-5 shrink-0 rounded-md border-[1.5px] grid place-items-center text-xs font-bold"
                style={{
                  background: t.done ? color : 'var(--card)',
                  borderColor: t.done ? color : 'var(--line2)',
                  color: t.done ? 'var(--paperink)' : 'transparent',
                }}
              >
                ✓
              </span>
            )}
            <span
              className={`flex-1 break-words ${t.done ? 'line-through' : ''}`}
              style={{ color: t.done ? 'var(--faint)' : 'var(--ink)' }}
            >
              {t.t}
            </span>
            {mine && (
              <button
                type="button"
                aria-label="Remove to-do"
                onClick={() => removeTask(t.id)}
                className="w-6 h-6 rounded-md text-base shrink-0 cursor-pointer hover:opacity-80"
                style={{ color: 'var(--faint)' }}
              >
                ×
              </button>
            )}
          </li>
        ))}
      </ul>

      {mine && (
        <form onSubmit={handleAdd} className="flex gap-1.5 mt-2">
          <input
            value={newTask}
            onChange={(e) => setNewTask(e.target.value)}
            maxLength={80}
            placeholder="+ add a to-do"
            aria-label="Add a to-do"
            className="flex-1 h-[38px] rounded-lg border px-2.5 text-sm outline-none"
            style={{
              background: 'var(--card)',
              borderColor: 'var(--line)',
              color: 'var(--ink)',
            }}
          />
          <button
            type="submit"
            className="h-[38px] px-3 rounded-lg font-semibold text-sm cursor-pointer"
            style={{ background: 'var(--panel2)', color: 'var(--ink)' }}
          >
            Add
          </button>
        </form>
      )}
    </div>
  );
}

function StickyNote({
  item,
  x,
  y,
  lifted,
  authorName,
  canDelete,
  autoFocus,
  onAutoFocused,
  onRef,
  onGripDown,
  onGripMove,
  onGripUp,
  onTextChange,
  onDelete,
}: {
  item: BoardItem;
  x: number;
  y: number;
  lifted: boolean;
  authorName: string;
  canDelete: boolean;
  autoFocus: boolean;
  onAutoFocused: () => void;
  onRef: (el: HTMLDivElement | null) => void;
  onGripDown: (e: React.PointerEvent) => void;
  onGripMove: (e: React.PointerEvent) => void;
  onGripUp: (e: React.PointerEvent) => void;
  onTextChange: (text: string) => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(item.text ?? '');
  const [focused, setFocused] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!focused) {
      setDraft(item.text ?? '');
    }
  }, [item.text, focused]);

  useEffect(() => {
    if (autoFocus && taRef.current) {
      taRef.current.focus();
      onAutoFocused();
    }
  }, [autoFocus, onAutoFocused]);

  function scheduleSave(val: string) {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onTextChange(val.slice(0, 280));
    }, 400);
  }

  function flushSave(val: string) {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
      onTextChange(val.slice(0, 280));
    }
  }

  return (
    <div
      ref={onRef}
      data-item-id={item.id}
      className={`absolute w-[200px] px-3 pt-1.5 pb-3 rounded-[3px] ${lifted ? 'z-50' : 'z-[2]'}`}
      style={{
        left: x,
        top: y,
        background: PAPER[sanitizeColor(item.c)],
        color: 'var(--paperink)',
        transform: `rotate(${clamp(item.r || 0, -6, 6)}deg)`,
        boxShadow: lifted
          ? 'var(--shadow2)'
          : '0 1px 2px rgba(0,0,0,0.06), 0 10px 20px -10px rgba(0,0,0,0.18)',
      }}
    >
      <div
        onPointerDown={onGripDown}
        onPointerMove={onGripMove}
        onPointerUp={onGripUp}
        onPointerCancel={onGripUp}
        className="flex items-center justify-between text-[11px] font-semibold min-h-[26px] cursor-grab touch-none select-none"
        style={{ color: 'rgba(29,29,31,0.5)' }}
      >
        <span className="truncate">{authorName}</span>
        {canDelete && (
          <button
            type="button"
            aria-label="Delete note"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onDelete}
            className="w-6 h-6 rounded text-base grid place-items-center cursor-pointer hover:bg-black/5"
            style={{ color: 'rgba(29,29,31,0.45)' }}
          >
            ×
          </button>
        )}
      </div>
      <textarea
        ref={taRef}
        value={draft}
        maxLength={280}
        placeholder="Write something…"
        aria-label="Sticky note"
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          flushSave(draft);
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          scheduleSave(e.target.value);
        }}
        className="block w-full h-[132px] border-0 bg-transparent resize-none text-base font-medium leading-snug p-0 outline-none placeholder:text-black/35"
        style={{ color: 'var(--paperink)' }}
      />
    </div>
  );
}
