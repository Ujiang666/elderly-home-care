// E1 关怀提醒：久无活动、燃气报警、设备离线、夜间照明。
// 可见范围由后端按角色过滤（老人：燃气 / 夜间照明 / 久无活动；管理员：燃气 / 久无活动 / 设备离线，
// 夜间起身等生活明细默认不对子女显示），页面只展示后端给的列表。持续异常只合并计数，不重复提醒。
import { Bell, BellOff, Settings2, Flame, Clock3, WifiOff, Moon } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { notify, useHouseStore } from "../bridge/useHouseStore";
import type { CareAlert } from "../types";
import { ALERT_TEXT, LEVEL_TEXT, clock } from "./careText";

import { ThermometerSnowflake, ThermometerSun, Droplets, Wind } from "lucide-react";
const adjustable = (type: string) => ["AC_FAILED","TEMP_EXTREME","INACTIVITY","TEMP_LOW","TEMP_HIGH","HUMID_HIGH","AC_WEAK","CLIMATE_PAUSED"].includes(type);
const ICON = { AC_FAILED: Wind, TEMP_EXTREME: ThermometerSun, TEMP_LOW: ThermometerSnowflake, TEMP_HIGH: ThermometerSun, HUMID_HIGH: Droplets, AC_WEAK: Wind, CLIMATE_PAUSED: WifiOff, GAS: Flame, INACTIVITY: Clock3, DEVICE_OFFLINE: WifiOff, NIGHT_LIGHT: Moon };
function AlertIcon({type}:{type:CareAlert["type"]}) {
  const Icon = ICON[type] ?? Bell;
  return <Icon size={16} aria-hidden/>;
}

export function GasBanner() {
  const alerts = useHouseStore((s) => s.alerts);
  const set = useHouseStore((s) => s.set);
  const gas = alerts.find((a) => a.type === "GAS" && a.status !== "RESOLVED");
  if (!gas) return null;
  return (
    <div className="ehc gas-banner" role="alert">
      <b>燃气报警</b>
      <span>
        {gas.roomName ?? ""}
        {gas.deviceName ? ` · ${gas.deviceName}` : ""} · 自 {clock(gas.firstAt)} 起。请确认燃气灶已关闭并开窗通风。
      </span>
      <button onClick={() => set({ rightTab: "alerts" })}>查看</button>
    </div>
  );
}

import type { Habit } from "../api/client";
export default function AlertsPanel({habits,changed,unavailable}:{habits:Habit[];changed:(rows:Habit[])=>void;unavailable:boolean}) {
  const session = useHouseStore((s) => s.session);
  const alerts = useHouseStore((s) => s.alerts);
  const missing = useHouseStore((s) => s.missing.alerts);
  const set = useHouseStore((s) => s.set);
  const [filter, setFilter] = useState<"open" | "all" | "habit">("open");
  const admin = session?.role === "child";

  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [muted,setMuted] = useState<boolean | null>(null);
  useEffect(() => {
    if (admin || api.isMock()) return;
    let active=true;
    api.notifications().then(r=>{ if(active) setMuted(r.muted); })
      .catch(()=>{ if(active) setError("无法读取静音状态"); });
    return () => { active=false; };
  },[admin]);
  async function update(action:()=>Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      set({alerts:await api.alerts()});
    } catch (e) { setError(e instanceof Error ? e.message : "操作失败"); }
    finally { setBusy(false); }
  }
  const showHabits=!admin && !api.isMock();
  const pending=showHabits?habits.filter(h=>!h.accepted):[];
  const visible=showHabits?(filter==="open"?pending:habits):[];
  const list = filter==="habit"?[]:filter === "open" ? alerts.filter((a) => a.status === "OPEN") : alerts;

  const read = async (a: CareAlert) => {
    try {
      await api.readAlert(a.id);
      set({ alerts: useHouseStore.getState().alerts.map((x) => (x.id === a.id && x.status === "OPEN" ? { ...x, status: "READ" } : x)) });
    } catch (e) {
      notify(e instanceof Error ? e.message : "操作失败", "error");
    }
  };

  return (
    <div className="panel-body alerts-panel">
      {missing && <div className="notice">{missing}</div>}
      {error && <p role="alert">{error}</p>}
      <div className="alert-heading">
        <b>关怀提醒</b>
        {muted && <small>普通提醒已静音</small>}
      </div>
      <details className="alert-options">
        <summary><Settings2 size={15}/>提醒设置</summary>
        {!api.isMock() && !admin && <>
          <div className="alert-option">
            {muted ? <BellOff size={17}/> : <Bell size={17}/>}
            <b>普通提醒</b>
            <button type="button" aria-pressed={!!muted} disabled={busy || muted===null}
              onClick={()=>void update(async()=>{await api.mute(!muted);setMuted(!muted);})}>
              {muted===null?"读取中":muted?"恢复提醒":"开启静音"}
            </button>
          </div>
          <small>只影响本人，静音记录可在「全部」查看。</small>
        </>}
        <dl>
          <div><dt>普通提醒</dt><dd>每日最多 3 条</dd></div>
          <div><dt>同一事件</dt><dd>30 分钟内只提醒一次</dd></div>
          <div><dt>夜间静音</dt><dd>22:00 至次日 07:00</dd></div>
          <div><dt>燃气及极端温度</dt><dd>始终提醒</dd></div>
        </dl>
      </details>
      <div className="seg">
        <button className={filter === "open" ? "active" : ""} onClick={() => setFilter("open")}>
          未读（{alerts.filter((a) => a.status === "OPEN").length+pending.length}）
        </button>
        <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
          全部（{alerts.length+(showHabits?habits.length:0)}）
        </button>
        {showHabits && <button className={filter==="habit"?"active":""} onClick={()=>setFilter("habit")}>习惯建议</button>}
      </div>
      {showHabits && unavailable && <small>暂时无法读取习惯建议</small>}
      {visible.map(h=>{
        const unit=h.temperature?"℃":"%";
        return <article key={String(h.demo)+h.id} className="alert-card habit-card">
          <header><strong>{h.temperature?"睡眠温度":"睡前亮度"}</strong>
            {h.demo && <span className="badge">模拟数据</span>}
            {h.accepted && <span className="badge">已采纳</span>}
          </header>
          <div>{h.name} <b>{h.value}{unit}</b></div>
          {!h.accepted && <div>最近 7 天有 {h.evidence.length} 晚调到相近数值，设为睡眠偏好吗？</div>}
          {h.temperature && <small>实际温度设定受季节和舒适范围限制</small>}
          {!h.accepted && <details><summary>查看依据</summary>
            {h.evidence.map(r=><div key={r.time}><span>{r.time}</span><b>{r.value}{unit}</b></div>)}
          </details>}
          <footer>{(h.accepted?["revoke"]:["ignore","accept"]).map(action=>
            <button key={action} disabled={busy} className={action==="accept"?"btn primary":"link"}
              onClick={()=>update(async()=>{changed(await api.decideHabit(h,action));notify(action==="accept"?"已保存睡眠偏好":action==="ignore"?"7 天内不再建议":"已取消偏好，7 天内不再建议","info");})}>
              {action==="accept"?"采纳":action==="ignore"?"忽略":"取消偏好"}
            </button>)}</footer>
        </article>;
      })}
      {filter==="habit" && !visible.length && !unavailable && <div className="empty">暂无建议。最近 7 天有 3 晚在 20 点后手动调到相近的睡眠温度或灯光亮度时，这里会给出建议。</div>}
      {filter!=="habit" && !visible.length && list.length === 0 && !missing && <div className="empty">{filter === "open" ? "没有未读提醒" : "还没有提醒"}</div>}
      {list.map((a) => (
        <div key={a.id} className={`alert-card lv-${a.level.toLowerCase()} st-${a.status.toLowerCase()}`} data-testid={`alert-${a.type}`}>
          <div className="alert-head">
            <AlertIcon type={a.type}/>
            <b>{ALERT_TEXT[a.type] ?? a.type}</b>
            <span className={`badge lv-${a.level.toLowerCase()}`}>{LEVEL_TEXT[a.level]}</span>
            {a.status === "RESOLVED" && <span className="badge">已结束</span>}
            {a.status === "READ" && <span className="badge">已读</span>}
            <span style={{ flex: 1 }} />
            <small>{clock(a.lastAt, true)}</small>
          </div>
          <div className="alert-msg">{a.message}</div>
          <details className="alert-more">
          <summary>查看详情</summary>
          <div className="kv">
            <span>房间 / 设备</span>
            <b>{[a.roomName, a.deviceName].filter(Boolean).join(" · ") || "—"}</b>
          </div>
          <div className="kv">
            <span>时间</span>
            <b>
              {clock(a.firstAt, true)}
              {a.resolvedAt ? ` → ${clock(a.resolvedAt)} 结束` : a.count > 1 ? ` 起持续，已合并 ${a.count} 次上报` : ""}
            </b>
          </div>
          <p className="why">{a.reason}</p>
          </details>
          {a.silent && <span className="badge">静默记录</span>}
          {a.falsePositiveBy ? <>
            <span className="badge">已标记误报</span>
            {a.falsePositiveBy===session?.username && <button className="link" disabled={busy}
              onClick={()=>void update(()=>api.undoFalse(a.id))}>撤销误报</button>}
          </> : !api.isMock() && (a.type==="GAS" && a.status!=="RESOLVED"
            ? <small className="muted-s">报警解除后才可标记误报</small>
            : <button className="link" disabled={busy} onClick={()=>{
              if(confirm("确认将「"+ALERT_TEXT[a.type]+"」标记为误报？家人的未读列表也会移除这条提醒。可在「全部」中撤销。"))
                void update(()=>api.falsePositive(a.id));
            }}>标记误报</button>)}
          {admin && adjustable(a.type) && a.status!=="OPEN" && <button className="link" onClick={() => set({rightTab:"care"})}>调整阈值</button>}
          {a.status === "OPEN" && (
            <div className="alert-actions">
              <button onClick={() => void read(a)}>{admin ? "已核实" : "我知道了"}</button>
              {admin && adjustable(a.type) && (
                <button className="link" onClick={() => set({ rightTab: "care" })}>
                  调整阈值
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
