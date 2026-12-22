// 人体活动与燃气报警模型（第 14 周新增）。
//
// 人体存在传感器每个房间一台，上报 presence（有没有人）和 activityLevel（0 静止 / 1 轻微 / 2 走动 / 3 剧烈）。
// 后端把 activityLevel ≥ 1 视为“有活动”，用于：夜间起身开小夜灯、无人关灯、白天久无活动提醒。
//
// 没有预设时按“日常作息”自动生成（同一种子 + 同一模拟时间 → 同一结果）：
//   07:00～22:00 在客厅活动（每 10 模拟分钟随机 1 或 2 级），主卧无人；
//   22:00～07:00 在主卧睡觉（有人、0 级），客厅无人。
// 预设通过 override 覆盖某个房间一段模拟时间，到期后回到日常作息。

/** 由种子和时间片得到稳定的伪随机数（不消耗 Environment 的随机序列，保证温湿度读数不受影响） */
function hashRand(seed, slot) {
  let h = (seed ^ Math.imul(slot, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const ACTIVITY_LABEL = ["静止", "轻微", "走动", "剧烈"];

export class ActivityModel {
  /**
   * @param env   Environment（提供模拟时钟）
   * @param rooms [{ roomId, name, kind }]，kind = "bedroom" | "living" | "other"
   */
  constructor(env, seed) {
    this.env = env;
    this.seed = seed;
    this.rooms = new Map();
    /** roomId → [{ presence, activityLevel, from, until, label }]（模拟时间毫秒） */
    this.overrides = new Map();
  }

  addRoom(roomId, name, kind) {
    this.rooms.set(String(roomId), { roomId: String(roomId), name, kind });
  }

  reset() {
    this.overrides.clear();
  }

  /** 让某房间在 [from, from+minutes) 这段模拟时间内保持指定状态 */
  setOverride(roomId, { presence, activityLevel, minutes, startInMinutes = 0, label = "" }) {
    const id = String(roomId);
    if (!this.rooms.has(id)) throw new Error(`没有房间 ${roomId} 的人体存在模型`);
    const level = Math.max(0, Math.min(3, Math.round(Number(activityLevel ?? 0))));
    const from = this.env.now().getTime() + startInMinutes * 60_000;
    const until = minutes == null ? Infinity : from + Number(minutes) * 60_000;
    const list = this.overrides.get(id) ?? [];
    list.push({ presence: presence === true, activityLevel: presence === true ? level : 0, from, until, label });
    this.overrides.set(id, list);
  }

  clearOverrides(roomId) {
    if (roomId == null) this.overrides.clear();
    else this.overrides.delete(String(roomId));
  }

  /** 日常作息 */
  routine(room, t) {
    const hour = t.getHours() + t.getMinutes() / 60;
    const day = hour >= 7 && hour < 22;
    if (room.kind === "living") {
      if (!day) return { presence: false, activityLevel: 0, source: "日常作息（夜间不在客厅）" };
      const slot = Math.floor(t.getTime() / 600_000); // 每 10 模拟分钟换一次
      return { presence: true, activityLevel: hashRand(this.seed, slot) < 0.6 ? 1 : 2, source: "日常作息（白天在客厅活动）" };
    }
    if (room.kind === "bedroom") {
      if (day) return { presence: false, activityLevel: 0, source: "日常作息（白天不在主卧）" };
      return { presence: true, activityLevel: 0, source: "日常作息（夜间在主卧睡觉）" };
    }
    return { presence: false, activityLevel: 0, source: "日常作息" };
  }

  /** 某房间当前状态：生效中的最新 override 优先，否则日常作息 */
  state(roomId) {
    const room = this.rooms.get(String(roomId));
    if (!room) return null;
    const t = this.env.now();
    const ms = t.getTime();
    const list = this.overrides.get(room.roomId) ?? [];
    // 清理已过期的
    const alive = list.filter((o) => o.until > ms);
    if (alive.length !== list.length) this.overrides.set(room.roomId, alive);
    const active = alive.filter((o) => o.from <= ms).at(-1);
    if (active) {
      return {
        presence: active.presence,
        activityLevel: active.activityLevel,
        source: active.label || "手动设定",
        until: Number.isFinite(active.until) ? new Date(active.until).toISOString() : null,
      };
    }
    return { ...this.routine(room, t), until: null };
  }

  snapshot() {
    return [...this.rooms.values()].map((r) => ({ roomId: r.roomId, name: r.name, kind: r.kind, ...this.state(r.roomId) }));
  }
}

/** 燃气报警器：alarm 为真时持续上报，直到手动清除（不控制燃气阀，需求规格 P3） */
export class GasModel {
  constructor() {
    this.alarm = false;
    this.since = null;
  }
  set(alarm, at) {
    const next = alarm === true;
    if (next && !this.alarm) this.since = at;
    if (!next) this.since = null;
    this.alarm = next;
  }
}

/** 根据房间名称推断房间用途，决定日常作息 */
export function roomKind(name) {
  const n = String(name ?? "");
  if (/卧/.test(n)) return "bedroom";
  if (/客厅|起居|走廊/.test(n)) return "living";
  return "other";
}
