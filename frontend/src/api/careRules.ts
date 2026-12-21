// 温控与照明规则的“参考实现”（纯函数）。
// 只在两处使用：浏览器 mock 模式、契约自测桩。真实系统由后端（叶妍泽 feature/week14-backend）实现，
// 网页永远以后端 GET /rooms/{id}/temperature-advice 的结果为准，不在前端自己做决策。
// 写在这里是为了：1) 后端没合并前能完整演示页面；2) 给后端一份可对照的算法与优先级说明。

import type { ClimateAction } from "../types";

export const HYSTERESIS = 1;
export const AC_MIN = 16;
export const AC_MAX = 30;

/** 需求规格 F5：夏 24～28 ℃、冬 18～22 ℃、春秋优先自然通风（区间取 20～26 ℃） */
export const SEASON_BAND: Record<string, [number, number]> = {
  WINTER: [18, 22],
  SUMMER: [24, 28],
  SPRING: [20, 26],
  AUTUMN: [20, 26],
};
export const SEASON_LABEL: Record<string, string> = { WINTER: "冬季", SUMMER: "夏季", SPRING: "春季", AUTUMN: "秋季" };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r1 = (v: number) => Math.round(v * 2) / 2; // 0.5 ℃ 步进，与模拟器空调一致

export interface TargetInput {
  season: string;
  outdoorTemperature?: number;
  temperature?: number;
  comfortMin: number;
  comfortMax: number;
  /** HOME / AWAY / SLEEP / null */
  scene?: string | null;
}

/**
 * 目标温度：
 *   1. 季节区间与舒适区间无交集时采用最近季节边界。
 *   2. 冬季取区间下限 +1（室外 ≤ 0 ℃ 再 +0.5），夏季取上限 −1（室外 ≥ 35 ℃ 再 −0.5），春秋取中点；
 *   3. 睡眠场景：冬季 −1、夏季 +1（仍不超出区间）；
 *   4. 最后限制在空调允许范围 16～30 ℃。
 */
export function computeTarget(p: TargetInput): { target: number; band: [number, number]; reasons: string[] } {
  const reasons: string[] = [];
  const season = SEASON_BAND[p.season] ? p.season : "SPRING";
  const [sLo, sHi] = SEASON_BAND[season];
  let lo = Math.max(sLo, p.comfortMin);
  let hi = Math.min(sHi, p.comfortMax);
  if (lo > hi) {
    lo = hi = clamp(p.comfortMin, sLo, sHi);
    reasons.push(`舒适区间与季节范围无交集，采用季节边界 ${lo}℃`);
  } else {
    reasons.push(`${SEASON_LABEL[season]}建议 ${sLo}～${sHi}℃ ∩ 舒适区间 ${p.comfortMin}～${p.comfortMax}℃ → ${lo}～${hi}℃`);
  }
  let target: number;
  const out = p.outdoorTemperature;
  if (season === "WINTER") {
    target = lo + 1;
    if (out != null && out <= 0) {
      target += 0.5;
      reasons.push(`室外 ${out}℃ 较冷，目标 +0.5℃`);
    }
  } else if (season === "SUMMER") {
    target = hi - 1;
    if (out != null && out >= 35) {
      target -= 0.5;
      reasons.push(`室外 ${out}℃ 炎热，目标 −0.5℃`);
    }
  } else {
    target = (lo + hi) / 2;
  }
  if (p.temperature != null) {
    const delta = p.temperature - clamp(target, lo, hi);
    const adjust = delta <= -2 ? 0.5 : delta >= 2 ? -0.5 : 0;
    target += adjust;
    reasons.push(`室温 ${p.temperature}℃，目标修正 ${adjust}℃`);
  }
  if (p.scene === "SLEEP") {
    if (season === "WINTER") target -= 1;
    if (season === "SUMMER") target += 1;
    reasons.push("睡眠场景：夜间目标放宽 1℃");
  }
  target = clamp(r1(target), lo, hi);
  return { target, band: [lo, hi], reasons };
}

export interface AcState {
  power?: boolean;
  mode?: string;
  targetTemperature?: number;
}

export interface DecideInput {
  temperature?: number;
  humidity?: number;
  target: number;
  season: string;
  humidityHigh: number;
  ac: AcState | null;
  acOnline: boolean;
  sensorOk: boolean;
  sensorProblem?: string;
  manualUntil?: string | null;
  scene?: string | null;
  hysteresis?: number;
}

export interface Decision {
  action: ClimateAction;
  reasons: string[];
  /** 需要下发的命令（只包含与空调实际状态不同的能力，避免重复下发） */
  commands: { capability: string; value: string | number | boolean }[];
}

/**
 * 规则冲突优先级（从高到低）：
 *   离家场景 > 手动接管 > 传感器离线/读数过期 > 温度偏离超出滞回（制热/制冷） > 高湿除湿 > 保持当前状态。
 * 燃气报警只生成提醒，不控制空调和燃气阀（需求规格 P3）。
 * 一台空调同一时刻只执行一个模式：制热/制冷优先于除湿。
 */
export function decide(p: DecideInput): Decision {
  const h = p.hysteresis ?? HYSTERESIS;
  const reasons: string[] = [];
  if (p.scene === "AWAY") return { action: "OFF", reasons: ["离家场景：家中无人，暂停自动温控"], commands: [] };
  if (p.manualUntil) return { action: "PAUSED_MANUAL", reasons: [`老人手动调节，自动控制暂停到 ${fmtClock(p.manualUntil)}`], commands: [] };
  if (!p.sensorOk || p.temperature == null) {
    return { action: p.temperature == null && p.sensorOk ? "NO_DATA" : "PAUSED_SENSOR", reasons: [p.sensorProblem ?? "暂无温湿度采样"], commands: [] };
  }
  if (!p.acOnline || !p.ac) return { action: "PAUSED_DEVICE", reasons: ["本房间空调离线或不存在，暂停自动调节"], commands: [] };
  const t = p.temperature;
  const low = p.target - h;
  const high = p.target + h;
  const want: Record<string, string | number | boolean> = {};
  let action: ClimateAction;
  if (t < low) {
    action = "HEAT";
    reasons.push(`室温 ${t}℃ 低于 目标 ${p.target}℃ − ${h}℃ = ${low}℃ → 制热`);
    Object.assign(want, { mode: "HEAT", targetTemperature: p.target, power: true });
  } else if (t > high) {
    action = "COOL";
    reasons.push(`室温 ${t}℃ 高于 目标 ${p.target}℃ + ${h}℃ = ${high}℃ → 制冷`);
    Object.assign(want, { mode: "COOL", targetTemperature: p.target, power: true });
  } else if (p.humidity != null && p.humidity > p.humidityHigh) {
    action = "DEHUMIDIFY";
    reasons.push(`室温在 ${low}～${high}℃ 滞回区间内；湿度 ${p.humidity}% 高于 ${p.humidityHigh}% → 除湿`);
    Object.assign(want, { mode: "DRY", power: true });
  } else {
    reasons.push(`室温 ${t}℃ 在 ${low}～${high}℃ 滞回区间内 → 保持当前状态，不重复下发`);
    // 除湿完成（湿度回落 5% 以上）后关掉除湿
    if (p.ac.power && p.ac.mode === "DRY" && p.humidity != null && p.humidity <= p.humidityHigh - 5) {
      reasons.push(`湿度 ${p.humidity}% 已回落，结束除湿`);
      want.power = false;
      action = "HOLD";
    } else if ((p.season === "SPRING" || p.season === "AUTUMN") && !p.ac.power) {
      action = "VENTILATE";
      reasons.push("春秋季优先自然通风，不开空调");
    } else {
      action = "HOLD";
    }
  }
  const commands = Object.entries(want)
    .filter(([k, v]) => p.ac![k as keyof AcState] !== v)
    .map(([capability, value]) => ({ capability, value }));
  // 先设模式和温度，最后开机（需求规格 表 5-1）
  commands.sort((a, b) => (a.capability === "power" ? 1 : 0) - (b.capability === "power" ? 1 : 0));
  if (!commands.length && action !== "HOLD" && action !== "VENTILATE") reasons.push("空调已处于该状态，不重复下发");
  return { action, reasons, commands };
}

export function fmtClock(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" });
}

/** HH:MM 是否落在 [start, end) 内（可跨午夜） */
export function inWindow(date: Date, start: string, end: string) {
  const m = date.getHours() * 60 + date.getMinutes();
  const toMin = (s: string) => {
    const [h, mm] = s.split(":").map(Number);
    return h * 60 + (mm || 0);
  };
  const a = toMin(start);
  const b = toMin(end);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
