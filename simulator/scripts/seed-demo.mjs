#!/usr/bin/env node
// 写入“完整演示数据”：主卧、客厅的墙体与家具，13 台设备全部布放到平面图上并关联。
// 用子女账号走正式接口写入，可重复执行（先清空这两个房间的家具再写），保证每次演示起点一致。
// “空白环境”= 删除后端 H2 数据目录后重启后端（只有房间与 13 台设备，平面图上没有家具）。
//
//   node scripts/seed-demo.mjs [--backend=http://127.0.0.1:8080] [--user=child] [--password=child-demo]
import { createClient } from "../src/backend.mjs";

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=") ?? process.env[`SIM_${k.toUpperCase()}`] ?? d;
const api = createClient(arg("backend", "http://127.0.0.1:8080").replace(/\/$/, ""), arg("user", "child"), arg("password", "child-demo"));

// 房间在整屋中的位置（cm），与前端 layout_json.origin 约定一致
const ROOMS = {
  主卧: { origin: { x: 0, y: 0 } },
  客厅: { origin: { x: 800, y: 0 } },
};
// 坐标为房间内左上角（cm）；device 为设备名称（按名称找 ID，不依赖自增值）
const ITEMS = {
  主卧: [
    { type: "BED", name: "双人床", x: 310, y: 370, width: 180, height: 200 },
    { type: "WARDROBE", name: "衣柜", x: 30, y: 30, width: 160, height: 60 },
    { type: "AC", device: "主卧空调", x: 355, y: 20 },
    { type: "LIGHT", device: "主卧顶灯", x: 385, y: 260 },
    { type: "LIGHT", device: "床头灯", x: 520, y: 380 },
    { type: "CURTAIN", device: "主卧窗帘", x: 630, y: 20 },
    { type: "SENSOR", device: "主卧温湿度传感器", x: 760, y: 290 },
  ],
  客厅: [
    { type: "SOFA", name: "三人沙发", x: 400, y: 560, width: 200, height: 90 },
    { type: "TABLE", name: "餐桌", x: 100, y: 330, width: 120, height: 80 },
    { type: "AC", device: "客厅空调", x: 455, y: 20 },
    { type: "LIGHT", device: "客厅顶灯", x: 485, y: 330 },
    { type: "LIGHT", device: "餐厅灯", x: 145, y: 250 },
    { type: "LIGHT", device: "走廊灯", x: 30, y: 630 },
    { type: "LIGHT", device: "厨房灯", x: 900, y: 620 },
    { type: "CURTAIN", device: "客厅窗帘", x: 430, y: 670 },
    { type: "CURTAIN", device: "阳台窗帘", x: 830, y: 20 },
    { type: "SENSOR", device: "客厅温湿度传感器", x: 960, y: 290 },
  ],
};

const perimeter = (w, h) => [
  { id: "p0", x1: 0, y1: 0, x2: w, y2: 0, thickness: 12 },
  { id: "p1", x1: w, y1: 0, x2: w, y2: h, thickness: 12 },
  { id: "p2", x1: w, y1: h, x2: 0, y2: h, thickness: 12 },
  { id: "p3", x1: 0, y1: h, x2: 0, y2: 0, thickness: 12 },
];

const rooms = await api.get("/rooms");
const devices = await api.get("/devices");
const types = new Map((await api.get("/furniture-types")).map((t) => [t.code, t]));
let created = 0;

for (const [roomName, def] of Object.entries(ROOMS)) {
  const room = rooms.find((r) => r.name === roomName);
  if (!room) {
    console.error(`找不到房间「${roomName}」，跳过（后端种子数据是否已初始化？）`);
    continue;
  }
  const old = await api.get(`/rooms/${room.id}/layout`);
  const version = (old?.layoutVersion ?? 0) + 1;
  await api.put(`/rooms/${room.id}/layout`, {
    schema: "ehc-room-layout/1",
    roomId: room.id,
    unit: "cm",
    canvas: { width: room.width, height: room.height },
    origin: def.origin,
    layoutVersion: version,
    savedAt: new Date().toISOString(),
    walls: perimeter(room.width, room.height),
    doors: [],
    windows: [],
  });
  for (const f of await api.get(`/rooms/${room.id}/furniture`)) await api.del(`/furniture/${f.id}`);
  for (const item of ITEMS[roomName]) {
    const t = types.get(item.type);
    const body = { roomId: room.id, type: item.type, name: item.name ?? item.device ?? t?.name, x: item.x, y: item.y, width: item.width ?? t?.defaultWidth, height: item.height ?? t?.defaultHeight, rotation: 0 };
    if (item.device) {
      const d = devices.find((x) => x.name === item.device && x.roomId === room.id);
      if (!d) {
        console.error(`  找不到设备「${item.device}」，只布放图元不关联`);
      } else body.deviceId = d.id;
    }
    await api.post("/furniture", body);
    created++;
  }
  console.log(`「${roomName}」已写入：布局版本 ${version}，${ITEMS[roomName].length} 件物品`);
}
console.log(`完成，共 ${created} 件物品。浏览器里点“刷新”即可看到。`);
