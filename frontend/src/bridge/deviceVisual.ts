// 设备实际状态 → 2D / 3D 的展示参数（灯亮度、窗帘开合比例、空调模式颜色、设备图层上的文字）。
// 只读取服务端回报的实际状态，不使用请求值。
import type { Device, RoomSample } from "../types";

export type Tone = "on" | "off" | "info" | "warn" | "offline";

export interface DeviceVisual {
  linked: boolean;
  online: boolean;
  /** 灯：亮着；空调：开机；窗帘：未全关 */
  on: boolean;
  /** 0～1：灯亮度、窗帘开合度 */
  level: number;
  /** 空调模式色 */
  color: string;
  label: string;
  tone: Tone;
}

const MODE_TEXT: Record<string, string> = { COOL: "制冷", HEAT: "制热", AUTO: "自动", FAN: "送风", DRY: "除湿" };
const MODE_COLOR: Record<string, string> = { COOL: "#38BDF8", HEAT: "#F97316", AUTO: "#34D399", FAN: "#A3E635", DRY: "#FACC15" };

const numOr = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v)) ? Number(v) : d);

export function deviceVisual(deviceType: string | undefined, device: Device | undefined, sample?: RoomSample): DeviceVisual {
  const base: DeviceVisual = { linked: !!device, online: !!device?.online, on: false, level: 0, color: "#94A3B8", label: "", tone: "off" };
  if (!device) return { ...base, label: "未关联设备", tone: "warn" };
  if (!device.online) return { ...base, label: "离线", tone: "offline" };
  const s = device.state ?? {};
  switch (deviceType) {
    case "LIGHT": {
      const on = s.power === true;
      const b = Math.max(0, Math.min(100, numOr(s.brightness, 100)));
      const k = numOr(s.colorTemperature, 4000);
      const color = k < 3500 ? "#ffd29a" : k < 5000 ? "#ffecd4" : "#e1edff";
      return { ...base, on, level: on ? b / 100 : 0, color, label: on ? `开 · ${Math.round(b)}% · ${k} K` : "关", tone: on ? "on" : "off" };
    }
    case "AC": {
      const on = s.power === true;
      const mode = String(s.mode ?? "AUTO");
      const speeds: Record<string,string> = {AUTO:"自动风",LOW:"低速",MEDIUM:"中速",HIGH:"高速"};
      const t = numOr(s.targetTemperature, NaN);
      const temp = Number.isFinite(t) ? `${t}℃` : "";
      return { ...base, on, level: on ? 1 : 0, color: MODE_COLOR[mode] ?? "#94A3B8", label: on ? `${MODE_TEXT[mode] ?? mode} ${temp} · ${speeds[String(s.fanSpeed ?? "AUTO")] ?? s.fanSpeed}` : `关 ${temp}`.trim(), tone: on ? "on" : "off" };
    }
    case "CURTAIN": {
      const p = Math.max(0, Math.min(100, numOr(s.position, 0)));
      return { ...base, on: p > 0, level: p / 100, color: "#7DD3FC", label: `开合 ${Math.round(p)}%`, tone: p > 0 ? "on" : "off" };
    }
    case "SENSOR": {
      if (sample?.sensorId && sample.sensorId !== device?.deviceId) sample = undefined;
      const t = sample?.temperature ?? numOr(s.temperature, NaN);
      const h = sample?.humidity ?? numOr(s.humidity, NaN);
      const label = Number.isFinite(t) ? `${Number(t).toFixed(1)}℃${Number.isFinite(h) ? ` · ${Math.round(Number(h))}%` : ""}` : "暂无读数";
      return { ...base, on: true, level: 1, color: "#C4B5FD", label, tone: "info" };
    }
    case "PRESENCE": {
      const lv = ["静止", "轻微", "走动", "剧烈"][numOr(s.activityLevel, 0)] ?? "";
      return { ...base, on: s.presence === true, level: s.presence === true ? 1 : 0, color: "#C4B5FD", label: s.presence === true ? `有人 · ${lv}` : s.presence === false ? "无人" : "暂无读数", tone: "info" };
    }
    case "GAS_ALARM":
      return s.alarm === true
        ? { ...base, on: true, level: 1, color: "#F87171", label: "燃气报警！", tone: "offline" }
        : { ...base, label: "燃气正常", tone: "info" };
    default:
      return { ...base, label: "在线", tone: "info" };
  }
}

export const TONE_STYLE: Record<Tone, { bg: string; fg: string; border: string }> = {
  on: { bg: "rgba(250, 204, 21, 0.92)", fg: "#1f2937", border: "#fde68a" },
  off: { bg: "rgba(30, 41, 59, 0.92)", fg: "#cbd5e1", border: "rgba(148,163,184,0.35)" },
  info: { bg: "rgba(124, 58, 237, 0.9)", fg: "#ffffff", border: "#c4b5fd" },
  warn: { bg: "rgba(180, 83, 9, 0.92)", fg: "#ffffff", border: "#fcd34d" },
  offline: { bg: "rgba(185, 28, 28, 0.92)", fg: "#ffffff", border: "#fca5a5" },
};
