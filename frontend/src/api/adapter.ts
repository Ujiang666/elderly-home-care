// 前端整屋模型 ⇄ 后端按房间存储模型 的换算（纯函数，无网络）。
// 坐标与布局规则在此模块中实现；修改时须与后端接口保持一致。
import { CAPABILITY_LABELS, ENUM_LABELS, categoryOf } from "../data/catalog";
import { DEFAULT_CARE_SETTINGS } from "../types";
import type { CapabilitySpec, CareAlert, CareSettings, ClimateAction, ClimateStatus, Device, EnvironmentInfo, FurnitureItem, FurnitureType, Layout, Opening, OpeningKind, Room, RoomSample, Scene, SceneExecution, SceneStepResult, SceneTrigger, Wall } from "../types";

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
  sketch?: string;
  code: string;
  name: string;
  category: string;
  modelHeight?: number;
  elevation?: number;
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
  modelHeight?: number;
  elevation?: number;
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
  polygon?: [number,number][];
  /** 布局版本号，每次保存 +1，用于并发修改检测 */
  layoutVersion?: number;
  savedAt?: string;
  walls?: { id?: string; x1: number; y1: number; x2: number; y2: number; thickness?: number }[];
  doors?: OpeningJson[];
  windows?: OpeningJson[];
}

/**
 * layout_json 里的一扇门 / 窗（路线 B 新增）。
 * - x / y / width / height：后端 LayoutValidator 校验的字段 = 旋转后外接矩形，房间内局部坐标、整数、裁剪在房间画布内；
 * - cx / cy / w / h / rotation / depth / elevation：前端还原用（中心点、真实尺寸、角度、3D 高度、离地高度），后端原样保存。
 */
export interface OpeningJson {
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cx?: number;
  cy?: number;
  w?: number;
  h?: number;
  rotation?: number;
  depth?: number;
  elevation?: number;
  name?: string;
  attachedTo?: string | null;
}

export const OPENING_DEFAULTS: Record<OpeningKind, { height3d: number; elevation: number }> = {
  door: { height3d: 210, elevation: 0 },
  window: { height3d: 120, elevation: 90 },
};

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
      label: c.label ?? CAPABILITY_LABELS[key] ?? key,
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
    sketch: t.sketch,
    name: t.name,
    category: categoryOf(t.deviceType, t.category),
    backendCategory: t.category,
    defaultSize: { w: t.defaultWidth, h: t.defaultHeight },
    modelHeight: t.modelHeight,
    elevation: t.elevation,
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
  const result: Layout = { unit: "cm", canvas: { width: 0, height: 0 }, rooms: [], walls: [], furniture: [], openings: [], roomVersions: {} };
  let autoX = 0;
  for (const br of rooms) {
    const lj = parseJson<RoomLayoutJson>(br.layoutJson, {});
    const origin = lj.origin && Number.isFinite(lj.origin.x) && Number.isFinite(lj.origin.y) ? lj.origin : { x: autoX, y: 0 };
    const room: Room = { id: String(br.id), name: br.name, x: origin.x, y: origin.y, w: br.width, h: br.height };
    if (lj.polygon) room.polygon=lj.polygon;
    autoX = Math.max(autoX, room.x + room.w);
    result.rooms.push(room);
    result.roomVersions[room.id] = lj.layoutVersion ?? 0;
    if (Array.isArray(lj.walls)) {
      // 墙体 ID 加房间前缀：种子数据里每个房间的外墙都叫 p0～p3，不加前缀会重复（Home3D 按 ID 选中和修改图元）。
      // 已带前缀的不再加，保存再读取 ID 不变。
      lj.walls.forEach((w, i) =>
        result.walls.push({
          id: w.id ? (w.id.startsWith(`${room.id}-`) ? w.id : `${room.id}-${w.id}`) : `${room.id}-w${i}`,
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
    for (const kind of ["door", "window"] as const) {
      const list = kind === "door" ? lj.doors : lj.windows;
      if (!Array.isArray(list)) continue;
      list.forEach((o, i) => result.openings.push(toOpening(o, kind, room, i)));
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
        modelHeight: f.modelHeight,
        elevation: f.elevation,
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

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** layout_json 的一扇门 / 窗 → 前端 Opening（整屋坐标） */
function toOpening(o: OpeningJson, kind: OpeningKind, room: Room, index: number): Opening {
  const d = OPENING_DEFAULTS[kind];
  const w = num(o.w, num(o.width, 90));
  const h = num(o.h, num(o.height, 12));
  return {
    id: o.id ?? `${room.id}-${kind}${index}`,
    kind,
    roomId: room.id,
    x: room.x + num(o.cx, num(o.x, 0) + num(o.width, w) / 2),
    y: room.y + num(o.cy, num(o.y, 0) + num(o.height, h) / 2),
    w,
    h,
    rotation: normAngle(num(o.rotation, 0)),
    height3d: num(o.depth, d.height3d),
    elevation: num(o.elevation, d.elevation),
    name: o.name ?? (kind === "door" ? "门" : "窗"),
    attachedTo: o.attachedTo ?? null,
  };
}

export const normAngle = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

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
import {fits,itemFits,overlaps} from "../bridge/polygon";
export function roomsOfWall(rooms: Room[], w: Wall): Room[] {
  return rooms.filter((r) => fits(r,[w.x1,w.y1],[w.x2,w.y2]));
}

/** 旋转后的外接矩形 */
export function rotatedBounds(f: { x: number; y: number; w: number; h: number; rotation: number }) {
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
export function validateLayout(layout: Layout, devices: Device[], types: FurnitureType[] = []): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  const canvasLeft = Math.min(0, ...layout.rooms.map(room => room.x));
  const canvasTop = Math.min(0, ...layout.rooms.map(room => room.y));
  const roomById = new Map(layout.rooms.map((r) => [r.id, r]));
  for (let i = 0; i < layout.rooms.length; i++) {
    const a = layout.rooms[i];
    for (let j = i + 1; j < layout.rooms.length; j++) {
      const b = layout.rooms[j];
      if (overlaps(a,b))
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
    if (b.left < canvasLeft || b.top < canvasTop || b.right > layout.canvas.width || b.bottom > layout.canvas.height) {
      problems.push({ target: label, message: "超出画布范围" });
      continue;
    }
    const eps = 0.5;
    if ((room.polygon && !itemFits(room,f)) || b.left < room.x - eps || b.top < room.y - eps || b.right > room.x + room.w + eps || b.bottom > room.y + room.h + eps) {
      problems.push({ target: label, message: `超出「${room.name}」的房间轮廓，请移动或旋转后再保存` });
      continue;
    }
    // 后端按“未旋转的宽高”检查是否在房间内
    if (f.x - f.w / 2 < room.x - eps || f.y - f.h / 2 < room.y - eps || f.x + f.w / 2 > room.x + room.w + eps || f.y + f.h / 2 > room.y + room.h + eps) {
      problems.push({ target: label, message: `贴墙放置且旋转后，未旋转时的外框超出「${room.name}」，后端会拒绝；请离墙稍远` });
    }
    const expectedType = types.find(t => t.typeId === f.typeId)?.deviceType;
    if (expectedType && !f.deviceId) problems.push({ target: label, message: "请先关联模拟设备" });
    if (f.deviceId) {
      const d = devices.find((x) => x.deviceId === f.deviceId);
      if (!d || (expectedType && d.typeId !== expectedType)) problems.push({target: label, message: "请选择同类型的有效模拟设备"});
      if (d && d.roomId !== f.roomId) problems.push({ target: label, message: `关联设备属于「${roomById.get(d.roomId)?.name ?? d.roomId}」，不能移到其他房间` });
    }
  }
  const linked = new Map<string, string>();
  for (const f of layout.furniture) {
    if (!f.deviceId) continue;
    const other = linked.get(f.deviceId);
    if (other) problems.push({ target: f.name ?? f.typeId, message: `设备 #${f.deviceId} 已关联「${other}」，一台设备只能关联一个图元` });
    else linked.set(f.deviceId, f.name ?? f.typeId);
  }
  for (const o of layout.openings) {
    if (!roomById.get(o.roomId)) problems.push({ target: o.name ?? (o.kind === "door" ? "门" : "窗"), message: "门窗中心不在任何房间内（门窗按中心点所在房间保存）" });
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
  const mine = layout.openings.filter((o) => o.roomId === room.id);
  return {
    schema: LAYOUT_SCHEMA,
    roomId: backendRoomId,
    unit: "cm",
    canvas: { width: room.w, height: room.h },
    origin: { x: Math.round(room.x), y: Math.round(room.y) },
    polygon: room.polygon,
    layoutVersion: version,
    savedAt: new Date().toISOString(),
    walls,
    doors: mine.filter((o) => o.kind === "door").map((o) => toOpeningJson(o, room)),
    windows: mine.filter((o) => o.kind === "window").map((o) => toOpeningJson(o, room)),
  };
}

/**
 * 前端 Opening → layout_json 条目。门窗通常骑在房间外墙上，外接矩形有一半在房间外，
 * 所以 x/y/width/height 裁剪到房间画布内（满足后端 LayoutValidator），真实中心与尺寸放在 cx/cy/w/h。
 */
export function toOpeningJson(o: Opening, room: Room): OpeningJson {
  const b = rotatedBounds(o);
  const left = Math.min(room.w - 1, Math.max(0, Math.round(b.left - room.x)));
  const top = Math.min(room.h - 1, Math.max(0, Math.round(b.top - room.y)));
  const right = Math.min(room.w, Math.max(left + 1, Math.round(b.right - room.x)));
  const bottom = Math.min(room.h, Math.max(top + 1, Math.round(b.bottom - room.y)));
  return {
    id: o.id,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    cx: Math.round(o.x - room.x),
    cy: Math.round(o.y - room.y),
    w: Math.max(1, Math.round(o.w)),
    h: Math.max(1, Math.round(o.h)),
    rotation: normAngle(o.rotation),
    depth: Math.round(o.height3d),
    elevation: Math.round(o.elevation),
    name: (o.name ?? "").slice(0, 100),
    attachedTo: o.attachedTo ?? null,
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
    modelHeight: f.modelHeight,
    elevation: f.elevation,
    x: clampInt(f.x - room.x - width / 2, room.w - width),
    y: clampInt(f.y - room.y - height / 2, room.h - height),
    width,
    height,
    rotation: ((Math.round(f.rotation) % 360) + 360) % 360,
    deviceId: f.deviceId ? Number(f.deviceId) : null,
  };
}

export const isServerId = (id: string) => /^\d+$/.test(id);

// ============================================================================
// 第 14 周：场景、温控、提醒、阈值的后端行 → 前端模型（字段约定见 06-第14周接口约定.md）。
// 换算尽量宽容：字段名大小写 / 下划线都认（CareService.output 之前的 MIN_TEMPERATURE 也能读），
// JSON 字段既可以是对象也可以是字符串（triggerJson / actionsJson），数字 ID 一律转字符串。
// ============================================================================

/** 不区分大小写和下划线取字段：field(row, "manualOverrideUntil") 也能读到 MANUAL_OVERRIDE_UNTIL */
export function field(row: unknown, name: string): any {
  if (!row || typeof row !== "object") return undefined;
  const o = row as Record<string, unknown>;
  if (name in o) return o[name];
  const want = name.replace(/_/g, "").toLowerCase();
  for (const [k, v] of Object.entries(o)) if (k.replace(/_/g, "").toLowerCase() === want) return v;
  return undefined;
}

const numOrUndef = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
const strOrUndef = (v: unknown) => (v == null || v === "" ? undefined : String(v));
const jsonField = <T>(row: unknown, name: string, fallback: T): T => {
  const v = field(row, name) ?? field(row, `${name}Json`);
  if (typeof v === "string") return parseJson<T>(v, fallback);
  return (v as T) ?? fallback;
};

export function toScene(row: any): Scene {
  const trigger = jsonField<any>(row, "trigger", { type: "MANUAL" });
  const actions = jsonField<any[]>(row, "actions", []);
  return {
    id: String(field(row, "id")),
    code: String(field(row, "code") ?? ""),
    name: String(field(row, "name") ?? ""),
    quick: field(row,"quick") ?? (field(row,"builtin") === true),
    enabled: field(row, "enabled") !== false,
    builtin: field(row, "builtin") === true || ["HOME", "AWAY", "SLEEP"].includes(String(field(row, "code"))),
    trigger: {
      type: (String(trigger.type ?? "MANUAL").toUpperCase() as SceneTrigger["type"]),
      time: strOrUndef(trigger.time),
      roomId: strOrUndef(trigger.roomId),
      condition: trigger.condition,
      minutes: numOrUndef(trigger.minutes),
    },
    actions: actions.map((a) => ({
      deviceId: String(a.deviceId),
      capability: String(a.capability),
      value: a.value ?? null,
      useTarget: a.useTarget === true,
      delaySeconds: Number(a.delaySeconds ?? 0) || 0,
    })),
    updatedAt: strOrUndef(field(row, "updatedAt")) && toIso(field(row, "updatedAt")),
  };
}

/** 前端场景 → 请求体（设备 ID 转回数字） */
export function fromScene(s: Omit<Scene, "id" | "code" | "builtin">) {
  const t = s.trigger;
  return {
    name: s.name.trim(),
    enabled: s.enabled,
    quick: s.quick,
    trigger:
      t.type === "SCHEDULE"
        ? { type: t.type, time: t.time }
        : t.type === "SENSOR"
          ? { type: t.type, roomId: Number(t.roomId), condition: t.condition, minutes: t.minutes ?? 0 }
          : { type: "MANUAL" },
    actions: s.actions.map((a) => ({
      deviceId: Number(a.deviceId),
      capability: a.capability,
      value: a.useTarget ? null : a.value,
      useTarget: a.useTarget === true,
      delaySeconds: a.delaySeconds,
    })),
  };
}

export function toSceneExecution(row: any): SceneExecution {
  const steps = field(row, "steps") != null ? jsonField<any[]>(row, "steps", []) : jsonField<any[]>(row, "results", []);
  return {
    executionId: String(field(row, "executionId") ?? field(row, "id")),
    sceneId: String(field(row, "sceneId")),
    sceneName: String(field(row, "sceneName") ?? ""),
    status: String(field(row, "status") ?? "RUNNING").toUpperCase() as SceneExecution["status"],
    trigger: String(field(row, "trigger") ?? "MANUAL"),
    triggeredBy: strOrUndef(field(row, "triggeredBy")),
    startedAt: toIso(field(row, "startedAt")),
    finishedAt: strOrUndef(field(row, "finishedAt")) && toIso(field(row, "finishedAt")),
    summary: strOrUndef(field(row, "summary")),
    steps: steps.map((s, i) => ({
      index: Number(s.index ?? i),
      deviceId: String(s.deviceId),
      deviceName: String(s.deviceName ?? `设备 ${s.deviceId}`),
      roomName: strOrUndef(s.roomName),
      capability: String(s.capability),
      value: s.value ?? null,
      status: String(s.status ?? "WAITING").toUpperCase() as SceneStepResult["status"],
      reason: String(s.reason ?? s.errorMessage ?? ""),
      requestId: strOrUndef(s.requestId),
      actualValue: s.actualValue ?? null,
    })),
  };
}

const CLIMATE_ACTIONS = ["HEAT", "COOL", "DEHUMIDIFY", "HOLD", "VENTILATE", "OFF", "PAUSED_MANUAL", "PAUSED_SENSOR", "PAUSED_DEVICE", "NO_DATA", "MANUAL_ONLY"];

/**
 * GET /rooms/{id}/temperature-advice → ClimateStatus。
 * 兼容第 13 周基线（action = MANUAL_ONLY / NO_DATA，输入都在 input 里，suggestedTargetTemperature 为 null）。
 */
export function toClimate(roomId: string, row: any): ClimateStatus {
  const input = field(row, "input") ?? {};
  const pick = (name: string) => field(row, name) ?? field(input, name);
  let action = String(field(row, "action") ?? "NO_DATA").toUpperCase();
  if (!CLIMATE_ACTIONS.includes(action)) action = "HOLD";
  const target = numOrUndef(field(row, "targetTemperature") ?? field(row, "suggestedTargetTemperature"));
  const until = strOrUndef(pick("manualOverrideUntil"));
  const manual = pick("manualOverride") === true || !!until;
  const reasons = field(row, "reasons");
  const explanation = String(field(row, "explanation") ?? "");
  const last = field(row, "lastCommand") ?? field(row, "pendingCommand");
  const evaluatedAt = strOrUndef(field(row, "evaluatedAt"));
  return {
    roomId,
    action: action as ClimateAction,
    automatic: field(row, "automatic") === true || (field(row, "automatic") == null && ["HEAT", "COOL", "DEHUMIDIFY", "HOLD", "VENTILATE"].includes(action)),
    temperature: numOrUndef(pick("temperature")),
    humidity: numOrUndef(pick("humidity")),
    sampledAt: strOrUndef(pick("sampledAt")) && toIso(pick("sampledAt")),
    sensorOnline: pick("sensorOnline") !== false,
    stale: pick("stale") === true,
    outdoorTemperature: numOrUndef(pick("outdoorTemperature")),
    season: strOrUndef(pick("season")),
    lightLevel: numOrUndef(pick("lightLevel")),
    comfortMin: numOrUndef(pick("comfortMin")),
    comfortMax: numOrUndef(pick("comfortMax")),
    targetTemperature: target ?? null,
    hysteresis: numOrUndef(field(row, "hysteresis")) ?? 1,
    scene: strOrUndef(pick("scene")) ?? null,
    reasons: Array.isArray(reasons) ? reasons.map(String) : explanation ? [explanation] : [],
    explanation,
    manualOverride: manual,
    manualOverrideUntil: until ? toIso(until) : null,
    ranges: field(row,"ranges") as Record<string,[number,number]>,
    sensorId: strOrUndef(field(row,"sensorId")),
    acDeviceId: strOrUndef(field(row, "acDeviceId")),
    lastCommand: last && typeof last === "object"
      ? { requestId: strOrUndef(field(last, "requestId")), capability: String(field(last, "capability") ?? ""), value: field(last, "value") ?? field(last, "requestedValue") ?? null, status: String(field(last, "status") ?? ""), at: strOrUndef(field(last, "at") ?? field(last, "createdAt")), message: strOrUndef(field(last, "message")) }
      : null,
    evaluatedAt: evaluatedAt ? toIso(evaluatedAt) : new Date().toISOString(),
    receivedAt: Date.now(),
  };
}

export function toAlert(row: any): CareAlert {
  const level = String(field(row, "level") ?? "WARN").toUpperCase();
  return {
    id: String(field(row, "id")),
    type: String(field(row, "type")).toUpperCase() as CareAlert["type"],
    level: (["URGENT", "WARN", "INFO"].includes(level) ? level : "WARN") as CareAlert["level"],
    silent: field(row,"silent") === true,
    falsePositiveBy: strOrUndef(field(row,"falsePositiveBy")),
    roomId: strOrUndef(field(row, "roomId")),
    roomName: strOrUndef(field(row, "roomName")),
    deviceId: strOrUndef(field(row, "deviceId")),
    deviceName: strOrUndef(field(row, "deviceName")),
    message: String(field(row, "message") ?? ""),
    reason: String(field(row, "reason") ?? ""),
    firstAt: toIso(field(row, "firstAt") ?? field(row, "createdAt")),
    lastAt: toIso(field(row, "lastAt") ?? field(row, "updatedAt") ?? field(row, "createdAt")),
    count: Number(field(row, "count") ?? 1) || 1,
    status: (String(field(row, "status") ?? "OPEN").toUpperCase() as CareAlert["status"]),
    resolvedAt: strOrUndef(field(row, "resolvedAt")) && toIso(field(row, "resolvedAt")),
  };
}

export function toCareSettings(row: any): CareSettings {
  const out = { ...DEFAULT_CARE_SETTINGS };
  for (const key of Object.keys(out) as (keyof CareSettings)[]) {
    const v = field(row, key);
    if (v == null) continue;
    (out as Record<string, unknown>)[key] = typeof DEFAULT_CARE_SETTINGS[key] === "number" ? Number(v) : String(v);
  }
  return out;
}

export function toEnvironment(row: any): EnvironmentInfo {
  return {
    outdoorTemperature: numOrUndef(field(row, "outdoorTemperature")),
    season: strOrUndef(field(row, "season")),
    lightLevel: numOrUndef(field(row, "lightLevel")),
    simTime: strOrUndef(field(row, "simTime")) && toIso(field(row, "simTime")),
    updatedAt: strOrUndef(field(row, "updatedAt")) && toIso(field(row, "updatedAt")),
  };
}
