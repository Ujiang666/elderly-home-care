// 前端整屋模型 ⇄ 后端按房间存储模型 的换算（纯函数，无网络）。
// 规则写在 docs/05-接口契约.md 第 3 节，改这里时同步改文档。
import { CAPABILITY_LABELS, ENUM_LABELS, categoryOf } from "../data/catalog";
import type { CapabilitySpec, Device, FurnitureItem, FurnitureType, Layout, Room, RoomSample, Wall } from "../types";

export const LAYOUT_SCHEMA = "ehc-room-layout/1";
export const WALL_THICKNESS = 12;

// ---------- 后端行结构（CareService.output 之后的驼峰字段） ----------
export interface BackendRoom {
  id: number;
  name: string;
  width: number;
  height: number;
  layoutJson?: string | null;
}
export interface BackendFurnitureType {
  code: string;
  name: string;
  category: string;
  defaultWidth: number;
  defaultHeight: number;
  deviceType?: string | null;
}
export interface BackendDeviceType {
  code: string;
  capabilitiesJson: string;
}
export interface BackendFurniture {
  id: number;
  roomId: number;
  type: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  deviceId?: number | null;
}
export interface BackendDevice {
  id: number;
  roomId: number;
  type: string;
  name: string;
  online: boolean;
  stateJson: string;
  updatedAt?: string | number;
}
/** 保存在 rooms.layout_json 里的房间布局 */
export interface RoomLayoutJson {
  schema?: string;
  roomId?: number;
  unit?: string;
  canvas?: { width: number; height: number };
  /** 房间左上角在整屋画布中的位置（cm）；后端只原样保存 */
  origin?: { x: number; y: number };
  /** 布局版本号，每次保存 +1，用于并发修改检测 */
  layoutVersion?: number;
  savedAt?: string;
  walls?: { id?: string; x1: number; y1: number; x2: number; y2: number; thickness?: number }[];
  doors?: unknown[];
  windows?: unknown[];
}

/** 后端时间可能是 ISO 字符串、无时区字符串或毫秒数，统一转 ISO */
export function toIso(v: unknown): string {
  if (v == null || v === "") return "";
  if (typeof v === "number") return new Date(v).toISOString();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

// ---------- 类型 ----------
export function toCapabilities(capabilitiesJson: string): CapabilitySpec[] {
  const raw = parseJson<Record<string, any>>(capabilitiesJson, {});
  return Object.entries(raw).map(([key, c]) => {
    const dataType = c.type === "boolean" ? "bool" : c.type === "enum" ? "enum" : "number";
    const options: string[] | undefined = Array.isArray(c.values) ? c.values.map(String) : undefined;
    return {
      key,
      label: CAPABILITY_LABELS[key] ?? key,
      dataType,
      min: typeof c.min === "number" ? c.min : undefined,
      max: typeof c.max === "number" ? c.max : undefined,
      unit: c.unit ?? undefined,
      options,
      optionLabels: options ? Object.fromEntries(options.map((o) => [o, ENUM_LABELS[o] ?? o])) : undefined,
      writable: c.writable !== false,
    } satisfies CapabilitySpec;
  });
}

export function toFurnitureTypes(types: BackendFurnitureType[], deviceTypes: BackendDeviceType[]): FurnitureType[] {
  const caps = new Map(deviceTypes.map((d) => [d.code, toCapabilities(d.capabilitiesJson)]));
  return types.map((t) => ({
    typeId: t.code,
    name: t.name,
    category: categoryOf(t.deviceType, t.category),
    backendCategory: t.category,
    defaultSize: { w: t.defaultWidth, h: t.defaultHeight },
    deviceType: t.deviceType ?? undefined,
    capabilities: t.deviceType ? caps.get(t.deviceType) ?? [] : [],
  }));
}

export function toDevice(d: BackendDevice): Device {
  return {
    deviceId: String(d.id),
    name: d.name,
    typeId: d.type,
    roomId: String(d.roomId),
    online: d.online === true,
    state: parseJson(d.stateJson, {}),
    updatedAt: toIso(d.updatedAt),
  };
}

export function toSample(roomId: string, s: Record<string, any>): RoomSample {
  if (!s || s.temperature == null) return { roomId };
  return {
    roomId,
    temperature: Number(s.temperature),
    humidity: Number(s.humidity),
    sampledAt: toIso(s.sampledAt),
    sensorId: s.sensorId != null ? String(s.sensorId) : undefined,
  };
}

// ---------- 房间 / 墙体 / 家具：读取 ----------
const perimeter = (r: Room): Wall[] => [
  [r.x, r.y, r.x + r.w, r.y],
  [r.x + r.w, r.y, r.x + r.w, r.y + r.h],
  [r.x + r.w, r.y + r.h, r.x, r.y + r.h],
  [r.x, r.y + r.h, r.x, r.y],
].map(([x1, y1, x2, y2], i) => ({ id: `${r.id}-p${i}`, x1, y1, x2, y2, thickness: WALL_THICKNESS }));

export function perimeterWalls(r: Room): Wall[] {
  return perimeter(r);
}

/**
 * 后端房间 + 家具 → 整屋布局。
 * 房间没有保存过 origin 时自动横向排开；从未保存过墙体的房间自动生成四面外墙（保存时一起写回）。
 */
export function toLayout(rooms: BackendRoom[], furnitureByRoom: Map<number, BackendFurniture[]>): Layout {
  const result: Layout = { unit: "cm", canvas: { width: 0, height: 0 }, rooms: [], walls: [], furniture: [], roomVersions: {} };
  let autoX = 0;
  for (const br of rooms) {
    const lj = parseJson<RoomLayoutJson>(br.layoutJson, {});
    const origin = lj.origin && Number.isFinite(lj.origin.x) && Number.isFinite(lj.origin.y) ? lj.origin : { x: autoX, y: 0 };
    const room: Room = { id: String(br.id), name: br.name, x: origin.x, y: origin.y, w: br.width, h: br.height };
    autoX = Math.max(autoX, room.x + room.w);
    result.rooms.push(room);
    result.roomVersions[room.id] = lj.layoutVersion ?? 0;
    if (Array.isArray(lj.walls)) {
      lj.walls.forEach((w, i) =>
        result.walls.push({
          id: w.id ?? `${room.id}-w${i}`,
          x1: w.x1 + room.x,
          y1: w.y1 + room.y,
          x2: w.x2 + room.x,
          y2: w.y2 + room.y,
          thickness: w.thickness ?? WALL_THICKNESS,
        }),
      );
    } else {
      result.walls.push(...perimeter(room));
    }
    for (const f of furnitureByRoom.get(br.id) ?? []) {
      result.furniture.push({
        id: String(f.id),
        typeId: f.type,
        roomId: room.id,
        x: room.x + f.x + f.width / 2,
        y: room.y + f.y + f.height / 2,
        w: f.width,
        h: f.height,
        rotation: ((Math.round(f.rotation) % 360) + 360) % 360,
        deviceId: f.deviceId != null ? String(f.deviceId) : undefined,
        name: f.name,
      });
    }
    const savedAt = toIso(lj.savedAt);
    if (savedAt && (!result.savedAt || savedAt > result.savedAt)) result.savedAt = savedAt;
  }
  result.walls = dedupeWalls(result.walls);
  result.canvas = fitCanvas(result.rooms);
  return result;
}

/** 相邻房间共用的墙两边各存一份，显示时去重 */
export function dedupeWalls(walls: Wall[]): Wall[] {
  const seen = new Set<string>();
  return walls.filter((w) => {
    const a = `${w.x1},${w.y1}`, b = `${w.x2},${w.y2}`;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function fitCanvas(rooms: Room[]): { width: number; height: number } {
  const right = Math.max(800, ...rooms.map((r) => r.x + r.w));
  const bottom = Math.max(600, ...rooms.map((r) => r.y + r.h));
  return { width: Math.ceil((right + 100) / 100) * 100, height: Math.ceil((bottom + 100) / 100) * 100 };
}

// ---------- 保存 ----------
const inside = (r: Room, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** 一段墙归属的房间：两端点都在该房间内（含边界）。共用边界的墙归到所有相邻房间。 */
export function roomsOfWall(rooms: Room[], w: Wall): Room[] {
  return rooms.filter((r) => inside(r, w.x1, w.y1) && inside(r, w.x2, w.y2));
}

/** 旋转后的外接矩形 */
export function rotatedBounds(f: FurnitureItem) {
  const rad = (f.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
  const bw = f.w * c + f.h * s, bh = f.w * s + f.h * c;
  return { left: f.x - bw / 2, top: f.y - bh / 2, right: f.x + bw / 2, bottom: f.y + bh / 2 };
}

export interface LayoutProblem {
  target: string;
  message: string;
}

/**
 * 保存前校验（需求规格 UC-F3 E3/E4）：家具超出房间轮廓、坐标为负或超出画布都拒绝保存。
 * 另外检查后端约束：墙体必须落在某个房间内；设备不能离开它所在的房间。
 */
export function validateLayout(layout: Layout, devices: Device[]): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  const roomById = new Map(layout.rooms.map((r) => [r.id, r]));
  for (let i = 0; i < layout.rooms.length; i++) {
    const a = layout.rooms[i];
    if (a.x < 0 || a.y < 0) problems.push({ target: a.name, message: "房间坐标为负" });
    for (let j = i + 1; j < layout.rooms.length; j++) {
      const b = layout.rooms[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
        problems.push({ target: `${a.name} / ${b.name}`, message: "两个房间重叠" });
    }
  }
  for (const w of layout.walls) {
    if (roomsOfWall(layout.rooms, w).length === 0)
      problems.push({ target: `墙体 (${Math.round(w.x1)},${Math.round(w.y1)})→(${Math.round(w.x2)},${Math.round(w.y2)})`, message: "墙体必须完整落在一个房间内（后端按房间保存墙体）" });
  }
  for (const f of layout.furniture) {
    const label = f.name ?? f.typeId;
    const room = roomById.get(f.roomId);
    if (!room) {
      problems.push({ target: label, message: "不在任何房间内" });
      continue;
    }
    const b = rotatedBounds(f);
    if (b.left < 0 || b.top < 0 || b.right > layout.canvas.width || b.bottom > layout.canvas.height) {
      problems.push({ target: label, message: "坐标为负或超出画布" });
      continue;
    }
    const eps = 0.5;
    if (b.left < room.x - eps || b.top < room.y - eps || b.right > room.x + room.w + eps || b.bottom > room.y + room.h + eps) {
      problems.push({ target: label, message: `超出「${room.name}」的房间轮廓，请移动或旋转后再保存` });
      continue;
    }
    // 后端按“未旋转的宽高”检查是否在房间内
    if (f.x - f.w / 2 < room.x - eps || f.y - f.h / 2 < room.y - eps || f.x + f.w / 2 > room.x + room.w + eps || f.y + f.h / 2 > room.y + room.h + eps) {
      problems.push({ target: label, message: `贴墙放置且旋转后，未旋转时的外框超出「${room.name}」，后端会拒绝；请离墙稍远` });
    }
    if (f.deviceId) {
      const d = devices.find((x) => x.deviceId === f.deviceId);
      if (d && d.roomId !== f.roomId) problems.push({ target: label, message: `关联设备属于「${roomById.get(d.roomId)?.name ?? d.roomId}」，不能移到其他房间` });
    }
  }
  return problems;
}

/** 整屋布局 → 某个房间要写入 layout_json 的对象（房间内局部坐标，整数） */
export function toRoomLayoutJson(layout: Layout, room: Room, version: number, backendRoomId: number): RoomLayoutJson {
  const walls = layout.walls
    .filter((w) => roomsOfWall(layout.rooms, w).some((r) => r.id === room.id))
    .map((w) => ({
      id: w.id,
      x1: clampInt(w.x1 - room.x, room.w),
      y1: clampInt(w.y1 - room.y, room.h),
      x2: clampInt(w.x2 - room.x, room.w),
      y2: clampInt(w.y2 - room.y, room.h),
      thickness: w.thickness,
    }))
    .filter((w) => w.x1 !== w.x2 || w.y1 !== w.y2);
  return {
    schema: LAYOUT_SCHEMA,
    roomId: backendRoomId,
    unit: "cm",
    canvas: { width: room.w, height: room.h },
    origin: { x: Math.round(room.x), y: Math.round(room.y) },
    layoutVersion: version,
    savedAt: new Date().toISOString(),
    walls,
    doors: [],
    windows: [],
  };
}

const clampInt = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v)));

/** 前端家具 → 后端家具请求体（房间内左上角，整数） */
export function toBackendFurniture(f: FurnitureItem, room: Room, backendRoomId: number) {
  const width = Math.max(1, Math.round(f.w));
  const height = Math.max(1, Math.round(f.h));
  return {
    roomId: backendRoomId,
    type: f.typeId,
    name: (f.name ?? f.typeId).slice(0, 100) || f.typeId,
    x: clampInt(f.x - room.x - width / 2, room.w - width),
    y: clampInt(f.y - room.y - height / 2, room.h - height),
    width,
    height,
    rotation: ((Math.round(f.rotation) % 360) + 360) % 360,
    deviceId: f.deviceId ? Number(f.deviceId) : null,
  };
}

export const isServerId = (id: string) => /^\d+$/.test(id);
