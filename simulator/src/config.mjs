// 设备模拟器配置：全部可用环境变量或 --key=value 覆盖，默认值对应后端 SeedData 的种子数据。
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...v] = a.slice(2).split("=");
      return [k, v.length ? v.join("=") : "true"];
    }),
);

const pick = (envKey, argKey, fallback) => args[argKey] ?? process.env[envKey] ?? fallback;
const num = (envKey, argKey, fallback) => {
  const v = Number(pick(envKey, argKey, fallback));
  return Number.isFinite(v) ? v : fallback;
};

/** "3:1,4:2" → Map(3 → 1, 4 → 2) */
function pairs(text) {
  const m = new Map();
  for (const part of String(text || "").split(",")) {
    const [a, b] = part.split(":").map((s) => s.trim());
    if (a && b) m.set(a, b);
  }
  return m;
}

export const config = {
  backend: pick("SIM_BACKEND", "backend", "http://127.0.0.1:8080").replace(/\/$/, ""),
  // 设备发现与心跳使用模拟器身份，重置命令仍由有控制权限的家庭账号提交。
  user: pick("SIM_USER", "user", "simulator"),
  password: pick("SIM_PASSWORD", "password", "simulator-demo"),
  restoreUser: pick("SIM_VIEWER_USER", "viewer-user", "child"),
  restorePassword: pick("SIM_VIEWER_PASSWORD", "viewer-password", "child-demo"),
  viewerUser: pick("SIM_USER", "user", "simulator"),
  viewerPassword: pick("SIM_PASSWORD", "password", "simulator-demo"),
  // 发现失败时的静态映射（种子数据：传感器 3→主卧(1)，4→客厅(2)；空调 1→主卧，2→客厅）
  sensors: pairs(pick("SIM_SENSORS", "sensors", "3:1,4:2")),
  acs: pairs(pick("SIM_ACS", "acs", "1:1,2:2")),
  // 第 14 周：人体存在传感器、燃气报警器的静态映射（发现失败时用）；默认空 = 以后端设备为准，没有就本地虚拟
  presence: pairs(pick("SIM_PRESENCE", "presence", "")),
  gas: pairs(pick("SIM_GAS", "gas", "")),

  pollMs: num("SIM_POLL_MS", "poll-ms", 80),
  execMs: num("SIM_EXEC_MS", "exec-ms", 70),
  slowMs: num("SIM_SLOW_MS", "slow-ms", 3000),
  sampleMs: num("SIM_SAMPLE_MS", "sample-ms", 5000),
  envMs: num("SIM_ENV_MS", "env-ms", 10000),
  // 人体存在上报间隔：默认 2 s（×30 时约每模拟分钟一次），保证“2 分钟无活动关小夜灯”能被后端看到
  activityMs: num("SIM_ACTIVITY_MS", "activity-ms", 2000),
  // 环境时钟与室温变化的加速倍数：30 表示现实 1 秒 = 模拟 30 秒（一天约 48 分钟），便于课堂演示
  timeScale: num("SIM_TIME_SCALE", "time-scale", 30),
  // 季节：AUTO 按当前月份；也可固定为 SPRING/SUMMER/AUTUMN/WINTER，保证每次演示条件一致
  season: String(pick("SIM_SEASON", "season", "AUTO")).toUpperCase(),
  // 随机种子：相同种子 + 相同操作 → 相同读数序列，满足“可重复的初始状态”
  seed: num("SIM_SEED", "seed", 20261211),
  // 启动时预置的故障，如 "5:fail,7:timeout,10:offline"
  faults: pairs(pick("SIM_FAULTS", "faults", "")),
  controlPort: num("SIM_CONTROL_PORT", "control-port", 5180),
  quiet: pick("SIM_QUIET", "quiet", "false") === "true",
};

/** 与 SeedData.java 一致的设备初始状态，重置时用 */
export const INITIAL_STATES = {
  AC: { power: false, targetTemperature: 26, mode: "AUTO", fanSpeed: "AUTO" },
  LIGHT: { power: false, brightness: 50, colorTemperature: 4000 },
  CURTAIN: { position: 0 },
};
/** 个别设备的初始亮度与种子数据不同 */
export const INITIAL_OVERRIDES = { 床头灯: { brightness: 30 } };
