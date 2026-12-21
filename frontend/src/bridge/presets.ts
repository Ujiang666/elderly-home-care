// 后端家具类型代码 → Home3D 图元的展示参数（3D 模型、高度、颜色、离地高度）。
// 后端 furniture_types 只有平面尺寸，3D 需要的这些参数由前端按类型补齐；不保存到后端。
import type { FurnitureType } from "../types";

export interface ModelPreset {
  /** Home3D 3D 模型的 key（Canvas3D 按它选模型） */
  subType: string;
  /** 3D 高度（cm）。Home3D 里平面尺寸叫 width/height，竖直方向叫 depth */
  depth: number;
  color: string;
  /** 离地高度（cm）：吸顶灯、挂机空调、传感器不在地上 */
  elevation: number;
}

/** 墙高（cm），Canvas3D 用 */
export const WALL_HEIGHT = 260;

const BY_TYPE: Record<string, ModelPreset> = {
  BED: { subType: "bed", depth: 50, color: "#8B5CF6", elevation: 0 },
  SOFA: { subType: "sofa", depth: 85, color: "#6366F1", elevation: 0 },
  TABLE: { subType: "table", depth: 75, color: "#A16207", elevation: 0 },
  TOILET: { subType: "toilet", depth: 75, color: "#38BDF8", elevation: 0 },
  WARDROBE: { subType: "wardrobe", depth: 200, color: "#7C3AED", elevation: 0 },
};

const BY_DEVICE: Record<string, ModelPreset> = {
  AC: { subType: "ac", depth: 30, color: "#E5E7EB", elevation: 215 },
  LIGHT: { subType: "light", depth: 10, color: "#FCD34D", elevation: 248 },
  CURTAIN: { subType: "curtain", depth: 240, color: "#7DD3FC", elevation: 5 },
  SENSOR: { subType: "sensor", depth: 12, color: "#C4B5FD", elevation: 140 },
};

const FALLBACK_FURNITURE: ModelPreset = { subType: "box", depth: 80, color: "#94A3B8", elevation: 0 };
const FALLBACK_DEVICE: ModelPreset = { subType: "device", depth: 15, color: "#A5B4FC", elevation: 150 };

export function presetFor(t?: FurnitureType): ModelPreset {
  if (!t) return FALLBACK_FURNITURE;
  const base = t.deviceType ? BY_DEVICE[t.deviceType] ?? FALLBACK_DEVICE : BY_TYPE[t.typeId] ?? FALLBACK_FURNITURE;
  return { ...base, depth: t.modelHeight ?? base.depth, elevation: t.elevation ?? base.elevation };
}

/** 门窗目录（Home3D 原有的门窗图元，保存在 layout_json 的 doors / windows 里） */
export const OPENING_CATALOG = [
  { key: "door-single", name: "单开门", type: "door", width: 90, height: 12, depth: 210, elevation: 0, color: "#92400E" },
  { key: "door-double", name: "双开门", type: "door", width: 160, height: 12, depth: 210, elevation: 0, color: "#78350F" },
  { key: "window", name: "窗户", type: "window", width: 120, height: 10, depth: 120, elevation: 90, color: "#0EA5E9" },
  { key: "window-wide", name: "推拉窗", type: "window", width: 180, height: 10, depth: 150, elevation: 80, color: "#0284C7" },
] as const;

export const ROOM_COLORS = ["#38BDF8", "#A78BFA", "#34D399", "#FBBF24", "#F472B6", "#60A5FA"];
