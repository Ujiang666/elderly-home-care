// 物品清单导入导出（需求规格 UC-F1）。
// E3：CSV/JSON 格式错误时逐行报错并跳过错误行，其余正常导入；导入结果给出摘要与错误明细。
// 文件格式与后端一致（坐标 = 房间内左上角，单位 cm），并多两列 roomId / roomName 以便整屋导入：
//   roomId,roomName,type,name,x,y,width,height,rotation,deviceId
// 后端 GET /rooms/{id}/furniture/export.csv 导出的单房间文件（没有 roomId 列）也能直接导入，
// 这时用导入对话框里选择的“目标房间”。
import { rotatedBounds } from "../api/adapter";
import type { Device, FurnitureItem, FurnitureType, Layout, Room } from "../types";

export const EXPORT_HEADERS = ["roomId", "roomName", "type", "name", "x", "y", "width", "height", "rotation", "deviceId", "modelHeight", "elevation"] as const;

class UnknownType extends Error {
  constructor(readonly code: string) { super(`家具类型 ${code} 未注册`); }
}

export interface ImportError {
  unknownType?: string;
  /** 文件中的行号（CSV 含表头，从 1 开始）或 JSON 数组序号（从 1 开始） */
  line: number;
  message: string;
}
export interface ImportResult {
  format: "CSV" | "JSON";
  total: number;
  items: FurnitureItem[];
  errors: ImportError[];
}

/** RFC 4180 风格的 CSV 解析：支持引号、引号内逗号和换行、"" 转义 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) throw new Error("CSV 引号未闭合，文件可能被截断");
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ""));
}

const csvCell = (v: unknown) => {
  if (v == null || v === "") return "";
  let s = String(v);
  if ("=+-@".includes(s[0])) s = "'" + s; // 防 Excel 公式注入，与后端 FurnitureCsv 一致
  return `"${s.replace(/"/g, '""')}"`;
};

/** 一件家具 → 导出行（房间内左上角坐标） */
export function toExportRow(f: FurnitureItem, room: Room | undefined) {
  const ox = room?.x ?? 0, oy = room?.y ?? 0;
  return {
    roomId: f.roomId,
    roomName: room?.name ?? "",
    type: f.typeId,
    name: f.name ?? f.typeId,
    x: Math.round(f.x - f.w / 2 - ox),
    y: Math.round(f.y - f.h / 2 - oy),
    width: Math.round(f.w),
    height: Math.round(f.h),
    modelHeight: f.modelHeight ?? "",
    elevation: f.elevation ?? "",
    rotation: Math.round(f.rotation),
    deviceId: f.deviceId ?? "",
  };
}

export function exportCsv(layout: Layout, items = layout.furniture): string {
  const rooms = new Map(layout.rooms.map((r) => [r.id, r]));
  const lines = items.map((f) => {
    const row = toExportRow(f, rooms.get(f.roomId));
    return EXPORT_HEADERS.map((h) => csvCell(row[h])).join(",");
  });
  return "﻿" + [EXPORT_HEADERS.join(","), ...lines].join("\r\n") + "\r\n";
}

export function exportJson(layout: Layout, items = layout.furniture): string {
  const rooms = new Map(layout.rooms.map((r) => [r.id, r]));
  return JSON.stringify(items.map((f) => toExportRow(f, rooms.get(f.roomId))), null, 2);
}

interface Ctx {
  layout: Layout;
  types: FurnitureType[];
  devices: Device[];
  targetRoomId: string | null;
  newId: () => string;
}

const INT = /^-?\d+$/;

function optionalDimension(value: unknown, label: string, min: number) {
  if (value == null || String(value).trim() === "") return undefined;
  const cm = toInt(value, label, { min });
  if (cm > 10000) throw new Error(label + "不能超过 10000 厘米");
  return cm;
}

function toInt(v: unknown, field: string, opts: { min?: number; optional?: boolean; fallback?: number } = {}): number {
  const s = v == null ? "" : String(v).trim();
  if (s === "") {
    if (opts.optional) return opts.fallback ?? 0;
    throw new Error(`缺少 ${field}`);
  }
  if (!INT.test(s)) throw new Error(`${field} 必须是整数（当前为「${s}」）`);
  const n = Number(s);
  if (opts.min !== undefined && n < opts.min) throw new Error(`${field} 不能小于 ${opts.min}`);
  return n;
}

/** 校验一行；成功返回家具，失败抛出带原因的错误 */
function rowToItem(raw: Record<string, unknown>, ctx: Ctx, linked: Set<string>): FurnitureItem {
  const pick = (k: string) => raw[k] ?? raw[k.toLowerCase()];
  // 房间
  let room: Room | undefined;
  const rid = pick("roomId");
  const rname = pick("roomName");
  if (rid != null && String(rid).trim() !== "") {
    room = ctx.layout.rooms.find((r) => r.id === String(rid).trim());
    if (!room && rname) room = ctx.layout.rooms.find((r) => r.name === String(rname).trim());
    if (!room) throw new Error(`房间 ${String(rid)} 不存在`);
  } else if (rname != null && String(rname).trim() !== "") {
    room = ctx.layout.rooms.find((r) => r.name === String(rname).trim());
    if (!room) throw new Error(`房间「${String(rname)}」不存在`);
  } else if (ctx.targetRoomId) {
    room = ctx.layout.rooms.find((r) => r.id === ctx.targetRoomId);
  }
  if (!room) throw new Error("缺少 roomId，且未选择目标房间");

  // 类型
  const typeCode = String(pick("type") ?? pick("typeId") ?? "").trim().toUpperCase();
  if (!typeCode) throw new Error("缺少 type");
  const type = ctx.types.find((t) => t.typeId.toUpperCase() === typeCode);
  if (!type) throw new UnknownType(typeCode);

  const name = String(pick("name") ?? "").trim() || type.name;
  if (name.length > 100) throw new Error("name 超过 100 个字符");
  const x = toInt(pick("x"), "x", { min: 0 });
  const y = toInt(pick("y"), "y", { min: 0 });
  const width = toInt(pick("width") ?? pick("w"), "width", { min: 1, optional: true, fallback: type.defaultSize.w });
  const height = toInt(pick("height") ?? pick("h"), "height", { min: 1, optional: true, fallback: type.defaultSize.h });
  const rotation = toInt(pick("rotation"), "rotation", { optional: true, fallback: 0 });
  if (x + width > room.w || y + height > room.h) throw new Error(`坐标或尺寸超出「${room.name}」（${room.w}×${room.h} cm）`);

  const item: FurnitureItem = {
    id: ctx.newId(),
    typeId: type.typeId,
    roomId: room.id,
    x: room.x + x + width / 2,
    y: room.y + y + height / 2,
    w: width,
    h: height,
    modelHeight: optionalDimension(pick("modelHeight"), "高", 1),
    elevation: optionalDimension(pick("elevation"), "离地高度", 0),
    rotation: ((rotation % 360) + 360) % 360,
    name,
  };
  const b = rotatedBounds(item);
  if (b.left < room.x - 0.5 || b.top < room.y - 0.5 || b.right > room.x + room.w + 0.5 || b.bottom > room.y + room.h + 0.5)
    throw new Error(`旋转 ${item.rotation}° 后超出「${room.name}」的轮廓`);

  // 设备关联
  const dev = pick("deviceId");
  if (type.deviceType && !String(dev ?? "").trim()) throw new Error("设备必须填写已注册的模拟设备编号 deviceId");
  if (dev != null && String(dev).trim() !== "") {
    const deviceId = String(dev).trim();
    const device = ctx.devices.find((d) => d.deviceId === deviceId);
    if (!device) throw new Error(`设备 ${deviceId} 不存在`);
    if (device.roomId !== room.id) throw new Error(`设备 ${deviceId} 不属于「${room.name}」`);
    if (type.deviceType !== device.typeId) throw new Error(`类型 ${type.typeId} 不能关联 ${device.typeId} 设备`);
    if (linked.has(deviceId)) throw new Error(`设备 ${deviceId} 已关联另一件家具`);
    linked.add(deviceId);
    item.deviceId = deviceId;
  }
  return item;
}

export function importText(fileName: string, text: string, ctx: Ctx): ImportResult {
  const linked = new Set(ctx.layout.furniture.map((f) => f.deviceId).filter((d): d is string => !!d));
  const items: FurnitureItem[] = [];
  const errors: ImportError[] = [];
  const isCsv = fileName.toLowerCase().endsWith(".csv") || !/^\s*[[{]/.test(text.replace(/^﻿/, ""));

  if (isCsv) {
    let rows: string[][];
    try {
      rows = parseCsv(text);
    } catch (e) {
      return { format: "CSV", total: 0, items, errors: [{ line: 0, message: (e as Error).message }] };
    }
    if (rows.length === 0) return { format: "CSV", total: 0, items, errors: [{ line: 0, message: "文件为空" }] };
    const header = rows[0].map((h) => h.trim());
    if (!header.includes("type") || !header.includes("x") || !header.includes("y"))
      return { format: "CSV", total: rows.length - 1, items, errors: [{ line: 1, message: `表头缺少 type / x / y 列，当前表头：${header.join(",")}` }] };
    rows.slice(1).forEach((cells, i) => {
      const line = i + 2;
      if (cells.length !== header.length) {
        errors.push({ line, message: `列数为 ${cells.length}，表头为 ${header.length} 列` });
        return;
      }
      const raw = Object.fromEntries(header.map((h, j) => [h, cells[j].replace(/^'(?=[=+\-@])/, "")]));
      try {
        items.push(rowToItem(raw, ctx, linked));
      } catch (e) {
        errors.push({ line, message: (e as Error).message, unknownType: e instanceof UnknownType ? e.code : undefined });
      }
    });
    return { format: "CSV", total: rows.length - 1, items, errors };
  }

  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ""));
  } catch (e) {
    return { format: "JSON", total: 0, items, errors: [{ line: 0, message: `JSON 语法错误：${(e as Error).message}` }] };
  }
  const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as any).furniture) ? (data as any).furniture : null;
  if (!list) return { format: "JSON", total: 0, items, errors: [{ line: 0, message: "JSON 应为物品数组，或包含 furniture 数组的对象" }] };
  list.forEach((raw: unknown, i: number) => {
    try {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("该项不是对象");
      items.push(rowToItem(raw as Record<string, unknown>, ctx, linked));
    } catch (e) {
      errors.push({ line: i + 1, message: (e as Error).message, unknownType: e instanceof UnknownType ? e.code : undefined });
    }
  });
  return { format: "JSON", total: list.length, items, errors };
}
