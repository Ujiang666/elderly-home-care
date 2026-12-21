// 第 14 周页面共用的中文文案与格式化
import type { AlertLevel, AlertType, CapabilitySpec, ClimateAction, Device, FurnitureType, SceneExecutionStatus, SceneStepStatus, SceneTrigger } from "../types";

export const STEP_TEXT: Record<SceneStepStatus, string> = {
  WAITING: "等待",
  PENDING: "已下发",
  DISPATCHED: "执行中",
  SUCCESS: "成功",
  FAILED: "失败",
  TIMEOUT: "超时",
  SKIPPED: "跳过",
  REJECTED: "未下发",
};
export const STEP_TONE: Record<SceneStepStatus, "ok" | "bad" | "wait" | "skip"> = {
  WAITING: "wait",
  PENDING: "wait",
  DISPATCHED: "wait",
  SUCCESS: "ok",
  FAILED: "bad",
  TIMEOUT: "bad",
  REJECTED: "bad",
  SKIPPED: "skip",
};
export const RUN_TEXT: Record<SceneExecutionStatus, string> = { RUNNING: "执行中", SUCCESS: "全部成功", PARTIAL: "部分成功", FAILED: "全部失败" };

export const ACTION_TEXT: Record<ClimateAction, string> = {
  HEAT: "制热",
  COOL: "制冷",
  DEHUMIDIFY: "除湿",
  HOLD: "保持",
  VENTILATE: "自然通风",
  OFF: "不调节",
  PAUSED_MANUAL: "手动接管中",
  PAUSED_SENSOR: "暂停（传感器异常）",
  PAUSED_DEVICE: "暂停（空调离线）",
  NO_DATA: "暂无数据",
  MANUAL_ONLY: "自动温控未启用",
};
export const ACTION_TONE: Record<ClimateAction, string> = {
  HEAT: "heat",
  COOL: "cool",
  DEHUMIDIFY: "dry",
  HOLD: "hold",
  VENTILATE: "hold",
  OFF: "muted",
  PAUSED_MANUAL: "manual",
  PAUSED_SENSOR: "warn",
  PAUSED_DEVICE: "warn",
  NO_DATA: "muted",
  MANUAL_ONLY: "muted",
};

export const ALERT_TEXT: Record<AlertType, string> = { AC_FAILED: "控制失败", TEMP_EXTREME: "极端温度", TEMP_LOW: "室温过低", TEMP_HIGH: "室温过高", HUMID_HIGH: "湿度过高", AC_WEAK: "温控效果不佳", CLIMATE_PAUSED: "温控中断", GAS: "燃气报警", INACTIVITY: "久无活动", DEVICE_OFFLINE: "设备离线", NIGHT_LIGHT: "夜间照明" };
export const LEVEL_TEXT: Record<AlertLevel, string> = { URGENT: "紧急", WARN: "提醒", INFO: "通知" };

export const SEASON_TEXT: Record<string, string> = { WINTER: "冬季", SUMMER: "夏季", SPRING: "春季", AUTUMN: "秋季" };
export const SCENE_TEXT: Record<string, string> = { HOME: "回家", AWAY: "离家", SLEEP: "睡眠" };
export const AC_MODE_TEXT: Record<string, string> = { COOL: "制冷", HEAT: "制热", AUTO: "自动", DRY: "除湿", FAN: "送风" };

export function clock(iso?: string | null, withDate = false) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const t = d.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" });
  return withDate ? `${d.getMonth() + 1}月${d.getDate()}日 ${t}` : t;
}

export function triggerText(t: SceneTrigger, roomName: (id?: string) => string) {
  if (t.type === "SCHEDULE") return `每天 ${t.time ?? "—"} 自动执行`;
  if (t.type === "SENSOR") {
    const room = roomName(t.roomId);
    return t.condition === "PRESENCE" ? `${room}检测到有人时执行` : `${room}持续无人 ${t.minutes ?? 0} 分钟后执行`;
  }
  return "手动执行";
}

/** 设备对应的能力定义（来自家具类型库中 deviceType 相同的那一项） */
export function capsOf(device: Device | undefined, types: FurnitureType[]): CapabilitySpec[] {
  if (!device) return [];
  return types.find((t) => t.deviceType === device.typeId)?.capabilities ?? [];
}

export function valueText(value: unknown, cap?: CapabilitySpec, useTarget?: boolean) {
  if (useTarget) return "动态目标温度";
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean" || value === "true" || value === "false") return value === true || value === "true" ? "开" : "关";
  if (cap?.optionLabels && typeof value === "string") return cap.optionLabels[value] ?? value;
  return `${value}${cap?.unit ?? ""}`;
}
