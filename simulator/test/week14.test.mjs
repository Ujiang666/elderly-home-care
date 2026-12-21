// 第 14 周：人体活动、燃气、预设、推进模拟时间、分房间独立变化
// 运行：cd simulator && npm test
import assert from "node:assert/strict";
import test from "node:test";
import { ActivityModel, roomKind } from "../src/activity.mjs";
import { Environment, RoomClimate } from "../src/climate.mjs";
import { PRESETS } from "../src/presets.mjs";
import { Simulator } from "../src/simulator.mjs";

// 后端地址指向不可达端口：网络调用会失败并记录日志，不影响本地模型
const baseConfig = () => ({
  backend: "http://127.0.0.1:1",
  user: "simulator",
  password: "x",
  viewerUser: "",
  sensors: new Map([["3", "1"], ["4", "2"]]),
  acs: new Map([["1", "1"], ["2", "2"]]),
  presence: new Map(),
  gas: new Map(),
  faults: new Map(),
  timeScale: 30,
  season: "WINTER",
  seed: 42,
  execMs: 0,
  slowMs: 0,
});

test("分室光照独立覆盖，设备变更后同步房间且删除后不复活", async () => {
  const sim = new Simulator(baseConfig(), () => {});
  const rooms = [{id:1,name:"主卧"},{id:2,name:"客厅"}];
  const devices = [{id:3,type:"SENSOR",name:"测试",roomId:1,online:true}];
  sim.viewer = {get: async path => path === "/rooms" ? rooms : path === "/devices" ? devices : []};
  await sim.discover();
  sim.env.manualLight = 80;
  assert.deepEqual(sim.environmentSnapshot().roomLightLevels, {"1":60,"2":80});
  sim.lightOverrides.set("1", 9);
  assert.deepEqual(sim.environmentSnapshot().roomLightLevels, {"1":9,"2":80});
  devices[0].roomId = 2;
  await sim.discover(true);
  assert.equal(sim.devices.get("3").roomId, "2");
  devices.pop();
  await sim.discover(true);
  assert.equal(sim.devices.has("3"), false);
});

test("心跳仅包含在线的真实设备，跳过故障、离线和本地虚拟设备", async () => {
  const sim = new Simulator(baseConfig(), () => {});
  sim.devices = new Map([
    ["1",{id:"1",online:true,fault:{mode:"none"}}],
    ["2",{id:"2",online:false,fault:{mode:"none"}}],
    ["3",{id:"3",online:true,fault:{mode:"offline"}}],
    ["4",{id:"4",online:true,virtual:true}],
  ]);
  let report;
  sim.api = {post:async (path,ids) => { report={path,ids}; }};
  await sim.heartbeat();
  assert.deepEqual(report,{path:"/heartbeat",ids:[1]});
});

async function newSim() {
  const logs = [];
  const sim = new Simulator(baseConfig(), (text, level) => logs.push({ text, level }));
  await sim.discover();
  return { sim, logs };
}

test("日常作息：白天在客厅活动，夜间在主卧静止；同一种子结果相同", () => {
  const run = () => {
    const env = new Environment({ season: "WINTER", timeScale: 30, seed: 1 });
    const act = new ActivityModel(env, 7);
    act.addRoom("1", "主卧", "bedroom");
    act.addRoom("2", "客厅", "living");
    env.startSim = new Date(2026, 11, 20, 10, 0).getTime();
    env.startReal = Date.now();
    const day = [act.state("1"), act.state("2")];
    env.startSim = new Date(2026, 11, 20, 23, 0).getTime();
    env.startReal = Date.now();
    const night = [act.state("1"), act.state("2")];
    return { day, night };
  };
  const a = run();
  assert.equal(a.day[0].presence, false);
  assert.equal(a.day[1].presence, true);
  assert.ok(a.day[1].activityLevel >= 1);
  assert.equal(a.night[0].presence, true);
  assert.equal(a.night[0].activityLevel, 0);
  assert.equal(a.night[1].presence, false);
  assert.deepEqual(run(), a);
});

test("活动覆盖到期后回到日常作息", () => {
  const env = new Environment({ season: "WINTER", timeScale: 30, seed: 1 });
  const act = new ActivityModel(env, 7);
  act.addRoom("2", "客厅", "living");
  env.startSim = new Date(2026, 11, 20, 23, 0).getTime();
  env.startReal = Date.now();
  act.setOverride("2", { presence: true, activityLevel: 2, minutes: 5, label: "测试" });
  assert.equal(act.state("2").activityLevel, 2);
  env.shift(6);
  assert.equal(act.state("2").presence, false, "5 分钟后恢复夜间作息（客厅无人）");
});

test("roomKind 按名称推断房间用途", () => {
  assert.equal(roomKind("主卧"), "bedroom");
  assert.equal(roomKind("客厅"), "living");
  assert.equal(roomKind("厨房"), "other");
});

test("跳转时刻只向前，且光照随模拟时间变化（02:00 为 0）", () => {
  const env = new Environment({ season: "WINTER", timeScale: 30, seed: 1 });
  const before = env.now().getTime();
  env.shift(env.minutesUntil("02:00"));
  assert.ok(env.now().getTime() > before);
  assert.equal(env.now().getHours(), 2);
  assert.equal(env.lightLevel(), 0);
  env.manualLight = 35;
  assert.equal(env.lightLevel(), 35);
  assert.ok(env.snapshot().simTime, "环境上报带 simTime");
  assert.throws(() => env.minutesUntil("25:00"));
});

test("推进模拟时间：主卧制热后逐步回升，客厅不开空调独立变化", async () => {
  const { sim } = await newSim();
  const bedroom = sim.rooms.get("1");
  const living = sim.rooms.get("2");
  bedroom.set({ temperature: 15.5 });
  living.set({ temperature: 19 });
  sim.device("1").state = { power: true, mode: "HEAT", targetTemperature: 22 };
  sim.device("2").state = { power: false, mode: "AUTO", targetTemperature: 26 };
  const temps = [];
  for (let i = 0; i < 4; i++) {
    await sim.advance(5);
    temps.push(bedroom.temperature);
  }
  for (let i = 1; i < temps.length; i++) assert.ok(temps[i] > temps[i - 1], `主卧应持续升温：${temps.join(" → ")}`);
  assert.ok(temps.at(-1) > 19, `20 分钟后主卧应明显回升，实际 ${temps.at(-1).toFixed(2)}`);
  assert.ok(Math.abs(living.temperature - 19) < 3, `客厅只受自身模型影响，实际 ${living.temperature.toFixed(2)}`);
  assert.ok(living.temperature < temps.at(-1), "客厅没有制热，应低于主卧");
});

test("除湿 DRY：湿度下降、温度基本不变", () => {
  const env = new Environment({ season: "SUMMER", timeScale: 30, seed: 1 });
  const room = new RoomClimate("2", "客厅", env, 0);
  room.humidityOffset = 25;
  room.set({ temperature: 26, humidity: 85 });
  room.equilibriumOverride = 26;
  room.integrate({ power: true, mode: "DRY", targetTemperature: 26 }, 1800);
  assert.ok(room.humidity < 75, `除湿后湿度应下降，实际 ${room.humidity.toFixed(1)}`);
  assert.ok(Math.abs(room.temperature - 26) < 1.5, `除湿不应大幅改变温度，实际 ${room.temperature.toFixed(1)}`);
});

test("没有后端人体存在/燃气设备时建本地虚拟设备，且只提示一次", async () => {
  const { sim, logs } = await newSim();
  const virtual = [...sim.devices.values()].filter((d) => d.virtual);
  assert.equal(virtual.filter((d) => d.type === "PRESENCE").length, 2);
  assert.equal(virtual.filter((d) => d.type === "GAS_ALARM").length, 1);
  assert.equal(sim.activity.rooms.get("1").kind, "bedroom");
  assert.equal(sim.activity.rooms.get("2").kind, "living");
  sim.setupActivity();
  assert.equal(logs.filter((l) => l.text.includes("本地模拟")).length, 1);
});

test("预设可重复触发：连按两次结果相同；恢复正常清除", async () => {
  const { sim } = await newSim();
  const ids = PRESETS.map((p) => p.id);
  for (const id of ["cold-bedroom", "humid-living", "night-wake", "daytime-inactive", "gas-alarm", "device-offline", "normal"]) assert.ok(ids.includes(id), id);

  await sim.applyPreset("cold-bedroom");
  const once = sim.rooms.get("1").temperature;
  await sim.applyPreset("cold-bedroom");
  assert.ok(Math.abs(sim.rooms.get("1").temperature - once) < 0.2);
  assert.equal(sim.env.season(), "WINTER");

  await sim.applyPreset("humid-living");
  assert.ok(sim.rooms.get("2").humidity >= 80);

  await sim.applyPreset("night-wake");
  assert.equal(sim.env.now().getHours(), 2);
  assert.equal(sim.env.lightLevel(), 0);
  assert.equal(sim.activity.state("1").activityLevel, 2, "主卧起身走动");
  await sim.advance(2);
  assert.equal(sim.activity.state("2").activityLevel, 2, "随后客厅（走廊）有活动");
  await sim.advance(8);
  assert.equal(sim.activity.state("2").presence, false, "回房后客厅无人，后端应在 2 分钟后关小夜灯");

  await sim.applyPreset("daytime-inactive");
  assert.equal(sim.env.now().getHours(), 9);
  await sim.advance(180);
  assert.equal(sim.activity.state("2").activityLevel, 0, "推进 3 小时仍然静止");

  await sim.applyPreset("gas-alarm");
  assert.equal(sim.gas.alarm, true);
  assert.equal(sim.device("v-gas").state.alarm, true);

  await sim.applyPreset("normal");
  assert.equal(sim.gas.alarm, false);
  assert.equal(sim.rooms.get("2").humidityOffset, 0);
  assert.equal(sim.activity.overrides.size, 0);
});

test("所有上报带 simTime；推进时间后模拟时钟单调递增", async () => {
  const { sim } = await newSim();
  const t0 = sim.env.now().getTime();
  await sim.advance(30);
  const t1 = sim.env.now().getTime();
  assert.ok(t1 - t0 >= 30 * 60_000);
  await sim.jumpTo("06:00");
  assert.ok(sim.env.now().getTime() > t1);
  assert.throws(() => sim.setTimeScale(0));
  sim.setTimeScale(5);
  assert.equal(sim.env.timeScale, 5);
  assert.ok(Math.abs(sim.env.now().getTime() - t1) > 0);
});

test("迟到的设备发现可恢复心跳，主动离线后换房仍保持离线", async () => {
  const sim = new Simulator(baseConfig(), () => {});
  const lamp={id:9,type:"LIGHT",roomId:1,online:false,name:"测试灯"};
  sim.viewer={get:async path=>path==="/devices"?[lamp]:path==="/rooms"?[{id:1,name:"一"},{id:2,name:"二"}]:[]};
  const beats=[];
  sim.api={post:async (_,ids)=>beats.push(ids),put:async()=>{}};
  await sim.discover(true);
  await sim.heartbeat();
  assert.ok(beats[0].includes(9));
  await sim.setOnline("9",false);
  lamp.roomId=2;
  await sim.discover(true);
  await sim.heartbeat();
  assert.ok(!beats[1].includes(9));
});

test("周期任务异常一次后下一次仍执行",async()=>{
  const config={...baseConfig(),pollMs:10,sampleMs:60000,envMs:60000};
  const sim=new Simulator(config,()=>{});
  let calls=0;
  sim.pollCommands=async()=>{if(++calls===1) throw new Error("test");};
  for(const k of ["heartbeat","pushEnvironment","sampleAll","reportActivity"]) sim[k]=async()=>{};
  try {
    await sim.start();
    for(let i=0;i<50 && calls<2;i++) await new Promise(resolve=>setTimeout(resolve,20));
    assert.ok(calls>=2);
  } finally {sim.stop();}
});
