// 第 14 周 mock 规则与接口契约自测：cd frontend && npm test
// 覆盖：目标温度与 1℃ 滞回、制热不抖动、手动接管与恢复、场景部分成功、夜间小夜灯计时、
//      久无活动与燃气去重、按角色过滤提醒、权限、修改阈值即时生效。
// 用 esbuild 把 TS 源码临时打包后在 Node 里跑；它测的是 mock，后端合并后请用同样的步骤对真后端复测。
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(join(tmpdir(), "ehc-test-"));
await build({
  stdin: { contents: 'export * from "./src/bridge/polygon.ts"; export * from "./src/api/mockBackend.ts"; export * from "./src/api/careRules.ts";', resolveDir: join(here, ".."), loader: "ts" },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: join(out, "m.mjs"),
  logLevel: "error",
});
const { outline, contains, fits, overlaps, itemFits, MockBackend, computeTarget, decide } = await import(pathToFileURL(join(out, "m.mjs")).href);
rmSync(out, { recursive: true, force: true });

test("L 形房间允许凹口贴边建房，拒绝越界和交叉",()=>{
  const room=outline([[0,0],[200,0],[200,100],[100,100],[100,200],[0,200]]);
  assert.equal(contains(room,150,150),false);
  assert.equal(fits(room,[190,90],[90,190]),false);
  assert.equal(itemFits(room,{x:95,y:95,w:40,h:40,rotation:45}),false);
  assert.equal(overlaps(room,{x:100,y:100,w:100,h:100}),false);
  assert.equal(overlaps(room,{x:99,y:100,w:100,h:100}),true);
  assert.throws(()=>outline([[0,0],[200,200],[0,200],[150,0]]));
});

function setup(autoExecute = true) {
  const b = new MockBackend({ autoExecute, sceneStepGapMs: 0 });
  const call = (user, method, path, body) => {
    const r = b.handle(method, "/api" + path, body, user);
    return r;
  };
  const ok = (user, method, path, body) => {
    const r = call(user, method, path, body);
    assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const force = () => {
    b.db.care.lastEval = 0;
    call(null, "GET", "/health");
  };
  let clock = new Date(2026, 11, 20, 8, 0).getTime();
  const at = (h, m = 0) => {
    const d = new Date(clock);
    d.setHours(h, m, 0, 0);
    if (d.getTime() < clock) d.setDate(d.getDate() + 1);
    clock = d.getTime();
    return d.toISOString();
  };
  const plus = (min) => {
    clock += min * 60_000;
    return new Date(clock).toISOString();
  };
  const env = (season, light, simTime) => ok("simulator", "PUT", "/environment", { outdoorTemperature: season === "WINTER" ? 3 : 30, season, lightLevel: light, simTime });
  const sample = (sensor, t, h, simTime) => ok("simulator", "POST", `/sensors/${sensor}/samples`, { temperature: t, humidity: h, simTime });
  const presence = (sensor, p, lv, simTime) => ok("simulator", "POST", `/sensors/${sensor}/presence`, { presence: p, activityLevel: lv, simTime });
  const device = (id) => {
    const d = ok("child", "GET", `/devices/${id}`);
    return { ...d, state: JSON.parse(d.stateJson) };
  };
  return { b, call, ok, force, at, plus, env, sample, presence, device };
}

test("目标温度：季节区间 ∩ 舒适区间，睡眠场景放宽，限制在 16～30℃", () => {
  assert.equal(computeTarget({ season: "WINTER", outdoorTemperature: 5, comfortMin: 18, comfortMax: 26 }).target, 19);
  assert.equal(computeTarget({ season: "WINTER", outdoorTemperature: -3, comfortMin: 18, comfortMax: 26 }).target, 19.5);
  assert.equal(computeTarget({ season: "SUMMER", outdoorTemperature: 30, comfortMin: 18, comfortMax: 30 }).target, 27);
  assert.equal(computeTarget({ season: "SUMMER", outdoorTemperature: 30, comfortMin: 18, comfortMax: 30, scene: "SLEEP" }).target, 28);
  const odd = computeTarget({ season: "SUMMER", comfortMin: 20, comfortMax: 22 });
  assert.equal(odd.target, 24, "无交集时取最近的季节边界");
});

test("1℃ 滞回：区间内保持、只下发与实际状态不同的能力、先设模式后开机", () => {
  const ac = { power: false, mode: "AUTO", targetTemperature: 26 };
  const base = { target: 22, season: "WINTER", humidityHigh: 70, ac, acOnline: true, sensorOk: true };
  const heat = decide({ ...base, temperature: 20.5, humidity: 45 });
  assert.equal(heat.action, "HEAT");
  assert.deepEqual(heat.commands.map((c) => c.capability), ["mode", "targetTemperature", "power"]);
  assert.equal(decide({ ...base, temperature: 21.2, humidity: 45 }).action, "HOLD");
  assert.equal(decide({ ...base, temperature: 21.2, humidity: 45 }).commands.length, 0);
  const already = decide({ ...base, ac: { power: true, mode: "HEAT", targetTemperature: 22 }, temperature: 20 });
  assert.equal(already.commands.length, 0, "已在制热不重复下发");
  assert.equal(decide({ ...base, temperature: 22, humidity: 85 }).action, "DEHUMIDIFY");
  assert.equal(decide({ ...base, temperature: 18, humidity: 85 }).action, "HEAT", "制热优先于除湿，一台空调只执行一个模式");
  assert.equal(decide({ ...base, temperature: 18, manualUntil: "2026-12-20T10:00:00Z" }).action, "PAUSED_MANUAL");
  assert.equal(decide({ ...base, temperature: 18, sensorOk: false, sensorProblem: "离线" }).action, "PAUSED_SENSOR");
  assert.equal(decide({ ...base, temperature: 18, scene: "AWAY" }).action, "OFF");
});

test("主流程：主卧低温 → 制热命令 → 执行回报 → 室温进入区间后不再下发（无抖动）；客厅独立", () => {
  const t = setup(true);
  t.env("WINTER", 50, t.at(10));
  t.sample(3, 15.5, 45, t.plus(1));
  t.sample(4, 21.5, 45, t.plus(0));
  t.force();
  const ac1 = t.device(1);
  assert.equal(ac1.state.power, true);
  assert.equal(ac1.state.mode, "HEAT");
  assert.equal(ac1.state.targetTemperature, 22);
  const advice = t.ok("elder", "GET", "/rooms/1/temperature-advice");
  assert.equal(advice.action, "HEAT");
  assert.equal(advice.targetTemperature, 22);
  assert.ok(advice.reasons.some((r) => r.includes("制热")));
  assert.equal(t.device(2).state.power, false, "客厅读数在区间内，客厅空调不动");
  const count = t.ok("child", "GET", "/logs/commands").length;
  for (const temp of [21.3, 21.6, 22.4, 22.9, 22.2]) {
    t.sample(3, temp, 45, t.plus(1));
    t.force();
  }
  assert.equal(t.ok("child", "GET", "/logs/commands").length, count, "滞回区间内不重复下发");
  assert.equal(t.ok("elder", "GET", "/rooms/1/temperature-advice").action, "HOLD");
});

test("老人手动调节 → 暂停自动控制并记录截止时间；恢复后按最新读数重新判断", () => {
  const t = setup(true);
  t.env("WINTER", 50, t.at(10));
  t.sample(3, 21.5, 45, t.plus(1));
  t.force();
  t.ok("elder", "POST", "/devices/1/commands", { capability: "power", value: false });
  t.sample(3, 16, 45, t.plus(1));
  t.force();
  let a = t.ok("elder", "GET", "/rooms/1/temperature-advice");
  assert.equal(a.action, "PAUSED_MANUAL");
  assert.ok(a.manualOverrideUntil);
  assert.equal(t.device(1).state.power, false, "接管期间不自动开空调");
  t.ok("elder", "PUT", "/rooms/1/manual-override", { manualOverride: false });
  a = t.ok("elder", "GET", "/rooms/1/temperature-advice");
  assert.equal(a.action, "HEAT");
  assert.equal(t.device(1).state.power, true);
  // 到期自动恢复
  t.ok("elder", "PUT", "/rooms/1/manual-override", { manualOverride: true, minutes: 30 });
  t.sample(3, 16, 45, t.plus(31));
  t.force();
  a = t.ok("elder", "GET", "/rooms/1/temperature-advice");
  assert.notEqual(a.action, "PAUSED_MANUAL");
  assert.ok(a.reasons.some((r) => r.includes("到期")));
});

test("传感器离线或读数过期 → 暂停该房间自动调节并给出原因", () => {
  const t = setup(true);
  t.env("WINTER", 50, t.at(10));
  t.sample(3, 15, 45, t.plus(1));
  t.ok("simulator", "PUT", "/devices/3/online", { online: false });
  t.force();
  const a = t.ok("elder", "GET", "/rooms/1/temperature-advice");
  assert.equal(a.action, "PAUSED_SENSOR");
  assert.ok(a.reasons.some((r) => r.includes("离线")));
});

test("回家场景：客厅空调离线时其余动作照常，逐台返回结果（部分成功）", () => {
  const t = setup(true);
  t.env("WINTER", 50, t.at(18));
  t.ok("simulator", "PUT", "/devices/2/online", { online: false });
  const exe = t.ok("elder", "POST", "/scenes/1/execute", {});
  const done = t.ok("elder", "GET", `/scene-executions/${exe.executionId}`);
  assert.equal(done.status, "PARTIAL");
  const light = done.steps.find((s) => s.deviceId === 6 && s.capability === "power");
  assert.equal(light.status, "SUCCESS");
  const acSteps = done.steps.filter((s) => s.deviceId === 2);
  assert.ok(acSteps.length >= 2 && acSteps.every((s) => s.status === "REJECTED" && s.reason.includes("离线")));
  assert.ok(done.summary.includes("客厅空调"));
  assert.equal(t.device(6).state.power, true);
});

test("场景权限与配置：老人只能执行；管理员改动作后下次执行用新值；停用后不能执行", () => {
  const t = setup(true);
  assert.equal(t.call("elder", "POST", "/scenes", { name: "x", actions: [] }).status, 403);
  assert.equal(t.call("elder", "PUT", "/scenes/1", {}).status, 403);
  assert.equal(t.call("elder", "PUT", "/care-settings", { inactivityHours: 1 }).status, 403);
  const created = t.ok("child", "POST", "/scenes", { name: "看电视", trigger: { type: "MANUAL" }, actions: [{ deviceId: 6, capability: "brightness", value: 40, delaySeconds: 0 }] });
  t.ok("elder", "POST", `/scenes/${created.id}/execute`, {});
  assert.equal(t.device(6).state.brightness, 40);
  t.ok("child", "PUT", `/scenes/${created.id}`, { name: "看电视", trigger: { type: "MANUAL" }, actions: [{ deviceId: 6, capability: "brightness", value: 25, delaySeconds: 0 }] });
  t.ok("elder", "POST", `/scenes/${created.id}/execute`, {});
  assert.equal(t.device(6).state.brightness, 25, "修改配置后下次触发立即使用新值");
  assert.equal(t.call("child", "POST", "/scenes", { name: "坏", actions: [{ deviceId: 6, capability: "brightness", value: 300 }] }).status, 400, "参数越界在保存时拒绝");
  t.ok("child", "PUT", `/scenes/${created.id}/enabled`, { enabled: false });
  assert.equal(t.call("elder", "POST", `/scenes/${created.id}/execute`, {}).status, 409);
  assert.equal(t.call("child", "DELETE", "/scenes/1").status, 400, "预置场景不能删除");
});

test("夜间光线暗 + 有活动 → 开走廊小夜灯（低亮度）；连续 2 分钟无活动关闭，再次活动重新计时", () => {
  const t = setup(true);
  t.env("WINTER", 0, t.at(2));
  t.presence(15, false, 0, t.plus(0));
  t.presence(14, true, 2, t.plus(1));
  t.force();
  t.force();
  let nl = t.device(8);
  assert.equal(nl.state.power, true);
  assert.equal(nl.state.brightness, 10);
  t.presence(14, true, 0, t.plus(1));
  t.force();
  assert.equal(t.device(8).state.power, true, "1 分钟内不关");
  t.presence(15, true, 2, t.plus(0.5)); // 再次活动，重新计时
  t.presence(15, false, 0, t.plus(1.6));
  t.force();
  assert.equal(t.device(8).state.power, true, "从最近一次活动起算，还没到 2 分钟");
  t.presence(15, false, 0, t.plus(1));
  t.force();
  assert.equal(t.device(8).state.power, false, "连续 2 分钟无活动后关闭");
  const elderAlerts = t.ok("elder", "GET", "/alerts");
  const childAlerts = t.ok("child", "GET", "/alerts");
  assert.ok(elderAlerts.some((a) => a.type === "NIGHT_LIGHT"), "老人能看到夜间照明记录");
  assert.ok(!childAlerts.some((a) => a.type === "NIGHT_LIGHT"), "夜间起身明细默认不对子女显示");
});

test("白天久无活动 3 小时 → 一条关怀提醒，持续期间只合并计数；有活动后结束", () => {
  const t = setup(true);
  t.env("WINTER", 50, t.at(9));
  t.presence(15, true, 2, t.plus(0));
  t.presence(15, true, 0, t.plus(10));
  t.force();
  assert.equal(t.ok("child", "GET", "/alerts").filter((a) => a.type === "INACTIVITY").length, 0);
  for (let i = 0; i < 4; i++) {
    t.presence(15, true, 0, t.plus(60));
    t.force();
  }
  const list = t.ok("child", "GET", "/alerts").filter((a) => a.type === "INACTIVITY");
  assert.equal(list.length, 1, "只生成一条");
  assert.ok(list[0].count >= 2, "持续期间合并计数");
  assert.ok(t.ok("elder", "GET", "/alerts").some((a) => a.type === "INACTIVITY"));
  // 修改阈值即时生效 + 有活动后结束
  t.presence(15, true, 2, t.plus(1));
  t.force();
  assert.equal(t.ok("child", "GET", "/alerts?status=open").filter((a) => a.type === "INACTIVITY").length, 0);
});

test("燃气报警：持续报警只一条提醒（老人和管理员都可见）；解除后结束；已读按账号区分", () => {
  const t = setup(true);
  t.env("WINTER", 50, t.at(11));
  for (let i = 0; i < 3; i++) t.ok("simulator", "POST", "/sensors/16/gas", { alarm: true, simTime: t.plus(1) });
  const child = t.ok("child", "GET", "/alerts").filter((a) => a.type === "GAS");
  assert.equal(child.length, 1);
  assert.equal(child[0].count, 3);
  assert.equal(child[0].level, "URGENT");
  t.ok("child", "PUT", `/alerts/${child[0].id}/read`, {});
  assert.equal(t.ok("child", "GET", "/alerts").find((a) => a.type === "GAS").status, "READ");
  assert.equal(t.ok("elder", "GET", "/alerts").find((a) => a.type === "GAS").status, "OPEN", "已读按账号区分");
  t.ok("simulator", "POST", "/sensors/16/gas", { alarm: false, simTime: t.plus(1) });
  assert.equal(t.ok("elder", "GET", "/alerts").find((a) => a.type === "GAS").status, "RESOLVED");
});

test("设备离线提醒只给管理员；上线后结束", () => {
  const t = setup(true);
  t.ok("simulator", "PUT", "/devices/2/online", { online: false });
  t.force();
  assert.ok(t.ok("child", "GET", "/alerts").some((a) => a.type === "DEVICE_OFFLINE" && a.deviceId === 2));
  assert.ok(!t.ok("elder", "GET", "/alerts").some((a) => a.type === "DEVICE_OFFLINE"));
  t.ok("simulator", "PUT", "/devices/2/online", { online: true });
  t.force();
  assert.equal(t.ok("child", "GET", "/alerts").find((a) => a.type === "DEVICE_OFFLINE").status, "RESOLVED");
});

test("高湿除湿：室温在区间内、湿度超阈值 → DRY；改高湿阈值后即时生效", () => {
  const t = setup(true);
  t.env("WINTER", 50, t.at(14));
  t.sample(4, 22, 82, t.plus(1));
  t.force();
  assert.equal(t.device(2).state.mode, "DRY");
  assert.equal(t.ok("elder", "GET", "/rooms/2/temperature-advice").action, "DEHUMIDIFY");
  t.ok("child", "PUT", "/care-settings", { humidityHigh: 90 });
  assert.equal(t.ok("elder", "GET", "/rooms/2/temperature-advice").action, "HOLD");
});
