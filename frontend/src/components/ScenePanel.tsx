// F5 一键场景：右侧栏顶部的“回家 / 离家 / 睡眠”快捷入口、场景列表与逐台执行结果、管理员的场景编辑器。
// 场景执行由后端完成（检查权限、在线、参数 → 下发 → 汇总），页面只展示后端返回的逐条结果。
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api/client";
import { loadCareConfig, runScene } from "../bridge/persistence";
import { notify, useHouseStore } from "../bridge/useHouseStore";
import type { CapabilitySpec, Device, FurnitureType, Room, Scene, SceneAction, SceneExecution, SceneTrigger } from "../types";
import { RUN_TEXT, STEP_TEXT, STEP_TONE, capsOf, clock, triggerText, valueText } from "./careText";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const QUICK = [
  { code: "HOME", label: "回家", icon: "🏠" },
  { code: "AWAY", label: "离家", icon: "🚪" },
  { code: "SLEEP", label: "睡眠", icon: "🌙" },
];

/** 右侧栏顶部常驻的三个一键入口：老人和管理员都可以点 */
export function SceneQuickBar() {
  const scenes = useHouseStore((s) => s.scenes);
  const busy = useHouseStore((s) => s.sceneBusy);
  const missing = useHouseStore((s) => s.missing.scenes);
  return (
    <div className="scene-quick" role="group" aria-label="一键场景">
      {QUICK.map((q) => {
        const scene = scenes.find((s) => s.code === q.code);
        const running = !!scene && busy === scene.id;
        const title = missing ? missing : !scene ? `没有找到「${q.label}」场景` : !scene.enabled ? `「${scene.name}」已停用` : `一键执行「${scene.name}」`;
        return (
          <button
            key={q.code}
            className={running ? "running" : ""}
            disabled={!scene || !scene.enabled || !!busy}
            title={title}
            data-testid={`quick-${q.code}`}
            onClick={() => scene && void runScene(scene.id)}
          >
            <span aria-hidden>{q.icon}</span> {running ? "执行中…" : q.label}
          </button>
        );
      })}
    </div>
  );
}

/** 逐台设备的执行结果 */
export function ExecutionResult({ exe, types, devices }: { exe: SceneExecution; types: FurnitureType[]; devices: Device[] }) {
  const done = exe.steps.filter((s) => STEP_TONE[s.status] !== "wait").length;
  const ok = exe.steps.filter((s) => s.status === "SUCCESS").length;
  return (
    <div className={`scene-run run-${exe.status.toLowerCase()}`} data-testid="scene-run">
      <div className="scene-run-head">
        <b>「{exe.sceneName}」{RUN_TEXT[exe.status]}</b>
        <span className="badge">{exe.trigger === "MANUAL" ? "手动" : exe.trigger === "SCHEDULE" ? "定时" : "传感器"}触发</span>
        <span className="muted-s">
          {clock(exe.startedAt)} · {done}/{exe.steps.length} 已结束 · 成功 {ok}
        </span>
      </div>
      <div className="progress">
        <i style={{ width: `${exe.steps.length ? (done / exe.steps.length) * 100 : 100}%` }} />
      </div>
      <ul className="steps">
        {exe.steps.map((s) => {
          const dev = devices.find((d) => d.deviceId === s.deviceId);
          const cap = capsOf(dev, types).find((c) => c.key === s.capability);
          return (
            <li key={s.index} className={`tone-${STEP_TONE[s.status]}`}>
              <span className="dot" aria-hidden />
              <span className="who">
                {s.deviceName}
                {s.roomName && <small> · {s.roomName}</small>}
              </span>
              <span className="what">
                {cap?.label ?? s.capability} → {valueText(s.status === "SUCCESS" && s.actualValue != null ? s.actualValue : s.value, cap)}
              </span>
              <span className="st">{STEP_TEXT[s.status]}</span>
              {s.reason && <span className="why">{s.reason}</span>}
            </li>
          );
        })}
      </ul>
      {exe.summary && <p className="hint">{exe.summary}</p>}
    </div>
  );
}

export default function ScenePanel({ rooms }: { rooms: Room[] }) {
  const session = useHouseStore((s) => s.session);
  const scenes = useHouseStore((s) => s.scenes);
  const run = useHouseStore((s) => s.sceneRun);
  const busy = useHouseStore((s) => s.sceneBusy);
  const devices = useHouseStore((s) => s.devices);
  const types = useHouseStore((s) => s.types);
  const missing = useHouseStore((s) => s.missing.scenes);
  const set = useHouseStore((s) => s.set);
  const admin = session?.role === "child";
  const [editing, setEditing] = useState<Scene | "new" | null>(null);
  const [history, setHistory] = useState<{ sceneId: string; rows: SceneExecution[] } | null>(null);
  const roomName = (id?: string) => rooms.find((r) => r.id === id)?.name ?? (id ? `房间 ${id}` : "—");

  const toggle = async (s: Scene) => {
    try {
      await api.setSceneEnabled(s.id, !s.enabled);
      await loadCareConfig();
      notify(`「${s.name}」已${s.enabled ? "停用" : "启用"}`);
    } catch (e) {
      notify(errText(e), "error");
    }
  };
  const remove = async (s: Scene) => {
    if (!window.confirm(`删除场景「${s.name}」？`)) return;
    try {
      await api.deleteScene(s.id);
      await loadCareConfig();
      notify(`已删除「${s.name}」`);
    } catch (e) {
      notify(errText(e), "error");
    }
  };
  const showHistory = async (s: Scene) => {
    if (history?.sceneId === s.id) return setHistory(null);
    try {
      setHistory({ sceneId: s.id, rows: await api.sceneExecutions(s.id) });
    } catch (e) {
      notify(errText(e), "error");
    }
  };

  return (
    <div className="panel-body scene-panel">
      {missing && <div className="notice">{missing}</div>}
      {run && (
        <>
          <ExecutionResult exe={run} types={types} devices={devices} />
          {run.status !== "RUNNING" && (
            <button className="link" onClick={() => set({ sceneRun: null })}>
              收起结果
            </button>
          )}
        </>
      )}

      <div className="section-head">
        <b>场景</b>
        {admin && !missing && (
          <button className="primary" onClick={() => setEditing("new")} data-testid="scene-new">
            新建场景
          </button>
        )}
      </div>
      {!admin && <p className="hint">老人账号可以执行已有场景；场景的条件和动作由家人配置。</p>}
      {scenes.length === 0 && !missing && <div className="empty">还没有场景</div>}
      {scenes.map((s) => (
        <div key={s.id} className={`scene-card ${s.enabled ? "" : "disabled"}`}>
          <div className="scene-card-head">
            <b>{s.name}</b>
            {s.builtin && <span className="badge">预置</span>}
            {!s.enabled && <span className="badge dirty">已停用</span>}
            <span style={{ flex: 1 }} />
            <button className="primary" disabled={!s.enabled || !!busy} onClick={() => void runScene(s.id)} data-testid={`scene-run-${s.code}`}>
              {busy === s.id ? "执行中…" : "执行"}
            </button>
          </div>
          <div className="muted-s">
            {triggerText(s.trigger, roomName)} · {s.actions.length} 条动作
            {s.actions.some((a) => a.delaySeconds > 0) && " · 含延时"}
          </div>
          <ul className="scene-actions">
            {s.actions.slice(0, 6).map((a, i) => {
              const dev = devices.find((d) => d.deviceId === a.deviceId);
              const cap = capsOf(dev, types).find((c) => c.key === a.capability);
              return (
                <li key={i}>
                  {dev?.name ?? <span className="danger">设备 {a.deviceId} 已删除</span>} · {cap?.label ?? a.capability} → {valueText(a.value, cap, a.useTarget)}
                  {a.delaySeconds > 0 && <small>（延时 {a.delaySeconds} 秒）</small>}
                </li>
              );
            })}
            {s.actions.length > 6 && <li className="muted-s">…另有 {s.actions.length - 6} 条</li>}
          </ul>
          <div className="scene-card-foot">
            <button className="link" onClick={() => void showHistory(s)}>
              {history?.sceneId === s.id ? "收起记录" : "执行记录"}
            </button>
            {admin && (
              <>
                <button className="link" onClick={() => setEditing(s)}>
                  编辑
                </button>
                <button className="link" onClick={() => void toggle(s)}>
                  {s.enabled ? "停用" : "启用"}
                </button>
                {!s.builtin && (
                  <button className="link danger" onClick={() => void remove(s)}>
                    删除
                  </button>
                )}
              </>
            )}
          </div>
          {history?.sceneId === s.id && (
            <ul className="scene-history">
              {history.rows.length === 0 && <li className="muted-s">还没有执行记录</li>}
              {history.rows.map((h) => (
                <li key={h.executionId}>
                  <span>{clock(h.startedAt, true)}</span> <b>{RUN_TEXT[h.status]}</b> <span className="muted-s">{h.summary}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {editing &&
        admin &&
        // 挂到 body 上：右侧栏自带层叠上下文，留在里面会被画布控件盖住
        createPortal(
          <div className="ehc">
            <SceneEditor scene={editing === "new" ? null : editing} rooms={rooms} devices={devices} types={types} onClose={() => setEditing(null)} />
          </div>,
          document.body,
        )}
    </div>
  );
}

// ---------------- 场景编辑（管理员） ----------------

function ValueInput({ cap, value, onChange }: { cap: CapabilitySpec; value: SceneAction["value"]; onChange: (v: SceneAction["value"]) => void }) {
  if (cap.dataType === "bool")
    return (
      <select value={value === true ? "true" : "false"} onChange={(e) => onChange(e.target.value === "true")}>
        <option value="true">开</option>
        <option value="false">关</option>
      </select>
    );
  if (cap.dataType === "enum")
    return (
      <select value={String(value ?? cap.options?.[0] ?? "")} onChange={(e) => onChange(e.target.value)}>
        {cap.options?.map((o) => (
          <option key={o} value={o}>
            {cap.optionLabels?.[o] ?? o}
          </option>
        ))}
      </select>
    );
  return (
    <input
      type="number"
      min={cap.min}
      max={cap.max}
      value={value === null || value === undefined ? "" : String(value)}
      onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      aria-label={cap.label}
    />
  );
}

function defaultValue(cap?: CapabilitySpec): SceneAction["value"] {
  if (!cap) return null;
  if (cap.dataType === "bool") return true;
  if (cap.dataType === "enum") return cap.options?.[0] ?? null;
  return cap.min ?? 0;
}

function SceneEditor({ scene, rooms, devices, types, onClose }: { scene: Scene | null; rooms: Room[]; devices: Device[]; types: FurnitureType[]; onClose: () => void }) {
  const controllable = useMemo(() => devices.filter((d) => capsOf(d, types).some((c) => c.writable)), [devices, types]);
  const presenceRooms = rooms.filter((r) => devices.some((d) => d.typeId === "PRESENCE" && d.roomId === r.id));
  const [name, setName] = useState(scene?.name ?? "");
  const [enabled, setEnabled] = useState(scene?.enabled ?? true);
  const [trigger, setTrigger] = useState<SceneTrigger>(scene?.trigger ?? { type: "MANUAL" });
  const [actions, setActions] = useState<SceneAction[]>(scene?.actions ?? []);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => setError(""), [name, trigger, actions]);

  const patch = (i: number, p: Partial<SceneAction>) => setActions((list) => list.map((a, j) => (j === i ? { ...a, ...p } : a)));
  const move = (i: number, d: -1 | 1) =>
    setActions((list) => {
      const j = i + d;
      if (j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const add = () => {
    const d = controllable[0];
    const cap = capsOf(d, types).find((c) => c.writable);
    if (!d || !cap) return;
    setActions((list) => [...list, { deviceId: d.deviceId, capability: cap.key, value: defaultValue(cap), delaySeconds: 0 }]);
  };

  /** 前端先做一遍必填和范围检查，最终以后端校验为准 */
  const check = (): string => {
    if (!name.trim() || name.trim().length > 30) return "场景名称须为 1～30 个字";
    if (trigger.type === "SCHEDULE" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(trigger.time ?? "")) return "请填写定时触发的时间（HH:MM）";
    if (trigger.type === "SENSOR" && !trigger.roomId) return "请选择触发房间";
    if (!actions.length) return "至少需要一条动作";
    for (const [i, a] of actions.entries()) {
      const dev = devices.find((d) => d.deviceId === a.deviceId);
      const cap = capsOf(dev, types).find((c) => c.key === a.capability);
      if (!dev || !cap) return `第 ${i + 1} 条动作的设备或能力无效`;
      if (a.useTarget) continue;
      if (cap.dataType === "number" && (typeof a.value !== "number" || (cap.min != null && a.value < cap.min) || (cap.max != null && a.value > cap.max)))
        return `第 ${i + 1} 条动作：${cap.label}须在 ${cap.min ?? "-∞"}～${cap.max ?? "∞"}${cap.unit ?? ""} 之间`;
      if (!Number.isInteger(a.delaySeconds) || a.delaySeconds < 0 || a.delaySeconds > 3600) return `第 ${i + 1} 条动作：延时须为 0～3600 秒`;
    }
    return "";
  };

  const save = async () => {
    const problem = check();
    if (problem) return setError(problem);
    setSaving(true);
    try {
      await api.saveScene({ id: scene?.id, name, enabled, trigger, actions, updatedAt: undefined });
      await loadCareConfig();
      notify(`场景「${name.trim()}」已保存，下次触发立即使用新配置`);
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-mask" role="dialog" aria-modal="true" aria-label="编辑场景">
      <div className="modal scene-editor">
        <div className="modal-head">
          <b>{scene ? `编辑场景「${scene.name}」` : "新建场景"}</b>
          <button className="link" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="modal-body">
          <div className="grid2">
            <div className="field">
              <label>名称</label>
              <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="例如：午睡" />
            </div>
            <div className="field">
              <label>状态</label>
              <select value={enabled ? "1" : "0"} onChange={(e) => setEnabled(e.target.value === "1")}>
                <option value="1">启用</option>
                <option value="0">停用</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label>触发条件</label>
            <div className="seg">
              {(["MANUAL", "SCHEDULE", "SENSOR"] as const).map((t) => (
                <button
                  key={t}
                  className={trigger.type === t ? "active" : ""}
                  disabled={t === "SENSOR" && presenceRooms.length === 0}
                  title={t === "SENSOR" && presenceRooms.length === 0 ? "没有人体存在传感器" : undefined}
                  onClick={() =>
                    setTrigger(t === "SCHEDULE" ? { type: t, time: trigger.time ?? "22:30" } : t === "SENSOR" ? { type: t, roomId: trigger.roomId ?? presenceRooms[0]?.id, condition: trigger.condition ?? "NO_PRESENCE", minutes: trigger.minutes ?? 30 } : { type: t })
                  }
                >
                  {t === "MANUAL" ? "仅手动" : t === "SCHEDULE" ? "定时" : "传感器"}
                </button>
              ))}
            </div>
            {trigger.type === "SCHEDULE" && (
              <div className="row">
                每天 <input type="time" value={trigger.time ?? ""} onChange={(e) => setTrigger({ ...trigger, time: e.target.value })} style={{ width: 120 }} /> 自动执行（按模拟时间）
              </div>
            )}
            {trigger.type === "SENSOR" && (
              <div className="row">
                <select value={trigger.roomId ?? ""} onChange={(e) => setTrigger({ ...trigger, roomId: e.target.value })} style={{ width: 90 }}>
                  {presenceRooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <select value={trigger.condition ?? "NO_PRESENCE"} onChange={(e) => setTrigger({ ...trigger, condition: e.target.value as SceneTrigger["condition"] })} style={{ width: 110 }}>
                  <option value="NO_PRESENCE">持续无人</option>
                  <option value="PRESENCE">检测到有人</option>
                </select>
                {trigger.condition !== "PRESENCE" && (
                  <>
                    <input type="number" min={0} max={720} value={trigger.minutes ?? 0} onChange={(e) => setTrigger({ ...trigger, minutes: Number(e.target.value) })} style={{ width: 70 }} /> 分钟
                  </>
                )}
              </div>
            )}
            <p className="hint">手动执行任何时候都可以；启用状态下定时 / 传感器条件满足时由后端自动执行。</p>
          </div>

          <div className="section-head">
            <b>动作（按顺序下发）</b>
            <button onClick={add} disabled={!controllable.length}>
              添加动作
            </button>
          </div>
          {actions.length === 0 && <div className="empty">还没有动作</div>}
          <table className="action-table">
            <thead>
              <tr>
                <th>#</th>
                <th>设备</th>
                <th>能力</th>
                <th>参数</th>
                <th>延时(秒)</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {actions.map((a, i) => {
                const dev = devices.find((d) => d.deviceId === a.deviceId);
                const caps = capsOf(dev, types).filter((c) => c.writable);
                const cap = caps.find((c) => c.key === a.capability);
                const canTarget = dev?.typeId === "AC" && a.capability === "targetTemperature";
                return (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>
                      <select
                        value={a.deviceId}
                        onChange={(e) => {
                          const d = devices.find((x) => x.deviceId === e.target.value);
                          const c = capsOf(d, types).find((x) => x.writable);
                          patch(i, { deviceId: e.target.value, capability: c?.key ?? "", value: defaultValue(c), useTarget: false });
                        }}
                      >
                        {!dev && <option value={a.deviceId}>设备 {a.deviceId}（已删除）</option>}
                        {rooms.map((r) => (
                          <optgroup key={r.id} label={r.name}>
                            {controllable
                              .filter((d) => d.roomId === r.id)
                              .map((d) => (
                                <option key={d.deviceId} value={d.deviceId}>
                                  {d.name}
                                  {d.online ? "" : "（离线）"}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select value={a.capability} onChange={(e) => patch(i, { capability: e.target.value, value: defaultValue(caps.find((c) => c.key === e.target.value)), useTarget: false })}>
                        {caps.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {canTarget && (
                        <label className="inline-check">
                          <input type="checkbox" checked={a.useTarget === true} onChange={(e) => patch(i, { useTarget: e.target.checked, value: e.target.checked ? null : 24 })} /> 动态目标
                        </label>
                      )}
                      {cap && !a.useTarget && <ValueInput cap={cap} value={a.value} onChange={(v) => patch(i, { value: v })} />}
                      {cap?.unit && !a.useTarget && cap.dataType === "number" && (
                        <small className="muted-s">
                          {cap.min}～{cap.max}
                          {cap.unit}
                        </small>
                      )}
                    </td>
                    <td>
                      <input type="number" min={0} max={3600} value={a.delaySeconds} onChange={(e) => patch(i, { delaySeconds: Math.max(0, Math.round(Number(e.target.value) || 0)) })} style={{ width: 64 }} />
                    </td>
                    <td className="nowrap">
                      <button className="link" onClick={() => move(i, -1)} disabled={i === 0} aria-label="上移">
                        ↑
                      </button>
                      <button className="link" onClick={() => move(i, 1)} disabled={i === actions.length - 1} aria-label="下移">
                        ↓
                      </button>
                      <button className="link danger" onClick={() => setActions((l) => l.filter((_, j) => j !== i))} aria-label="删除动作">
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">“动态目标”：执行时由后端按该房间的季节、室内外温度和舒适区间计算目标温度。离线设备在执行时会被标为“未下发”，其余动作照常执行。</p>
          {error && <div className="error-box">{error}</div>}
          <div className="modal-actions">
            <button onClick={onClose}>取消</button>
            <button className="primary" disabled={saving} onClick={() => void save()} data-testid="scene-save">
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
