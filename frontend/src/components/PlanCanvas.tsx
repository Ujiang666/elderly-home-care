import { useEffect, useRef, useState } from "react";
import type { DragEvent, PointerEvent as ReactPointerEvent } from "react";
import { CATEGORY_COLOR, sketchDataUrl } from "../data/catalog";
import { snapWallPoint, type Guide } from "../lib/engineBridge";
import type { CanvasMode, Device, FurnitureType, Layout, Wall } from "../types";

/** 需求规格 UC-F3：默认网格 0.5 m；按住 Alt 切换 10 cm 微调 */
export const GRID_MAIN = 50;
export const GRID_FINE = 10;
/** 端点捕捉半径（cm），即 Home3D constraintEngine 的 CORNER_SNAP_THRESHOLD */
export const SNAP_RADIUS = 15;

interface Props {
  layout: Layout;
  types: FurnitureType[];
  devices: Device[];
  selectedId: string | null;
  selectedWallId: string | null;
  mode: CanvasMode;
  pendingType: string | null;
  elderMode: boolean;
  showFps: boolean;
  onSelect: (id: string | null) => void;
  onSelectWall: (id: string | null) => void;
  onMoveItem: (id: string, x: number, y: number) => void;
  /** 拖动结束，from 为拖动前的中心点（碰撞无法避让时放回原处） */
  onMoveEnd: (id: string, from: { x: number; y: number }, to: { x: number; y: number }) => void;
  onAddWall: (wall: { x1: number; y1: number; x2: number; y2: number }) => void;
  onAddRoom: (rect: { x: number; y: number; w: number; h: number }) => void;
  onPlace: (x: number, y: number, typeId?: string) => void;
}

interface Pt {
  x: number;
  y: number;
}

const sketchCache = new Map<string, HTMLImageElement>();
function sketchImage(typeId: string, category: string, redraw: () => void): HTMLImageElement | null {
  const key = `${typeId}|${category}`;
  let img = sketchCache.get(key);
  if (!img) {
    img = new Image();
    img.onload = redraw;
    img.src = sketchDataUrl(typeId, category);
    sketchCache.set(key, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export default function PlanCanvas(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef({ scale: 1, ox: 0, oy: 0 });
  const dragRef = useRef<{ id: string; dx: number; dy: number; moved: boolean; from: Pt; to: Pt } | null>(null);
  const guidesRef = useRef<Guide[]>([]);
  const draftRef = useRef<{ x1: number; y1: number; x2: number; y2: number; kind: "wall" | "room" } | null>(null);
  const hoverRef = useRef<Pt | null>(null);
  const fineRef = useRef(false);
  const drawRef = useRef<() => void>(() => {});
  const fpsRef = useRef({ frames: 0, last: performance.now(), drawMs: 0, draws: 0 });
  const [fps, setFps] = useState({ fps: 0, drawMs: 0 });
  const [scaleText, setScaleText] = useState("1.00");

  const typeOf = (typeId: string): FurnitureType | undefined => props.types.find((t) => t.typeId === typeId);
  const step = () => (fineRef.current ? GRID_FINE : GRID_MAIN);
  const snap = (v: number, s = step()) => Math.round(v / s) * s;

  /** 墙体 / 房间端点：Home3D resolveWallEndpoint（角点吸附 → 网格 + 对齐），同时记下引导线用于绘制 */
  const snapPoint = (p: Pt, layout: Layout): Pt => {
    const r = snapWallPoint(p, layout, props.types, step());
    guidesRef.current = r.guides;
    return { x: r.x, y: r.y };
  };

  const draw = () => {
    const t0 = performance.now();
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = stage.clientWidth;
    const ch = stage.clientHeight;
    if (cw === 0 || ch === 0) return;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#eef1f6";
    ctx.fillRect(0, 0, cw, ch);

    const L = props.layout.canvas;
    const scale = Math.min((cw - 24) / L.width, (ch - 24) / L.height);
    const ox = (cw - L.width * scale) / 2;
    const oy = (ch - L.height * scale) / 2;
    viewRef.current = { scale, ox, oy };

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(ox, oy, L.width * scale, L.height * scale);
    ctx.strokeStyle = "#dbe2ee";
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oy + 0.5, L.width * scale - 1, L.height * scale - 1);

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    // 网格：主网格 50 cm，按住 Alt 时显示 10 cm 细网格
    const g = fineRef.current && props.mode !== "select" ? GRID_FINE : GRID_MAIN;
    ctx.strokeStyle = "#eef2f8";
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (let x = 0; x <= L.width; x += g) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, L.height);
    }
    for (let y = 0; y <= L.height; y += g) {
      ctx.moveTo(0, y);
      ctx.lineTo(L.width, y);
    }
    ctx.stroke();

    // 房间
    props.layout.rooms.forEach((r) => {
      ctx.fillStyle = "rgba(248,250,253,0.92)";
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = "#cfd8e6";
      ctx.lineWidth = 1 / scale;
      ctx.setLineDash([4 / scale, 4 / scale]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.setLineDash([]);
      ctx.fillStyle = "#8a96a8";
      ctx.font = `600 ${14 / Math.max(scale, 0.6)}px 'Microsoft YaHei', sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(`${r.name}  ${(r.w / 100).toFixed(1)}×${(r.h / 100).toFixed(1)} m`, r.x + 12, r.y + 14);
    });

    // 墙体
    props.layout.walls.forEach((w) => {
      const sel = w.id === props.selectedWallId;
      ctx.strokeStyle = sel ? "#2563eb" : "#a9b4c4";
      ctx.lineWidth = w.thickness;
      ctx.lineCap = "square";
      ctx.beginPath();
      ctx.moveTo(w.x1, w.y1);
      ctx.lineTo(w.x2, w.y2);
      ctx.stroke();
    });

    // 家具：大件先画，小件在上
    const sorted = [...props.layout.furniture].sort((a, b) => b.w * b.h - a.w * a.h);
    for (const item of sorted) {
      const t = typeOf(item.typeId);
      const category = t?.category ?? "家具";
      const color = CATEGORY_COLOR[category] ?? CATEGORY_COLOR["家具"];
      const device = item.deviceId ? props.devices.find((d) => d.deviceId === item.deviceId) : undefined;

      ctx.save();
      ctx.translate(item.x, item.y);
      ctx.rotate((item.rotation * Math.PI) / 180);
      const x0 = -item.w / 2;
      const y0 = -item.h / 2;
      ctx.fillStyle = color.fill;
      ctx.strokeStyle = color.line;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(x0, y0, item.w, item.h, Math.min(6, Math.min(item.w, item.h) / 4));
      ctx.fill();
      ctx.stroke();

      // 示意图
      const img = sketchImage(item.typeId, category, () => drawRef.current());
      const iconSize = Math.min(item.w, item.h) * 0.8;
      const label = item.name ?? t?.name ?? item.typeId;
      const showLabel = item.w >= 60 && item.h >= 40;
      if (img && iconSize >= 10) {
        const s = showLabel ? Math.min(iconSize, item.h * 0.45, 48) : iconSize;
        ctx.globalAlpha = 0.85;
        ctx.drawImage(img, -s / 2, showLabel ? -s / 2 - item.h * 0.1 : -s / 2, s, s);
        ctx.globalAlpha = 1;
      }
      if (showLabel) {
        const fontSize = Math.max(9, Math.min(14, (item.w / Math.max(3, label.length)) * 1.6));
        ctx.fillStyle = "#1f2937";
        ctx.font = `500 ${fontSize}px 'Microsoft YaHei', sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, 0, item.h * 0.28);
      }
      if (device) {
        ctx.beginPath();
        ctx.arc(item.w / 2 - 4, -item.h / 2 + 4, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = device.online ? "#16a34a" : "#dc2626";
        ctx.fill();
      }
      if (item.id === props.selectedId) {
        ctx.strokeStyle = "#2563eb";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 3]);
        ctx.strokeRect(x0 - 3, y0 - 3, item.w + 6, item.h + 6);
        ctx.setLineDash([]);
        ctx.fillStyle = "#2563eb";
        // 朝向标记：指示 0° 的“上边”，便于看清旋转角
        ctx.beginPath();
        ctx.moveTo(0, y0 - 12);
        ctx.lineTo(-5, y0 - 5);
        ctx.lineTo(5, y0 - 5);
        ctx.fill();
      }
      ctx.restore();
    }

    // 绘制中的墙 / 房间
    const draft = draftRef.current;
    if (draft) {
      ctx.strokeStyle = "#2563eb";
      ctx.fillStyle = "rgba(37,99,235,0.08)";
      ctx.lineWidth = 2 / scale;
      ctx.setLineDash([8 / scale, 4 / scale]);
      ctx.beginPath();
      if (draft.kind === "wall") {
        ctx.moveTo(draft.x1, draft.y1);
        ctx.lineTo(draft.x2, draft.y2);
        ctx.stroke();
      } else {
        const x = Math.min(draft.x1, draft.x2), y = Math.min(draft.y1, draft.y2);
        ctx.rect(x, y, Math.abs(draft.x2 - draft.x1), Math.abs(draft.y2 - draft.y1));
        ctx.fill();
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = "#2563eb";
      ctx.font = `500 ${12 / Math.max(scale, 0.6)}px 'Microsoft YaHei', sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      const text =
        draft.kind === "wall"
          ? `${Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1).toFixed(0)} cm`
          : `${Math.abs(draft.x2 - draft.x1)} × ${Math.abs(draft.y2 - draft.y1)} cm`;
      ctx.fillText(text, draft.x2 + 8, draft.y2 - 4);
    }

    // 布放预览
    const hover = hoverRef.current;
    if (props.mode === "place" && props.pendingType && hover) {
      const t = typeOf(props.pendingType);
      if (t) {
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = (CATEGORY_COLOR[t.category] ?? CATEGORY_COLOR["家具"]).fill;
        ctx.strokeStyle = "#2563eb";
        ctx.lineWidth = 1.5 / scale;
        ctx.fillRect(hover.x - t.defaultSize.w / 2, hover.y - t.defaultSize.h / 2, t.defaultSize.w, t.defaultSize.h);
        ctx.strokeRect(hover.x - t.defaultSize.w / 2, hover.y - t.defaultSize.h / 2, t.defaultSize.w, t.defaultSize.h);
        ctx.globalAlpha = 1;
      }
    }
    if ((props.mode === "wall" || props.mode === "room") && hover && !draft) {
      ctx.fillStyle = "#2563eb";
      ctx.beginPath();
      ctx.arc(hover.x, hover.y, 4 / scale, 0, Math.PI * 2);
      ctx.fill();
    }

    // 吸附引导线（来自 Home3D 约束引擎）
    if ((props.mode === "wall" || props.mode === "room") && (draft || hover) && guidesRef.current.length) {
      ctx.strokeStyle = "rgba(236,72,153,0.75)";
      ctx.lineWidth = 1 / scale;
      ctx.setLineDash([6 / scale, 4 / scale]);
      ctx.beginPath();
      for (const g of guidesRef.current) {
        if (g.type === "v") {
          ctx.moveTo(g.pos, 0);
          ctx.lineTo(g.pos, L.height);
        } else if (g.type === "h") {
          ctx.moveTo(0, g.pos);
          ctx.lineTo(L.width, g.pos);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();

    const f = fpsRef.current;
    f.drawMs += performance.now() - t0;
    f.draws += 1;
  };

  drawRef.current = draw;

  useEffect(() => {
    drawRef.current();
  }, [props.layout, props.selectedId, props.selectedWallId, props.mode, props.devices, props.pendingType, props.types]);

  useEffect(() => {
    const ro = new ResizeObserver(() => {
      drawRef.current();
      setScaleText((1 / (viewRef.current.scale || 1)).toFixed(2));
    });
    const el = stageRef.current;
    if (el) ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Alt 键切换细网格
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (fineRef.current !== e.altKey) {
        fineRef.current = e.altKey;
        drawRef.current();
      }
      if (e.key === "Alt") e.preventDefault();
    };
    window.addEventListener("keydown", on);
    window.addEventListener("keyup", on);
    return () => {
      window.removeEventListener("keydown", on);
      window.removeEventListener("keyup", on);
    };
  }, []);

  // FPS 计数（?fps=1 时显示）：统计浏览器每秒实际完成的帧数和平均重绘耗时
  useEffect(() => {
    if (!props.showFps) return;
    let raf = 0;
    const loop = (now: number) => {
      const f = fpsRef.current;
      f.frames += 1;
      if (now - f.last >= 1000) {
        setFps({ fps: Math.round((f.frames * 1000) / (now - f.last)), drawMs: f.draws ? f.drawMs / f.draws : 0 });
        f.frames = 0;
        f.draws = 0;
        f.drawMs = 0;
        f.last = now;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [props.showFps]);

  const toCm = (clientX: number, clientY: number): Pt => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const { scale, ox, oy } = viewRef.current;
    return { x: (clientX - rect.left - ox) / scale, y: (clientY - rect.top - oy) / scale };
  };

  const hitItem = (p: Pt): string | null => {
    // 与绘制顺序相反：小件在上，先命中
    const items = [...props.layout.furniture].sort((a, b) => a.w * a.h - b.w * b.h);
    for (const item of items) {
      const dx = p.x - item.x;
      const dy = p.y - item.y;
      const rad = (-item.rotation * Math.PI) / 180;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      if (Math.abs(lx) <= item.w / 2 && Math.abs(ly) <= item.h / 2) return item.id;
    }
    return null;
  };

  const hitWall = (p: Pt): Wall | null => {
    const tol = Math.max(8, 6 / viewRef.current.scale);
    for (const w of props.layout.walls) {
      const vx = w.x2 - w.x1, vy = w.y2 - w.y1;
      const len2 = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - w.x1) * vx + (p.y - w.y1) * vy) / len2));
      const d = Math.hypot(p.x - (w.x1 + t * vx), p.y - (w.y1 + t * vy));
      if (d <= w.thickness / 2 + tol) return w;
    }
    return null;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    fineRef.current = e.altKey;
    const p = toCm(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (props.elderMode) {
      props.onSelect(hitItem(p));
      return;
    }
    if (props.mode === "wall" || props.mode === "room") {
      const sp = snapPoint(p, props.layout);
      draftRef.current = { x1: sp.x, y1: sp.y, x2: sp.x, y2: sp.y, kind: props.mode };
      drawRef.current();
      return;
    }
    if (props.mode === "place") {
      props.onPlace(snap(p.x), snap(p.y));
      return;
    }
    const hit = hitItem(p);
    if (hit) {
      const item = props.layout.furniture.find((f) => f.id === hit)!;
      dragRef.current = { id: hit, dx: p.x - item.x, dy: p.y - item.y, moved: false, from: { x: item.x, y: item.y }, to: { x: item.x, y: item.y } };
      props.onSelect(hit);
      props.onSelectWall(null);
      return;
    }
    const wall = hitWall(p);
    props.onSelect(null);
    props.onSelectWall(wall?.id ?? null);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    fineRef.current = e.altKey;
    const p = toCm(e.clientX, e.clientY);
    const draft = draftRef.current;
    if (draft) {
      const sp = snapPoint(p, props.layout);
      draft.x2 = sp.x;
      draft.y2 = sp.y;
      drawRef.current();
      return;
    }
    const drag = dragRef.current;
    if (drag) {
      const nx = snap(p.x - drag.dx), ny = snap(p.y - drag.dy);
      const item = props.layout.furniture.find((f) => f.id === drag.id);
      if (item && (item.x !== nx || item.y !== ny)) {
        drag.moved = true;
        drag.to = { x: nx, y: ny };
        props.onMoveItem(drag.id, nx, ny);
      }
      return;
    }
    if (props.mode !== "select") {
      hoverRef.current = props.mode === "place" ? { x: snap(p.x), y: snap(p.y) } : snapPoint(p, props.layout);
      drawRef.current();
    }
  };

  const onPointerUp = () => {
    const draft = draftRef.current;
    if (draft) {
      if (draft.kind === "wall") {
        if (Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) >= 30) props.onAddWall({ x1: draft.x1, y1: draft.y1, x2: draft.x2, y2: draft.y2 });
      } else {
        const x = Math.min(draft.x1, draft.x2), y = Math.min(draft.y1, draft.y2);
        const w = Math.abs(draft.x2 - draft.x1), h = Math.abs(draft.y2 - draft.y1);
        if (w >= 100 && h >= 100) props.onAddRoom({ x, y, w, h });
        else if (w > 0 || h > 0) props.onAddRoom({ x, y, w: 0, h: 0 });
      }
      draftRef.current = null;
      guidesRef.current = [];
      drawRef.current();
    }
    if (dragRef.current?.moved) props.onMoveEnd(dragRef.current.id, dragRef.current.from, dragRef.current.to);
    dragRef.current = null;
  };

  const onDragOver = (e: DragEvent<HTMLCanvasElement>) => {
    if (props.elderMode || !e.dataTransfer.types.includes("text/x-furniture-type")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (e: DragEvent<HTMLCanvasElement>) => {
    const typeId = e.dataTransfer.getData("text/x-furniture-type");
    if (!typeId || props.elderMode) return;
    e.preventDefault();
    const p = toCm(e.clientX, e.clientY);
    props.onPlace(snap(p.x, e.altKey ? GRID_FINE : GRID_MAIN), snap(p.y, e.altKey ? GRID_FINE : GRID_MAIN), typeId);
  };

  const modeHint =
    props.mode === "room"
      ? "画房间：按住拖出矩形（≥1 m×1 m）"
      : props.mode === "wall"
        ? "画墙：按住从起点拖到终点（须在房间内）"
        : props.mode === "place"
          ? "布放：在图上点一下，或从家具库直接拖进来"
          : "选择：拖动家具 · Delete 删除 · R 转 15° · Shift+R 转 90°";

  return (
    <div className="stage-wrap">
      <div className="stage-bar">
        <span title={`1 px ≈ ${scaleText} cm`}>
          画布 {props.layout.canvas.width} × {props.layout.canvas.height} cm
        </span>
        <span>·</span>
        <span>网格 {GRID_MAIN / 100} m（Alt：{GRID_FINE} cm）· 角点捕捉 {SNAP_RADIUS} cm · 碰撞避让</span>
        <span className="spacer" />
        <span>{props.elderMode ? "老人视图：点设备查看与控制" : modeHint}</span>
      </div>
      <div className={`stage ${props.mode !== "select" && !props.elderMode ? "hint-draw" : ""}`} ref={stageRef}>
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => {
            hoverRef.current = null;
            guidesRef.current = [];
            if (props.mode !== "select") drawRef.current();
          }}
          onDragOver={onDragOver}
          onDrop={onDrop}
        />
        {props.showFps && (
          <div className="fps">
            {fps.fps} FPS · 重绘 {fps.drawMs.toFixed(1)} ms · {props.layout.furniture.length} 件
          </div>
        )}
      </div>
    </div>
  );
}
