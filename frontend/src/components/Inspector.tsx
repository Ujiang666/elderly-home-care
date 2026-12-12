import { useEffect, useState } from "react";
import type { CapabilitySpec, CommandStatus, Device, FurnitureItem, FurnitureType, Room } from "../types";

export interface CommandView {
  deviceId: string;
  capability: string;
  status: CommandStatus | "ERROR";
  message: string;
}

interface Props {
  item: FurnitureItem | null;
  type?: FurnitureType;
  device?: Device;
  rooms: Room[];
  readOnly: boolean;
  command: CommandView | null;
  onChange: (patch: Partial<FurnitureItem>) => void;
  onDelete: () => void;
  onRotate: (step: number) => void;
  onCommand: (deviceId: string, capability: string, value: string | number | boolean) => void;
}

export function fmtValue(v: unknown, cap?: CapabilitySpec): string {
  if (v === undefined || v === null || v === "") return "—";
  if (typeof v === "boolean") return v ? "开" : "关";
  if (cap?.optionLabels && typeof v === "string") return cap.optionLabels[v] ?? v;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(1);
  return String(v);
}

const STATUS_TEXT: Record<CommandView["status"], string> = {
  PENDING: "发送中…等待模拟器领取",
  DISPATCHED: "设备执行中…",
  SUCCESS: "执行成功",
  FAILED: "执行失败",
  TIMEOUT: "执行超时",
  ERROR: "未能下发",
};

/** 滑块：拖动时只改本地值，松手才下发；设备实际值变化后同步回来 */
function CapSlider(p: { cap: CapabilitySpec; value: number; disabled: boolean; onCommit: (v: number) => void }) {
  const [local, setLocal] = useState(p.value);
  useEffect(() => setLocal(p.value), [p.value]);
  const commit = () => {
    if (local !== p.value) p.onCommit(local);
  };
  return (
    <>
      <input
        type="range"
        min={p.cap.min ?? 0}
        max={p.cap.max ?? 100}
        step={1}
        value={local}
        disabled={p.disabled}
        onChange={(e) => setLocal(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
      />
      <span className="val">
        {local}
        {p.cap.unit ?? ""}
      </span>
    </>
  );
}

export default function Inspector(p: Props) {
  if (!p.item) {
    return (
      <div className="panel-body">
        <p className="hint">
          还没有选中图元。
          <br />
          在平面图上点一下家具或设备，这里会显示它的坐标、尺寸和可编辑属性；点墙体可选中并删除。
          <br />
          <br />
          快捷键：<b>Delete</b> 删除，<b>R</b> 旋转 15°，<b>Shift+R</b> 旋转 90°，拖动时按住 <b>Alt</b> 用 10 cm 细网格。
        </p>
      </div>
    );
  }

  const item = p.item;
  const caps = p.type?.capabilities ?? [];
  const writable = caps.filter((c) => c.writable);
  const readonlyCaps = caps.filter((c) => !c.writable);
  const room = p.rooms.find((r) => r.id === item.roomId);
  const cmd = p.command && p.command.deviceId === item.deviceId ? p.command : null;
  const busy = !!cmd && (cmd.status === "PENDING" || cmd.status === "DISPATCHED");
  const canControl = !!p.device && p.device.online && !busy;
  const send = (key: string, v: string | number | boolean) => item.deviceId && p.onCommand(item.deviceId, key, v);

  return (
    <div className="panel-body">
      <div className="section">基本信息</div>
      <div className="field">
        <label>名称</label>
        <input value={item.name ?? p.type?.name ?? ""} disabled={p.readOnly} maxLength={100} onChange={(e) => p.onChange({ name: e.target.value })} />
      </div>
      <div className="kv">
        <span>类型</span>
        <b>
          {p.type?.name ?? item.typeId}（{item.typeId}）
        </b>
      </div>
      <div className="kv">
        <span>所属房间</span>
        <b>{room?.name ?? item.roomId}</b>
      </div>

      {!p.readOnly && (
        <>
          <div className="row2">
            <div className="field">
              <label>中心 X（cm）</label>
              <input type="number" value={Math.round(item.x)} step={10} onChange={(e) => p.onChange({ x: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label>中心 Y（cm）</label>
              <input type="number" value={Math.round(item.y)} step={10} onChange={(e) => p.onChange({ y: Number(e.target.value) })} />
            </div>
          </div>
          <div className="row2">
            <div className="field">
              <label>宽（cm）</label>
              <input type="number" value={item.w} min={5} step={5} onChange={(e) => p.onChange({ w: Math.max(5, Math.round(Number(e.target.value))) })} />
            </div>
            <div className="field">
              <label>深（cm）</label>
              <input type="number" value={item.h} min={5} step={5} onChange={(e) => p.onChange({ h: Math.max(5, Math.round(Number(e.target.value))) })} />
            </div>
          </div>
          <div className="field">
            <label>旋转角（步长 15°）</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="number"
                value={item.rotation}
                step={15}
                onChange={(e) => {
                  const v = Math.round(Number(e.target.value) / 15) * 15;
                  p.onChange({ rotation: ((v % 360) + 360) % 360 });
                }}
              />
              <button onClick={() => p.onRotate(-15)}>-15°</button>
              <button onClick={() => p.onRotate(15)}>+15°</button>
              <button onClick={() => p.onRotate(90)}>+90°</button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
            <button className="danger" onClick={p.onDelete}>
              删除图元
            </button>
          </div>
        </>
      )}

      <div className="section">设备{p.readOnly ? "控制" : "能力"}</div>
      {!item.deviceId ? (
        <div className="readonly">
          {p.type?.deviceType
            ? "这是设备类图元，但还没有关联设备实例（新设备需先在后端 POST /api/devices 注册）。"
            : "纯家具图元，没有关联设备，只参与平面图与物品清单。"}
        </div>
      ) : (
        <>
          <div className="kv">
            <span>设备</span>
            <b>
              {p.device?.name ?? "未注册"}（ID {item.deviceId}）
            </b>
          </div>
          <div className="kv">
            <span>在线状态</span>
            <b style={{ color: p.device?.online ? "#15803d" : "#b91c1c" }}>{p.device ? (p.device.online ? "在线" : "离线（禁止下发）") : "未注册"}</b>
          </div>
          <div className="kv">
            <span>状态更新时间</span>
            <b>{p.device?.updatedAt ? new Date(p.device.updatedAt).toLocaleString() : "—"}</b>
          </div>

          {cmd && (
            <div className={`cmd-status s-${cmd.status.toLowerCase()}`}>
              <b>{STATUS_TEXT[cmd.status]}</b>
              {cmd.message && <span>{cmd.message}</span>}
            </div>
          )}

          {writable.map((c) => {
            const cur = p.device?.state[c.key];
            let control;
            if (c.dataType === "bool") {
              control = (
                <button className={cur ? "active" : ""} disabled={!canControl} onClick={() => send(c.key, !cur)}>
                  {cur ? "开（点击关闭）" : "关（点击打开）"}
                </button>
              );
            } else if (c.dataType === "enum" && c.options) {
              control = (
                <select value={String(cur ?? "")} disabled={!canControl} onChange={(e) => send(c.key, e.target.value)}>
                  {cur === undefined && <option value="">—</option>}
                  {c.options.map((o) => (
                    <option key={o} value={o}>
                      {c.optionLabels?.[o] ?? o}
                    </option>
                  ))}
                </select>
              );
            } else {
              control = (
                <>
                  <CapSlider cap={c} value={Number(cur ?? c.min ?? 0)} disabled={!canControl} onCommit={(v) => send(c.key, v)} />
                  <span className="badge">
                    {c.min}～{c.max}
                  </span>
                </>
              );
            }
            return (
              <div className="cap-row" key={c.key}>
                <span>{c.label}</span>
                {control}
              </div>
            );
          })}

          {readonlyCaps.length > 0 && <div className="readonly">该设备只上报读数，不提供写入按钮；读数见“温度关怀”。</div>}
          {readonlyCaps.map((c) => (
            <div className="cap-row" key={c.key}>
              <span>{c.label}</span>
              <span className="val">
                {fmtValue(p.device?.state[c.key], c)}
                {p.device?.state[c.key] !== undefined ? c.unit ?? "" : ""}
              </span>
              <span className="badge">只读</span>
            </div>
          ))}
          <p className="hint">界面显示的是模拟器回报的实际状态；命令未成功时不会改变显示值。</p>
        </>
      )}
    </div>
  );
}
