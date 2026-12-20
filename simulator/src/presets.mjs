// 可重复触发的演示预设（第 14 周）：每个预设先撤销自己上一次留下的状态再施加，连按两次结果相同。
// 预设只改“环境”（室温、湿度、光照、人体活动、燃气、设备在线），不直接改设备状态；
// 空调、灯的变化必须由后端策略下发命令、模拟器执行后回报，网页再读取。

/** 找房间：按用途（bedroom/living），找不到时退回第一个/第二个有温湿度模型的房间 */
function pickRoom(sim, kind) {
  const rooms = [...sim.rooms.values()];
  const byKind = rooms.find((r) => sim.activity.rooms.get(r.roomId)?.kind === kind);
  return byKind ?? (kind === "bedroom" ? rooms[0] : rooms[1] ?? rooms[0]);
}

function findDevice(sim, type, roomId) {
  return [...sim.devices.values()].find((d) => d.type === type && (roomId == null || d.roomId === roomId));
}

export const PRESETS = [
  {
    id: "cold-bedroom",
    label: "主卧低温",
    description: "冬季；主卧室温降到 15.5℃ 并保持（平衡点 15℃），客厅不变。后端应计算目标温度并给主卧空调下发制热，模拟器执行后主卧逐步回升。",
    async apply(sim) {
      const bedroom = pickRoom(sim, "bedroom");
      if (!bedroom) throw new Error("没有可用的房间温湿度模型");
      sim.env.setSeason("WINTER");
      bedroom.set({ temperature: 15.5, humidity: 45 });
      bedroom.equilibriumOverride = 15;
      bedroom.humidityOffset = 0;
      return `${bedroom.name} 15.5℃ / 45%，季节 WINTER`;
    },
  },
  {
    id: "humid-living",
    label: "客厅高湿",
    description: "客厅湿度升到 82% 并保持（湿度平衡点 +25%），室温在舒适区间内。后端应判断高湿，给客厅空调下发除湿 DRY（或按优先级制冷）。",
    async apply(sim) {
      const living = pickRoom(sim, "living");
      if (!living) throw new Error("没有可用的房间温湿度模型");
      living.humidityOffset = 25;
      living.set({ temperature: 24, humidity: 82 });
      living.equilibriumOverride = 24;
      return `${living.name} 24℃ / 82%`;
    },
  },
  {
    id: "night-wake",
    label: "夜间起身",
    description: "模拟时钟跳到下一个 02:00（光照 0）；主卧起身走动 2 分钟，随后经走廊到客厅走动 6 分钟，再回主卧躺下。后端应开启走廊小夜灯（低亮度），客厅连续 2 分钟无活动后关闭。",
    async apply(sim) {
      const bedroom = pickRoom(sim, "bedroom");
      const living = pickRoom(sim, "living");
      sim.activity.clearOverrides();
      sim.env.manualLight = null;
      await sim.jumpTo("02:00");
      if (bedroom) sim.activity.setOverride(bedroom.roomId, { presence: true, activityLevel: 2, minutes: 2, label: "预设：夜间起身" });
      if (living && living !== bedroom) {
        sim.activity.setOverride(living.roomId, { presence: true, activityLevel: 2, startInMinutes: 1, minutes: 6, label: "预设：夜间经走廊去客厅" });
        if (bedroom) sim.activity.setOverride(bedroom.roomId, { presence: false, activityLevel: 0, startInMinutes: 2, minutes: 5, label: "预设：离开主卧" });
      }
      await sim.reportActivity();
      return `模拟时间 ${sim.clockText()}，光照 ${sim.env.lightLevel()}`;
    },
  },
  {
    id: "daytime-inactive",
    label: "白天久无活动",
    description: "模拟时钟跳到下一个 09:00；客厅有人但持续静止（0 级）6 小时，主卧无人。再点“推进 3 小时”（默认阈值）即可触发关怀提醒；同一事件持续期间不应重复提醒。",
    async apply(sim) {
      const bedroom = pickRoom(sim, "bedroom");
      const living = pickRoom(sim, "living");
      sim.activity.clearOverrides();
      await sim.jumpTo("09:00");
      if (living) sim.activity.setOverride(living.roomId, { presence: true, activityLevel: 0, minutes: 360, label: "预设：白天久无活动" });
      if (bedroom && bedroom !== living) sim.activity.setOverride(bedroom.roomId, { presence: false, activityLevel: 0, minutes: 360, label: "预设：白天久无活动" });
      await sim.reportActivity();
      return `模拟时间 ${sim.clockText()}，${living?.name ?? "客厅"} 静止 6 小时（点“推进 3 小时”触发提醒）`;
    },
  },
  {
    id: "gas-alarm",
    label: "燃气报警",
    description: "燃气报警器上报 alarm=true，并持续上报直到点“恢复正常”。后端应生成燃气提醒（持续期间不重复），老人和管理员都能看到。不控制燃气阀。",
    async apply(sim) {
      sim.gas.set(true, sim.env.now().toISOString());
      await sim.reportGas();
      const d = findDevice(sim, "GAS_ALARM");
      return `${d?.name ?? "燃气报警器"} 报警`;
    },
  },
  {
    id: "device-offline",
    label: "设备离线",
    description: "客厅空调离线（PUT /devices/{id}/online false）。此时执行“回家”场景，网页应显示客厅灯成功、客厅空调失败（离线）；后端应生成设备离线提醒。",
    async apply(sim) {
      const living = pickRoom(sim, "living");
      const ac = findDevice(sim, "AC", living?.roomId) ?? findDevice(sim, "AC");
      if (!ac) throw new Error("没有找到空调");
      await sim.setFault(ac.id, "offline", null);
      return `${ac.name}(#${ac.id}) 离线`;
    },
  },
  {
    id: "normal",
    label: "恢复正常",
    description: "清除以上全部预设：人体活动回到日常作息、燃气解除、湿度/室温平衡点恢复、手动光照取消、全部设备上线。不改模拟时钟和季节。",
    async apply(sim) {
      sim.activity.clearOverrides();
      sim.gas.set(false);
      sim.env.manualLight = null;
      for (const r of sim.rooms.values()) {
        r.humidityOffset = 0;
        r.equilibriumOverride = null;
      }
      for (const d of sim.devices.values()) {
        if (d.fault.mode !== "none") await sim.setFault(d.id, "none", null).catch(() => {});
        if (!d.online) await sim.setOnline(d.id, true).catch(() => {});
      }
      await sim.reportGas();
      await sim.reportActivity();
      return "已恢复";
    },
  },
];

export function findPreset(id) {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`未知预设 ${id}，可选：${PRESETS.map((x) => x.id).join(" / ")}`);
  return p;
}
