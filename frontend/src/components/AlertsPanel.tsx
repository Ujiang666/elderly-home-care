// E1 关怀提醒：久无活动、燃气报警、设备离线、夜间照明。
// 可见范围由后端按角色过滤（老人：燃气 / 夜间照明 / 久无活动；管理员：燃气 / 久无活动 / 设备离线，
// 夜间起身等生活明细默认不对子女显示），页面只展示后端给的列表。持续异常只合并计数，不重复提醒。
import { useState } from "react";
import { api } from "../api/client";
import { notify, useHouseStore } from "../bridge/useHouseStore";
import type { CareAlert } from "../types";
import { ALERT_TEXT, LEVEL_TEXT, clock } from "./careText";

const ICON: Record<CareAlert["type"], string> = { GAS: "🔥", INACTIVITY: "🕒", DEVICE_OFFLINE: "📡", NIGHT_LIGHT: "🌙" };

export function GasBanner() {
  const alerts = useHouseStore((s) => s.alerts);
  const set = useHouseStore((s) => s.set);
  const gas = alerts.find((a) => a.type === "GAS" && a.status !== "RESOLVED");
  if (!gas) return null;
  return (
    <div className="ehc gas-banner" role="alert">
      <b>🔥 燃气报警</b>
      <span>
        {gas.roomName ?? ""}
        {gas.deviceName ? ` · ${gas.deviceName}` : ""} · 自 {clock(gas.firstAt)} 起。请确认燃气灶已关闭并开窗通风。
      </span>
      <button onClick={() => set({ rightTab: "alerts" })}>查看</button>
    </div>
  );
}

export default function AlertsPanel() {
  const session = useHouseStore((s) => s.session);
  const alerts = useHouseStore((s) => s.alerts);
  const missing = useHouseStore((s) => s.missing.alerts);
  const set = useHouseStore((s) => s.set);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const admin = session?.role === "child";
  const list = filter === "open" ? alerts.filter((a) => a.status === "OPEN") : alerts;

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
      <p className="hint">
        {admin
          ? "管理员可见：燃气报警、白天久无活动、设备离线。夜间起身等生活明细默认不对家人显示。久无活动提醒仅在系统内，不发短信或电话。"
          : "这里显示燃气报警、夜间照明和长时间没有活动的提醒。"}
      </p>
      <div className="seg">
        <button className={filter === "open" ? "active" : ""} onClick={() => setFilter("open")}>
          未读（{alerts.filter((a) => a.status === "OPEN").length}）
        </button>
        <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>
          全部（{alerts.length}）
        </button>
      </div>
      {list.length === 0 && !missing && <div className="empty">{filter === "open" ? "没有未读提醒" : "还没有提醒"}</div>}
      {list.map((a) => (
        <div key={a.id} className={`alert-card lv-${a.level.toLowerCase()} st-${a.status.toLowerCase()}`} data-testid={`alert-${a.type}`}>
          <div className="alert-head">
            <span aria-hidden>{ICON[a.type]}</span>
            <b>{ALERT_TEXT[a.type] ?? a.type}</b>
            <span className={`badge lv-${a.level.toLowerCase()}`}>{LEVEL_TEXT[a.level]}</span>
            {a.status === "RESOLVED" && <span className="badge">已结束</span>}
            {a.status === "READ" && <span className="badge">已读</span>}
            <span style={{ flex: 1 }} />
            <small>{clock(a.lastAt, true)}</small>
          </div>
          <div className="alert-msg">{a.message}</div>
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
          {a.status === "OPEN" && (
            <div className="alert-actions">
              <button onClick={() => void read(a)}>{admin ? "已核实" : "我知道了"}</button>
              {admin && a.type === "INACTIVITY" && (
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
