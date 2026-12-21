// F5 动态温控 + E1 环境自适应：主卧 / 客厅分开展示当前温湿度、舒适区间、动态目标、空调实际回报、
// 系统为何启动 / 保持 / 暂停调节，以及手动接管与恢复。所有判断来自后端 GET /rooms/{id}/temperature-advice，
// 页面只展示，不自己算；“目标值”（策略计算）与“实际值”（模拟器回报的空调状态）分开显示。
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { MOCK_PRESETS } from "../api/mockWorld";
import { loadCareConfig, setTakeover } from "../bridge/persistence";
import { notify, useHouseStore } from "../bridge/useHouseStore";
import type { CareSettings, ClimateStatus, Device, Room, RoomSample } from "../types";
import { DEFAULT_CARE_SETTINGS } from "../types";
import { CAPABILITY_LABELS } from "../data/catalog";
import { ACTION_TEXT, ACTION_TONE, AC_MODE_TEXT, SCENE_TEXT, SEASON_TEXT, clock } from "./careText";

const CMD_STATUS: Record<string, string> = { PENDING: "等待领取", DISPATCHED: "执行中", SUCCESS: "成功", FAILED: "失败", TIMEOUT: "超时" };
const cmdValue = (v: unknown) => (v === true || v === "true" ? "开" : v === false || v === "false" ? "关" : AC_MODE_TEXT[String(v)] ?? String(v));

interface Props {
  rooms: Room[];
  devices: Device[];
  samples: RoomSample[];
  lastRefresh: string | null;
  error: string | null;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const LEVEL = ["静止", "轻微", "走动", "剧烈"];

/** 房间温湿度趋势：温度折线 + 舒适区间色带 + 目标温度虚线 */
function ClimateTrend({ roomId, climate }: { roomId: string; climate?: ClimateStatus }) {
  const [rows, setRows] = useState<{ time: number; temperature: number; humidity: number }[] | null>(null);
  const [metric, setMetric] = useState<"temperature" | "humidity">("temperature");
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const load = async () => {
      try {
        const data = await api.roomSamples(roomId);
        if (alive) setRows(data.slice(-60));
      } catch {
        /* 下次再试 */
      } finally {
        if (alive) timer = window.setTimeout(load, 5000);
      }
    };
    void load();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [roomId]);
  if (!rows) return <p className="hint">正在读取历史…</p>;
  if (rows.length < 2) return <p className="hint">采样不足，模拟器上报几次后显示趋势</p>;
  const W = 300;
  const H = 110;
  const L = 34;
  const values = rows.map((r) => r[metric]);
  const refs: number[] = [];
  if (metric === "temperature") {
    if (climate?.comfortMin != null) refs.push(climate.comfortMin);
    if (climate?.comfortMax != null) refs.push(climate.comfortMax);
    if (climate?.targetTemperature != null) refs.push(climate.targetTemperature);
  }
  let lo = Math.min(...values, ...refs);
  let hi = Math.max(...values, ...refs);
  if (hi - lo < 2) {
    lo -= 1;
    hi += 1;
  }
  const t0 = rows[0].time;
  const t1 = rows[rows.length - 1].time;
  const x = (t: number) => L + ((W - L - 6) * (t - t0)) / Math.max(1, t1 - t0);
  const y = (v: number) => 8 + ((H - 26) * (hi - v)) / (hi - lo);
  const path = rows.map((r, i) => `${i ? "L" : "M"}${x(r.time).toFixed(1)},${y(r[metric]).toFixed(1)}`).join(" ");
  const unit = metric === "temperature" ? "℃" : "%";
  return (
    <div className="trend">
      <div className="history-heading">
        <b>历史趋势（最近 {rows.length} 次采样）</b>
        <select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)} aria-label="趋势指标">
          <option value="temperature">温度</option>
          <option value="humidity">湿度</option>
        </select>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${metric === "temperature" ? "温度" : "湿度"}趋势，最新 ${values[values.length - 1]}${unit}`}>
        {metric === "temperature" && climate?.comfortMin != null && climate.comfortMax != null && (
          <rect x={L} width={W - L - 6} y={y(climate.comfortMax)} height={Math.max(1, y(climate.comfortMin) - y(climate.comfortMax))} fill="rgba(52,211,153,0.12)">
            <title>舒适区间 {climate.comfortMin}～{climate.comfortMax}℃</title>
          </rect>
        )}
        {[hi, lo].map((v) => (
          <g key={v}>
            <path d={`M${L},${y(v)}H${W - 6}`} stroke="#334155" />
            <text x={L - 4} y={y(v) + 3} textAnchor="end" fontSize="9" fill="#94a3b8">
              {v.toFixed(metric === "temperature" ? 1 : 0)}
            </text>
          </g>
        ))}
        {metric === "temperature" && climate?.targetTemperature != null && (
          <g>
            <path d={`M${L},${y(climate.targetTemperature)}H${W - 6}`} stroke="#f59e0b" strokeDasharray="4 3" />
            <text x={W - 8} y={y(climate.targetTemperature) - 3} textAnchor="end" fontSize="9" fill="#fbbf24">
              目标 {climate.targetTemperature}℃
            </text>
          </g>
        )}
        <path d={path} fill="none" stroke={metric === "temperature" ? "#7dd3fc" : "#a78bfa"} strokeWidth="2" />
        <text x={L} y={H - 4} fontSize="9" fill="#94a3b8">
          {new Date(t0).toLocaleTimeString("zh-CN", { hour12: false })}
        </text>
        <text x={W - 6} y={H - 4} fontSize="9" fill="#94a3b8" textAnchor="end">
          {new Date(t1).toLocaleTimeString("zh-CN", { hour12: false })}
        </text>
      </svg>
      <p className="hint">横轴为采样的现实时间；绿色带为舒适区间，橙色虚线为策略目标温度。</p>
    </div>
  );
}

function ComfortEditor({ roomId, min, max }: { roomId: string; min?: number; max?: number }) {
  const [lo, setLo] = useState(String(min ?? ""));
  const [hi, setHi] = useState(String(max ?? ""));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setLo(String(min ?? ""));
    setHi(String(max ?? ""));
  }, [min, max]);
  const save = async () => {
    const a = Number(lo);
    const b = Number(hi);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 16 || b > 30 || a >= b) return notify("舒适区间须在 16～30℃ 内，且下限小于上限", "error");
    setBusy(true);
    try {
      await api.setComfort(roomId, a, b);
      notify("舒适区间已保存，目标温度立即按新区间计算");
    } catch (e) {
      notify(errText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="comfort-edit">
      <input type="number" step={0.5} min={16} max={30} value={lo} onChange={(e) => setLo(e.target.value)} aria-label="舒适区间下限" />～
      <input type="number" step={0.5} min={16} max={30} value={hi} onChange={(e) => setHi(e.target.value)} aria-label="舒适区间上限" />℃
      <button disabled={busy || (lo === String(min) && hi === String(max))} onClick={() => void save()}>
        保存
      </button>
    </span>
  );
}

function RoomCard({ room, devices, sample, climate, admin, takeoverMinutes }: { room: Room; devices: Device[]; sample?: RoomSample; climate?: ClimateStatus; admin: boolean; takeoverMinutes: number }) {
  const sensor = devices.find((d) => d.typeId === "SENSOR" && d.roomId === room.id);
  const ac = devices.find((d) => d.typeId === "AC" && d.roomId === room.id);
  const presence = devices.find((d) => d.typeId === "PRESENCE" && d.roomId === room.id);
  const [minutes, setMinutes] = useState(takeoverMinutes);
  useEffect(() => setMinutes(takeoverMinutes), [takeoverMinutes]);
  const temp = climate?.temperature ?? sample?.temperature;
  const hum = climate?.humidity ?? sample?.humidity;
  const sampledAt = climate?.sampledAt ?? sample?.sampledAt;
  const stale = climate?.stale ?? (sampledAt ? Date.now() - Date.parse(sampledAt) > 5 * 60_000 : false);
  const action = climate?.action ?? "MANUAL_ONLY";
  const remain = climate?.manualOverrideUntil ? Math.max(0, Math.round((Date.parse(climate.manualOverrideUntil) - Date.parse(climate.evaluatedAt)) / 60_000)) : null;
  const acState = ac?.state ?? {};
  return (
    <div className="care-card" data-testid={`climate-${room.id}`}>
      <div className="care-title">
        <b>{room.name}</b>
        {sensor && !sensor.online && <span className="badge dirty">传感器离线</span>}
        {stale && <span className="badge dirty">读数过期</span>}
        <span style={{ flex: 1 }} />
        <span className={`act tone-${ACTION_TONE[action]}`}>{climate ? ACTION_TEXT[action] : "等待温控数据"}</span>
      </div>
      {temp !== undefined ? (
        <div className="care-reading">
          <span className="big">{temp.toFixed(1)}</span>
          <span>℃</span>
          <span className="hum">湿度 {Math.round(hum ?? 0)}%</span>
        </div>
      ) : (
        <div className="empty">{climate ? "暂无采样，请检查设备模拟器" : "等待读取温湿度"}</div>
      )}

      <div className="kv">
        <span>舒适区间</span>
        {admin && climate ? <ComfortEditor roomId={room.id} min={climate.comfortMin} max={climate.comfortMax} /> : <b>{climate?.comfortMin != null ? `${climate.comfortMin}～${climate.comfortMax}℃` : "—"}</b>}
      </div>
      <div className="kv">
        <span>动态目标（策略计算）</span>
        <b className="target">{climate?.targetTemperature != null ? `${climate.targetTemperature}℃，${climate.targetTemperature - climate.hysteresis}～${climate.targetTemperature + climate.hysteresis}℃ 内保持` : "—"}</b>
      </div>
      <div className="kv">
        <span>空调实际回报</span>
        <b>
          {!ac
            ? "本房间无空调"
            : !ac.online
              ? "离线"
              : `${acState.power ? "开" : "关"} · ${AC_MODE_TEXT[String(acState.mode)] ?? String(acState.mode ?? "—")} · 设定 ${acState.targetTemperature ?? "—"}℃`}
        </b>
      </div>
      {ac?.online && <div className="kv"><span>回报时间</span><b>{clock(ac.updatedAt)}</b></div>}
      <div className="kv">
        <span>采样时间</span>
        <b>{sampledAt ? new Date(sampledAt).toLocaleTimeString("zh-CN", { hour12: false }) : "—"}</b>
      </div>
      {presence && (
        <div className="kv">
          <span>人体存在</span>
          <b>{presence.state.presence === true ? `有人 · ${LEVEL[Number(presence.state.activityLevel ?? 0)] ?? ""}` : presence.state.presence === false ? "无人" : "暂无读数"}</b>
        </div>
      )}
      {climate?.lastCommand && (
        <div className="kv">
          <span>最近自动命令</span>
          <b>
            {CAPABILITY_LABELS[climate.lastCommand.capability] ?? climate.lastCommand.capability} → {cmdValue(climate.lastCommand.value)} · {CMD_STATUS[climate.lastCommand.status] ?? (climate.lastCommand.status || "—")}
            {climate.lastCommand.at && <small> · {clock(climate.lastCommand.at)}</small>}
          </b>
        </div>
      )}

      {climate && climate.reasons.length > 0 && (
        <details className="reasons" open={action !== "HOLD"}>
          <summary>调节依据</summary>
          <ol>
            {climate.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ol>
        </details>
      )}
      {climate && action === "MANUAL_ONLY" && <p className="hint">当前仅支持手动调节空调。</p>}

      {ac && climate && action !== "MANUAL_ONLY" && (
        <div className="takeover">
          {climate.manualOverride ? (
            <>
              <span className="manual">
                手动控制中{remain != null && <>，剩余约 {remain} 分钟（至 {clock(climate.manualOverrideUntil)}）</>}；到期后按最新读数自动判断
              </span>
              <button className="primary" onClick={() => void setTakeover(room.id, false)} data-testid={`resume-${room.id}`}>
                恢复自动控制
              </button>
            </>
          ) : (
            <>
              <span className="muted-s">自动控制中；在“设备控制”里调空调也会自动转为手动接管</span>
              <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="接管时长" style={{ width: 92 }}>
                {[30, 60, 120, 240].concat([takeoverMinutes]).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b).map((m) => (
                  <option key={m} value={m}>
                    {m} 分钟
                  </option>
                ))}
              </select>
              <button onClick={() => void setTakeover(room.id, true, minutes)} data-testid={`takeover-${room.id}`}>
                手动接管
              </button>
            </>
          )}
        </div>
      )}
      <ClimateTrend roomId={room.id} climate={climate} />
    </div>
  );
}

function SettingsCard({ admin }: { admin: boolean }) {
  const current = useHouseStore((s) => s.careSettings);
  const missing = useHouseStore((s) => s.missing.settings);
  const [form, setForm] = useState<CareSettings>(current ?? DEFAULT_CARE_SETTINGS);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (current) setForm(current);
  }, [current]);
  const s = current ?? DEFAULT_CARE_SETTINGS;
  const num = (k: keyof CareSettings, label: string, unit: string, min: number, max: number, step = 1) => (
    <div className="field" key={k}>
      <label>{label}</label>
      <div className="row">
        <input type="number" min={min} max={max} step={step} value={String(form[k])} onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })} disabled={!admin || !!missing} />
        <span className="unit">{unit}</span>
      </div>
    </div>
  );
  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.saveCareSettings(form);
      useHouseStore.getState().set({ careSettings: saved });
      notify("阈值已保存，规则立即按新值判断");
      void loadCareConfig();
    } catch (e) {
      notify(errText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const summary = `夜间 ${s.nightStart}～${s.nightEnd}；光照 ≤ ${s.nightLightLevel} 且有活动时开走廊小夜灯（${s.nightLightBrightness}%），${s.nightLightOffMinutes} 分钟无活动关闭；房间无人 ${s.vacancyOffMinutes} 分钟关灯；白天 ${s.inactivityHours} 小时无活动提醒；湿度 > ${s.humidityHigh}% 除湿；手动接管 ${s.takeoverMinutes} 分钟。`;
  return (
    <div className="care-card settings">
      <div className="care-title">
        <b>照明与关怀规则</b>
        <span style={{ flex: 1 }} />
        {admin && (
          <button className="link" onClick={() => setOpen(!open)}>
            {open ? "收起" : "修改阈值"}
          </button>
        )}
      </div>
      {missing && <div className="notice">{missing}</div>}
      <p className="hint">{summary}</p>
      {!admin && <p className="hint">这些规则由家人设置。</p>}
      {admin && open && (
        <>
          <div className="grid2">
            <div className="field">
              <label>夜间开始</label>
              <input type="time" value={form.nightStart} onChange={(e) => setForm({ ...form, nightStart: e.target.value })} disabled={!!missing} />
            </div>
            <div className="field">
              <label>夜间结束</label>
              <input type="time" value={form.nightEnd} onChange={(e) => setForm({ ...form, nightEnd: e.target.value })} disabled={!!missing} />
            </div>
            {num("nightLightLevel", "光照阈值（≤ 此值算暗）", "0～100", 0, 100)}
            {num("nightLightBrightness", "小夜灯亮度", "%", 1, 100)}
            {num("nightLightOffMinutes", "无活动关小夜灯", "分钟", 1, 60)}
            {num("vacancyOffMinutes", "房间无人关灯", "分钟", 1, 240)}
            {num("inactivityHours", "白天久无活动提醒", "小时", 0.5, 24, 0.5)}
            {num("humidityHigh", "高湿除湿阈值", "%", 40, 95)}
            {num("takeoverMinutes", "手动接管默认时长", "分钟", 5, 720)}
          </div>
          <div className="modal-actions">
            <button onClick={() => setForm(s)}>还原</button>
            <button className="primary" disabled={busy || !!missing} onClick={() => void save()} data-testid="settings-save">
              {busy ? "保存中…" : "保存阈值"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** 仅 mock 模式：页面内模拟环境的预设与推进时间（联调请用模拟器控制台 5180） */
function MockSimCard() {
  const [, force] = useState(0);
  if (!api.isMock()) return null;
  const st = api.mockStatus();
  const act = (fn: () => unknown, text: string) => {
    try {
      fn();
      notify(text);
    } catch (e) {
      notify(errText(e), "error");
    }
    force((n) => n + 1);
  };
  return (
    <details className="care-card mock-sim">
      <summary>
        <b>本地模拟环境（仅 mock 模式）</b>
      </summary>
      <p className="hint">联调时请改用设备模拟器控制台 http://127.0.0.1:5180，那里有同样的预设。当前模拟时间 {clock(st?.simTime, true)}，×{st?.timeScale}。</p>
      <div className="chips">
        {MOCK_PRESETS.map((p) => (
          <button key={p.id} onClick={() => act(() => api.mockPreset(p.id), `已触发预设「${p.label}」`)}>
            {p.label}
          </button>
        ))}
      </div>
      <div className="chips">
        {[10, 60, 180].map((m) => (
          <button key={m} onClick={() => act(() => api.mockAdvance(m), `模拟时间推进 ${m} 分钟`)}>
            推进 {m >= 60 ? `${m / 60} 小时` : `${m} 分钟`}
          </button>
        ))}
        <button onClick={() => act(() => { api.resetMock(); window.location.reload(); }, "已重置")}>重置 mock 数据</button>
      </div>
    </details>
  );
}

export default function TemperatureCare(p: Props) {
  const session = useHouseStore((s) => s.session);
  const climate = useHouseStore((s) => s.climate);
  const env = useHouseStore((s) => s.environment);
  const settings = useHouseStore((s) => s.careSettings);
  const admin = session?.role === "child";
  const sensorRooms = p.rooms.filter((r) => p.devices.some((d) => d.typeId === "SENSOR" && d.roomId === r.id));
  const scene = Object.values(climate).find((c) => c.scene)?.scene;
  const gas = p.devices.find((d) => d.typeId === "GAS_ALARM");
  const nightLight = p.devices.find((d) => d.typeId === "LIGHT" && /走廊|小夜灯/.test(d.name));
  return (
    <div className="panel-body">
      {p.error && <div className="error-box">{p.error}</div>}
      <div className="env-bar">
        <div title="模拟器的时钟，夜间、2 分钟无活动、3 小时无活动等规则按它计时；卡片里的采样 / 回报时间是现实时间">
          <span>模拟时间（规则计时）</span>
          <b>{env?.simTime ? clock(env.simTime, true) : "—"}</b>
        </div>
        <div>
          <span>季节 / 室外</span>
          <b>
            {SEASON_TEXT[env?.season ?? ""] ?? env?.season ?? "—"} · {env?.outdoorTemperature != null ? `${env.outdoorTemperature}℃` : "—"}
          </b>
        </div>
        <div>
          <span>光照</span>
          <b>{env?.lightLevel ?? "—"}</b>
        </div>
        <div>
          <span>当前场景</span>
          <b>{scene ? SCENE_TEXT[scene] ?? scene : "—"}</b>
        </div>
        {nightLight && (
          <div>
            <span>走廊小夜灯</span>
            <b>{!nightLight.online ? "离线" : nightLight.state.power ? `开 · ${nightLight.state.brightness ?? ""}%` : "关"}</b>
          </div>
        )}
        {gas && (
          <div>
            <span>燃气</span>
            <b className={gas.state.alarm === true ? "danger" : ""}>{!gas.online ? "离线" : gas.state.alarm === true ? "报警！" : "正常"}</b>
          </div>
        )}
      </div>
      {sensorRooms.length === 0 && <div className="empty">还没有温湿度传感器</div>}
      {sensorRooms.map((room) => (
        <RoomCard key={room.id} room={room} devices={p.devices} sample={p.samples.find((x) => x.roomId === room.id)} climate={climate[room.id]} admin={admin} takeoverMinutes={settings?.takeoverMinutes ?? DEFAULT_CARE_SETTINGS.takeoverMinutes} />
      ))}
      <SettingsCard admin={admin} />
      <MockSimCard />
      <p className="hint">
        数据来自设备模拟器（无真实硬件），温控只对模拟环境作承诺。规则冲突优先级：离家 &gt; 手动接管 &gt; 传感器异常 &gt; 制热/制冷 &gt; 除湿 &gt; 保持。
        {p.lastRefresh && <> 最近刷新 {new Date(p.lastRefresh).toLocaleTimeString("zh-CN", { hour12: false })}。</>}
      </p>
    </div>
  );
}
