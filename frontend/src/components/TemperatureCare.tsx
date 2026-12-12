import type { Device, Room, RoomSample } from "../types";

interface Props {
  rooms: Room[];
  devices: Device[];
  samples: RoomSample[];
  lastRefresh: string | null;
  error: string | null;
}

const MODE: Record<string, string> = { COOL: "制冷", HEAT: "制热", AUTO: "自动" };

/** 老人侧“温度关怀”：主卧 / 客厅分开显示，读数只取本房间传感器，不混用 */
export default function TemperatureCare(p: Props) {
  const sensorRooms = p.rooms.filter((r) => p.devices.some((d) => d.typeId === "SENSOR" && d.roomId === r.id));
  return (
    <div className="panel-body">
      {p.error && <div className="error-box">{p.error}</div>}
      {sensorRooms.length === 0 && <div className="empty">还没有温湿度传感器</div>}
      {sensorRooms.map((room) => {
        const s = p.samples.find((x) => x.roomId === room.id);
        const sensor = p.devices.find((d) => d.typeId === "SENSOR" && d.roomId === room.id);
        const ac = p.devices.find((d) => d.typeId === "AC" && d.roomId === room.id);
        const stale = s?.sampledAt ? Date.now() - Date.parse(s.sampledAt) > 5 * 60_000 : false;
        return (
          <div key={room.id} className="care-card">
            <div className="care-title">
              <b>{room.name}</b>
              {sensor && !sensor.online && <span className="badge dirty">传感器离线</span>}
              {stale && <span className="badge dirty">读数超过 5 分钟未更新</span>}
            </div>
            {s?.temperature !== undefined ? (
              <div className="care-reading">
                <span className="big">{s.temperature.toFixed(1)}</span>
                <span>℃</span>
                <span className="hum">湿度 {Math.round(s.humidity ?? 0)}%</span>
              </div>
            ) : (
              <div className="empty">暂无采样（请启动设备模拟器）</div>
            )}
            <div className="kv">
              <span>采样时间</span>
              <b>{s?.sampledAt ? new Date(s.sampledAt).toLocaleTimeString("zh-CN", { hour12: false }) : "—"}</b>
            </div>
            <div className="kv">
              <span>空调实际状态</span>
              <b>
                {ac
                  ? ac.online
                    ? `${ac.state.power ? "开" : "关"} · ${MODE[String(ac.state.mode)] ?? String(ac.state.mode ?? "—")}`
                    : "离线"
                  : "本房间无空调"}
              </b>
            </div>
            <div className="kv">
              <span>手动设定温度</span>
              <b>{ac?.state.targetTemperature !== undefined ? `${String(ac.state.targetTemperature)} ℃` : "—"}</b>
            </div>
          </div>
        );
      })}
      <p className="hint">
        数据来自设备模拟器（无真实硬件）。自动温控尚未启用（第 14 周），目前空调只按手动设定运行。
        {p.lastRefresh && <> 最近刷新 {new Date(p.lastRefresh).toLocaleTimeString("zh-CN", { hour12: false })}。</>}
      </p>
    </div>
  );
}
