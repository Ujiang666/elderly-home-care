import { setTakeover } from "../bridge/persistence";
import DeviceHistory from "./DeviceHistory";
import { useHouseStore } from "../bridge/useHouseStore";
// 设备控制区：按后端能力定义（capabilities_json）自动生成控件。
// 路线 B 后嵌在 Home3D 的属性面板里（2D 或 3D 中点选设备都会显示）；原 Inspector 的控制部分搬到这里。
import { useEffect, useState } from "react";
import type { CommandView } from "../bridge/useHouseStore";
import type { CapabilitySpec, Device, FurnitureType } from "../types";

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

interface Props {
  hideHistory?: boolean;
  deviceId?: string | null;
  type?: FurnitureType;
  device?: Device;
  command: CommandView | null;
  onCommand: (deviceId: string, capability: string, value: string | number | boolean) => void;
}

export default function DeviceControls(p: Props) {
  const room = p.device?.typeId === "AC" ? p.device.roomId : undefined;
  const climate = useHouseStore(s => room ? s.climate[room] : undefined);
  const [resuming,setResuming] = useState(false);
  const left = climate?.manualOverrideUntil
    ? Math.max(1,Math.ceil((Date.parse(climate.manualOverrideUntil)-Date.parse(climate.evaluatedAt))/60000))
    : null;
  const sample = useHouseStore(s => s.samples.find(row => row.roomId === p.device?.roomId && (!row.sensorId || row.sensorId===p.deviceId)));
  const reading = (key: string) => {
    if (p.device?.typeId === "SENSOR" && (key === "temperature" || key === "humidity")) return sample?.[key] ?? p.device.state[key];
    return p.device?.state[key];
  };
  const caps = p.type?.capabilities ?? [];
  const writable = caps.filter((c) => c.writable);
  const readonlyCaps = caps.filter((c) => !c.writable);
  const cmd = p.command && p.command.deviceId === p.deviceId ? p.command : null;
  const busy = !!cmd && (cmd.status === "PENDING" || cmd.status === "DISPATCHED");
  const canControl = !!p.device && p.device.online && !busy && !resuming;
  const send = (key: string, v: string | number | boolean) => p.deviceId && p.onCommand(p.deviceId, key, v);

  if (!p.deviceId) {
    return <div className="readonly">还没有关联设备实例，暂不能控制。{p.type?.deviceType ? "子女账号可在上方“关联设备”里选择本房间的同类设备。" : ""}</div>;
  }

  return (
    <div className="device-controls">
      <div className="kv">
        <span>设备</span>
        <b>
          {p.device?.name ?? "未注册"}（ID {p.deviceId}）
        </b>
      </div>
      <div className="kv">
        <span>在线状态</span>
        <b style={{ color: p.device?.online ? "#4ade80" : "#f87171" }}>{p.device ? (p.device.online ? "在线" : "离线（禁止下发）") : "未注册"}</b>
      </div>
      <div className="kv">
        <span>状态更新时间</span>
        <b>{p.device?.updatedAt ? new Date(p.device.updatedAt).toLocaleTimeString("zh-CN", { hour12: false }) : "—"}</b>
      </div>

      {room && climate?.manualOverride && (
        <div className="takeover">
          <span className="manual">手动控制{left ? " · 剩余约 "+left+" 分钟" : ""}</span>
          <button type="button" className="primary" disabled={busy || resuming}
            data-testid={"ac-resume-"+room}
            onClick={async()=>{
              setResuming(true);
              try { await setTakeover(room,false); }
              finally { setResuming(false); }
            }}>{resuming ? "恢复中…" : "恢复自动控制"}</button>
        </div>
      )}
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
              {cur ? "开" : "关"}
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
          control = <CapSlider cap={c} value={Number(cur ?? c.min ?? 0)} disabled={!canControl} onCommit={(v) => send(c.key, v)} />;
        }
        return (
          <div className="cap-row" key={c.key}>
            <span>{c.label}</span>
            {control}
          </div>
        );
      })}

      {readonlyCaps.map((c) => (
        <div className="cap-row" key={c.key}>
          <span>{c.label}</span>
          <span className="val">
            {fmtValue(reading(c.key), c)}
            {reading(c.key) !== undefined ? c.unit ?? "" : ""}
          </span>
        </div>
      ))}
      {!p.hideHistory && p.device && caps.length > 0 && <DeviceHistory key={p.device.deviceId} device={p.device} caps={caps} />}
    </div>
  );
}
