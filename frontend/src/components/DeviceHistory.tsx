import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { CapabilitySpec, Device } from "../types";

type RecordPoint = {time: number; state: Record<string, unknown>};
const clock = (t: number) => new Date(t).toLocaleTimeString("zh-CN", {hour12: false});

function valueOf(raw: unknown, cap: CapabilitySpec) {
  if (cap.dataType === "bool") return typeof raw === "boolean" ? Number(raw) : NaN;
  if (cap.dataType === "enum") {
    const index = cap.options?.indexOf(String(raw)) ?? -1;
    return index >= 0 ? index : NaN;
  }
  return raw == null || raw === "" ? NaN : Number(raw);
}

export function HistoryPlot({rows, cap, sensor}: {rows: RecordPoint[]; cap: CapabilitySpec; sensor: boolean}) {
  const points = rows.map(r => ({t: r.time, v: valueOf(r.state[cap.key], cap)}))
    .filter(p => Number.isFinite(p.t) && Number.isFinite(p.v)).sort((a,b) => a.t-b.t);
  if (!points.length) return <p className="hint">{sensor ? "等待这台传感器上报采样" : "暂无记录，设备成功执行指令后会在这里显示"}</p>;
  const first = points[0], last = points[points.length-1];
  const values = points.map(p => p.v);
  const low = cap.min ?? Math.min(...values);
  const high = cap.max ?? Math.max(...values);
  const x = (t: number) => first.t === last.t ? 165 : 52 + 250 * (t-first.t)/(last.t-first.t);
  const y = (v: number) => high === low ? 55 : 90 - 70 * (v-low)/(high-low);
  const format = (v: number) => {
    if (cap.key === "presence") return v ? "有人" : "无人";
    if (cap.key === "alarm") return v ? "报警" : "正常";
    if (cap.dataType === "bool") return v ? "开" : "关";
    if (cap.dataType === "enum") {
      const option = cap.options?.[v] ?? "";
      return cap.optionLabels?.[option] ?? option;
    }
    return String(Number(v.toFixed(2))) + (cap.unit ?? "");
  };
  const path = points.map((p,i) => i === 0 ? `M${x(p.t)},${y(p.v)}` : sensor ? `L${x(p.t)},${y(p.v)}` : `H${x(p.t)}V${y(p.v)}`).join(" ");
  return <>
    <svg viewBox="0 0 315 118" style={{width:"100%", display:"block"}} role="img" aria-label={`${cap.label}历史，最近${points.length}条，最新${format(last.v)}`}>
      {(high === low ? [low] : [high,low]).map(v => <g key={v}>
        <path d={`M52,${y(v)}H302`} stroke="#39465c" />
        <text x="47" y={y(v)+4} textAnchor="end" fill="#acbad0" fontSize="10">{format(v)}</text>
      </g>)}
      <path d={path} stroke="#a78bfa" strokeWidth="2" fill="none"/>
      {points.map((p,i) => <circle key={i} cx={x(p.t)} cy={y(p.v)} r="2.5" fill="#c4b5fd"><title>{[new Date(p.t).toLocaleString("zh-CN"), format(p.v)].join(" · ")}</title></circle>)}
      <text x={x(first.t)} y="112" textAnchor={first.t === last.t ? "middle" : "start"} fill="#acbad0" fontSize="10">{clock(first.t)}</text>
      {last.t !== first.t && <text x="302" y="112" textAnchor="end" fill="#acbad0" fontSize="10">{clock(last.t)}</text>}
    </svg>

  </>;
}

export default function DeviceHistory({device, caps}: {device: Device; caps: CapabilitySpec[]}) {
  const sensor = device.typeId === "SENSOR";
  const {deviceId, roomId} = device;
  const [key,setKey] = useState(caps.find(c => c.dataType === "number")?.key ?? caps[0].key);
  const [rows,setRows] = useState<RecordPoint[] | null>(null);
  const [error,setError] = useState("");
  const cap = caps.find(c => c.key === key) ?? caps[0];
  useEffect(() => {
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const data = await api.deviceHistory(deviceId,roomId,sensor);
        if (active) { setRows(data); setError(""); }
      } catch {
        if (active) setError("历史记录读取失败，正在重试");
      } finally {
        if (active) timer = window.setTimeout(refresh,3000);
      }
    }
    void refresh();
    return () => { active=false; window.clearTimeout(timer); };
  },[deviceId,roomId,sensor]);
  return <section style={{marginTop:18, borderTop:"1px solid var(--border-color)", paddingTop:12}}>
    <div className="history-heading"><b>历史曲线</b><select aria-label="历史曲线指标" value={cap.key} onChange={e=>setKey(e.target.value)}>
      {caps.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}
    </select></div>
    {error && <p className="hint">{error}</p>}
    {rows ? <HistoryPlot rows={rows} cap={cap} sensor={sensor}/> : !error && <p className="hint">正在读取记录…</p>}
  </section>;
}
