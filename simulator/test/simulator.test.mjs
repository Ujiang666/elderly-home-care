// 运行：cd simulator && npm test（等同 node --test，自动查找 *.test.mjs）
import assert from "node:assert/strict";
import test from "node:test";
import { Environment, RoomClimate } from "../src/climate.mjs";
import { Simulator } from "../src/simulator.mjs";

const baseConfig = {
  backend: "http://127.0.0.1:1",
  user: "simulator",
  password: "x",
  viewerUser: "",
  sensors: new Map([["3", "1"], ["4", "2"]]),
  acs: new Map([["1", "1"], ["2", "2"]]),
  faults: new Map(),
  timeScale: 30,
  season: "WINTER",
  seed: 42,
  execMs: 0,
  slowMs: 0,
};

test("相同种子得到相同的读数序列（可重复演示）", () => {
  const run = () => {
    const env = new Environment(baseConfig);
    const room = new RoomClimate("1", "主卧", env, -1);
    return Array.from({ length: 5 }, () => room.step(null));
  };
  assert.deepEqual(run(), run());
});

test("两个房间的模型互相独立：开主卧空调不影响客厅", () => {
  const env = new Environment(baseConfig);
  const bedroom = new RoomClimate("1", "主卧", env, -1);
  const living = new RoomClimate("2", "客厅", env, 0.5);
  const livingBefore = living.temperature;
  bedroom.lastStep -= 600_000; // 模拟经过 10 分钟 ×30
  living.lastStep -= 600_000;
  const ac = { power: true, mode: "HEAT", targetTemperature: 24 };
  const b = bedroom.step(ac);
  const l = living.step(null);
  assert.ok(b.temperature > 20, `主卧开制热后应升温，实际 ${b.temperature}`);
  assert.ok(Math.abs(l.temperature - livingBefore) < 3, "客厅只受自身模型影响");
});

test("制冷模式不会把房间加热", () => {
  const env = new Environment(baseConfig);
  const room = new RoomClimate("1", "主卧", env, 0);
  room.temperature = 15;
  room.lastStep -= 600_000;
  const r = room.step({ power: true, mode: "COOL", targetTemperature: 26 });
  assert.ok(r.temperature < 16, `制冷模式下低于目标温度时不应升温，实际 ${r.temperature}`);
});

test("冬季光照夜间为 0、室外温度在季节范围内", () => {
  const env = new Environment(baseConfig);
  env.startSim = new Date(2026, 11, 11, 2, 0).getTime();
  env.startReal = Date.now();
  assert.equal(env.lightLevel(), 0);
  const t = env.outdoorTemperature();
  assert.ok(t >= -5 && t <= 15, `冬季室外温度 ${t}`);
  assert.equal(env.snapshot().season, "WINTER");
});

test("requestedValue 字符串按能力类型还原", () => {
  const sim = new Simulator(baseConfig, () => {});
  sim.capabilities.set("AC", { power: { type: "boolean" }, targetTemperature: { type: "number", min: 16, max: 30 }, mode: { type: "enum", values: ["COOL", "HEAT", "AUTO"] } });
  assert.equal(sim.parseValue("AC", "power", "true"), true);
  assert.equal(sim.parseValue("AC", "targetTemperature", "24"), 24);
  assert.equal(sim.parseValue("AC", "mode", "COOL"), "COOL");
});

test("空调目标温度按 0.5℃ 步进并限制在能力范围内", () => {
  const sim = new Simulator(baseConfig, () => {});
  sim.capabilities.set("AC", { targetTemperature: { type: "number", min: 16, max: 30 } });
  const d = sim.device("1");
  d.type = "AC";
  assert.equal(sim.apply(d, "targetTemperature", 24.3), 24.5);
  assert.equal(sim.apply(d, "targetTemperature", 35), 30);
  assert.equal(d.state.targetTemperature, 30);
});

test("限次故障用完后自动恢复正常", () => {
  const sim = new Simulator(baseConfig, () => {});
  const d = sim.device("5");
  d.fault = { mode: "fail", remaining: 2 };
  assert.equal(sim.consumeFault(d), "fail");
  assert.equal(sim.consumeFault(d), "fail");
  assert.equal(sim.consumeFault(d), "none");
});
