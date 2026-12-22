// 路线 B 的核心适配器：Home3D 设计对象（useDesignStore.objects） ⇄ 本项目整屋布局（Layout）。
// Layout ⇄ 后端（按房间存储）的换算仍由 api/adapter.ts 负责，所以这里只做“图元形状”的转换，不碰网络。
//
// Home3D 图元约定（沿用原仓库）：
//   wall:      { type:'wall', start:[x,y], end:[x,y], thickness }
//   其余图元:   { x, y = 中心点, width, height = 平面尺寸, depth = 3D 高度, rotation }
// 本组新增：
//   room:      { type:'room', name, x, y(中心), width, height }      —— 后端的房间
//   device:    { type:'device', typeId, deviceType, deviceId, ... }  —— 关联设备的图元（灯、空调、窗帘、传感器）
//   furniture: { type:'furniture', typeId, ... }                     —— 纯家具
//   door/window 增加 elevation（离地高度）
import { dedupeWalls, fitCanvas, normAngle, OPENING_DEFAULTS } from "../api/adapter";
import type { FurnitureItem, FurnitureType, Layout, Opening, OpeningKind, Room, Wall } from "../types";
import { presetFor, ROOM_COLORS } from "./presets";

export type DesignType = "room" | "wall" | "door" | "window" | "furniture" | "device";

export interface DesignObject {
  id: string;
  type: DesignType;
  roomId?: string;
  polygon?: [number,number][];
  name?: string;
  zIndex?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  depth?: number;
  rotation?: number;
  elevation?: number;
  start?: [number, number];
  end?: [number, number];
  thickness?: number;
  typeId?: string;
  deviceType?: string;
  subType?: string;
  color?: string;
  deviceId?: string | null;
  attachedTo?: string | null;
  [key: string]: unknown;
}

const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export function nearestWall(x: number, y: number, walls: DesignObject[], maxDist: number): DesignObject | null {
  let best: DesignObject | null = null;
  let bestD = maxDist;
  for (const w of walls) {
    if (w.type !== "wall" || !w.start || !w.end) continue;
    const [ax, ay] = w.start;
    const [bx, by] = w.end;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
    const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
    if (d <= bestD) {
      bestD = d;
      best = w;
    }
  }
  return best;
}

export function furnitureToObject(f: FurnitureItem, t: FurnitureType | undefined, zIndex: number): DesignObject {
  const p = presetFor(t);
  const tableLamp = p.subType === "light" && /床头|台灯|落地/.test(f.name ?? "");
  return {
    id: f.id,
    type: t?.deviceType ? "device" : "furniture",
    typeId: f.typeId,
    deviceType: t?.deviceType,
    subType: p.subType,
    name: f.name ?? t?.name ?? f.typeId,
    x: f.x,
    y: f.y,
    width: f.w,
    height: f.h,
    depth: f.modelHeight ?? t?.modelHeight ?? (tableLamp ? 60 : p.depth),
    elevation: f.elevation ?? t?.elevation ?? (tableLamp ? 55 : p.elevation),
    rotation: f.rotation,
    color: p.color,
    deviceId: f.deviceId ?? null,
    zIndex,
  };
}

function openingToObject(o: Opening, walls: DesignObject[], zIndex: number): DesignObject {
  // 相邻房间共用的墙读取时会去重，原来吸附的墙 ID 可能不在了：按位置重新找最近的墙
  let attachedTo = o.attachedTo ?? null;
  if (!attachedTo || !walls.some((w) => w.id === attachedTo)) attachedTo = nearestWall(o.x, o.y, walls, 3)?.id ?? null;
  return {
    id: o.id,
    type: o.kind,
    subType: o.kind,
    name: o.name,
    x: o.x,
    y: o.y,
    width: o.w,
    height: o.h,
    depth: o.height3d,
    elevation: o.elevation,
    rotation: o.rotation,
    attachedTo,
    color: o.kind === "door" ? "#92400E" : "#0EA5E9",
    zIndex,
  };
}

/** 后端读出的整屋布局 → Home3D 设计对象 */
export function layoutToObjects(layout: Layout, types: FurnitureType[]): DesignObject[] {
  const typeById = new Map(types.map((t) => [t.typeId, t]));
  const objs: DesignObject[] = [];
  layout.rooms.forEach((r, i) =>
    // 房间和家具的数据库编号可能相同，画布使用独立的房间标识。
    objs.push({ id: `room:${r.id}`, roomId: r.id, polygon:r.polygon, type: "room", name: r.name, x: r.x + r.w / 2, y: r.y + r.h / 2, width: r.w, height: r.h, color: ROOM_COLORS[i % ROOM_COLORS.length], zIndex: -1000 + i, locked: true }),
  );
  let z = 0;
  for (const w of layout.walls) objs.push({ id: w.id, type: "wall", name: "墙体", start: [w.x1, w.y1], end: [w.x2, w.y2], thickness: w.thickness, zIndex: z++ });
  const walls = objs.filter((o) => o.type === "wall");
  for (const o of layout.openings) objs.push(openingToObject(o, walls, z++));
  for (const f of layout.furniture) objs.push(furnitureToObject(f, typeById.get(f.typeId), z++));
  return objs;
}

export function roomsOf(objects: DesignObject[]): Room[] {
  return objects
    .filter((o) => o.type === "room")
    .map((o) => {
      const w = Math.round(n(o.width, 100));
      const h = Math.round(n(o.height, 100));
      return { polygon:o.polygon, id: o.roomId ?? o.id, name: o.name ?? "房间", x: Math.round(n(o.x) - w / 2), y: Math.round(n(o.y) - h / 2), w, h };
    });
}

import {contains} from "./polygon";
export function roomAt(rooms: Room[], x: number, y: number): Room | undefined {
  return rooms.find((r) => contains(r,x,y));
}

/** Home3D 设计对象 → 整屋布局（保存前调用；房间归属按中心点重新计算） */
export function objectsToLayout(objects: DesignObject[], roomVersions: Record<string, number>): Layout {
  const rooms = roomsOf(objects);
  const walls: Wall[] = objects
    .filter((o) => o.type === "wall" && o.start && o.end)
    .map((o) => ({ id: o.id, x1: o.start![0], y1: o.start![1], x2: o.end![0], y2: o.end![1], thickness: n(o.thickness, 12) }));
  const openings: Opening[] = objects
    .filter((o) => o.type === "door" || o.type === "window")
    .map((o) => {
      const kind = o.type as OpeningKind;
      const x = n(o.x), y = n(o.y);
      return {
        id: o.id,
        kind,
        roomId: roomAt(rooms, x, y)?.id ?? "",
        x,
        y,
        w: n(o.width, 90),
        h: n(o.height, 12),
        rotation: normAngle(n(o.rotation)),
        height3d: n(o.depth, OPENING_DEFAULTS[kind].height3d),
        elevation: n(o.elevation, OPENING_DEFAULTS[kind].elevation),
        name: o.name,
        attachedTo: o.attachedTo ?? null,
      };
    });
  const furniture: FurnitureItem[] = objects
    .filter((o) => (o.type === "furniture" || o.type === "device") && o.typeId)
    .map((o) => {
      const x = n(o.x), y = n(o.y);
      return {
        id: o.id,
        typeId: o.typeId!,
        roomId: roomAt(rooms, x, y)?.id ?? "",
        x,
        y,
        w: Math.max(1, n(o.width, 50)),
        h: Math.max(1, n(o.height, 50)),
        modelHeight: o.depth,
        elevation: o.elevation,
        rotation: normAngle(Math.round(n(o.rotation) / 15) * 15),
        deviceId: o.deviceId ?? undefined,
        name: o.name,
      };
    });
  return { unit: "cm", canvas: fitCanvas(rooms), rooms, walls: dedupeWalls(walls), furniture, openings, roomVersions };
}
