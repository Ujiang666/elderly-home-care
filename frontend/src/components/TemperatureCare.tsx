// F5 动态温控 + E1 环境自适应：主卧 / 客厅分开展示当前温湿度、舒适区间、动态目标、空调实际回报、
// 系统为何启动 / 保持 / 暂停调节，以及手动接管与恢复。所有判断来自后端 GET /rooms/{id}/temperature-advice，
// 页面只展示，不自己算；“目标值”（策略计算）与“实际值”（模拟器回报的空调状态）分开显示。
import { Settings2, ChartLine, ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { MOCK_PRESETS } from "../api/mockWorld";
import { createPortal } from "react-dom";
import { Modal } from "./Dialogs";
import DeviceControls from "./DeviceControls";
import { useDesignStore } from "../home3d/store/useDesignStore";
import { loadCareConfig, setTakeover, sendCommand } from "../bridge/persistence";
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
        <b>最近 {rows.length} 次采样</b>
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
      {metric==="temperature" && <small className="muted-s">绿色区域为舒适范围，橙线为目标温度</small>}
    </div>
  );
}

function LightRoles(){
  const devices=useHouseStore(s=>s.devices);
  const [roles,setRoles]=useState<Record<string,string>>({});
  const [pending,setPending]=useState(false);
  const lights=devices.filter(d=>roles[d.deviceId]);
  const deviceIds=devices.map(d=>d.deviceId).join(",");
  useEffect(()=>{api.lightRoles().then(setRoles).catch(e=>notify(errText(e),"error"));},[deviceIds]);
  if(!lights.length) return null;
  return <details className="light-roles"><summary>灯具用途</summary>
    <small>每间房可指定一盏主灯，未指定时自动选择。辅助灯仅参与无人关灯。</small>
    {lights.map(d=><label className="kv" key={d.deviceId}>{d.name}
      <select aria-label={d.name+"用途"} disabled={pending || !roles[d.deviceId]} value={roles[d.deviceId]||"AUTO"}
        onChange={async e=>{
          const role=e.target.value;
          const patch:Record<string,string>={[d.deviceId]:role};
          if(role==="MAIN") for(const other of lights)
            if(other.roomId===d.roomId && roles[other.deviceId]==="MAIN") patch[other.deviceId]="AUTO";
          setPending(true);
          try{setRoles(await api.saveLights(patch));notify("灯具用途已更新");}
          catch(err){notify(errText(err),"error");}finally{setPending(false);}
        }}>
        <option value="AUTO">自动选择</option><option value="MAIN">主灯</option>
        <option value="AUX">辅助灯</option><option value="NIGHT">小夜灯</option><option value="MANUAL">仅手动</option>
      </select></label>)}
  </details>;
}

function RoomRules({roomId,devices,c}:{roomId:string;devices:Device[];c:ClimateStatus}){
  const [season,change]=useState(c.season||"WINTER");
  const [pending,setPending]=useState(false);
  const range=c.ranges?.[season];
  return <div className="room-rules">
    <div className="kv"><span>舒适范围</span>
      {c.ranges && <select aria-label="设置季节" value={season} onChange={e=>change(e.target.value)}>
        {Object.keys(c.ranges).map(k=><option key={k} value={k}>{SEASON_TEXT[k]}{k===c.season?"（当前）":""}</option>)}
      </select>}
    </div>
    <ComfortEditor key={season} roomId={roomId} season={season} min={range?.[0]??c.comfortMin} max={range?.[1]??c.comfortMax}/>
    {!api.isMock() && ["AC","SENSOR"].map(kind=>{
      const items=devices.filter(d=>d.roomId===roomId && d.typeId===kind);
      if(items.length<2)return null;
      const key=kind==="AC"?"acDeviceId":"sensorId";
      const label=kind==="AC"?"主温控空调":"主温湿度传感器";
      return <label className="kv" key={kind}>{label}
        <select aria-label={label} value={c[key]||""} disabled={pending} onChange={async e=>{
          setPending(true);
          try{
            await api.primary(roomId,key,e.target.value);
            const updated=await api.climate(roomId);
            const hs=useHouseStore.getState();
            hs.set({climate:{...hs.climate,[roomId]:updated}});
            notify(label+"已更新");
          }catch(err){notify(errText(err),"error");}finally{setPending(false);}
        }}>{items.map(d=><option key={d.deviceId} value={d.deviceId}>{d.name}{d.online?"":"（离线）"}</option>)}</select>
      </label>;
    })}
  </div>;
}

function ComfortEditor({ roomId, min, max, season }: { roomId: string; season?:string; min?: number; max?: number }) {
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
      await api.setComfort(roomId, a, b, season);
      const updated=await api.climate(roomId);
      const hs=useHouseStore.getState();
      hs.set({climate:{...hs.climate,[roomId]:updated}});
      notify((SEASON_TEXT[season||""]||"")+"舒适范围已保存");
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
  const sensor = devices.find((d) => d.typeId === "SENSOR" && d.roomId === room.id && (!climate?.sensorId || d.deviceId===climate.sensorId));
  if(sample?.sensorId && sensor?.deviceId!==sample.sensorId) sample=undefined;
  const ac = devices.find(d => d.typeId === "AC" && d.roomId === room.id && (!climate?.acDeviceId || d.deviceId === climate.acDeviceId));
  const [switching,setSwitching]=useState(false);
  const [controls,setControls]=useState(false);
  const acType=useHouseStore(s=>s.types.find(t=>t.deviceType==="AC"));
  const command=useHouseStore(s=>s.command);
  function openAc(){
    if(!ac) return;
    const hs=useHouseStore.getState();
    const design=useDesignStore.getState();
    const icon=design.objects.find((o:{deviceId?:string|null})=>String(o.deviceId)===ac.deviceId);
    if(icon && (hs.shared || hs.session?.role==="elder")){
      design.selectObject(icon.id);
      hs.set({rightTab:"inspect",problems:null});
    } else setControls(true);
  }
  const presence = devices.find((d) => d.typeId === "PRESENCE" && d.roomId === room.id);
  const shared = useHouseStore(s => s.shared);
  const [minutes, setMinutes] = useState(takeoverMinutes);
  useEffect(() => setMinutes(takeoverMinutes), [takeoverMinutes]);
  const temp = climate?.temperature ?? sample?.temperature;
  const hum = climate?.humidity ?? sample?.humidity;
  const sampledAt = climate?.sampledAt ?? sample?.sampledAt;
  const stale = climate?.stale ?? (sampledAt ? Date.now() - Date.parse(sampledAt) > 5 * 60_000 : false);
  const action = climate?.action ?? "MANUAL_ONLY";
  const remain = climate?.manualOverrideUntil ? Math.max(0, Math.round((Date.parse(climate.manualOverrideUntil) - Date.parse(climate.evaluatedAt)) / 60_000)) : null;
  const acState = ac?.state ?? {};
  const [details,setDetails]=useState(false);
  const [trend,setTrend]=useState(false);
  const target=climate?.targetTemperature;
  const paused=action==="OFF" || action.startsWith("PAUSED") || action==="NO_DATA";
  const status=!climate?"等待读数":action==="OFF"?"离家暂停":action==="HOLD"?"温度稳定":action==="VENTILATE"?"建议通风":paused && action!=="PAUSED_MANUAL"?"暂停调节":ACTION_TEXT[action];
  const note=!climate?"":action==="OFF"?"离家期间暂停调温，检测到有人后恢复":
    action==="PAUSED_MANUAL"?"":paused ? climate.explanation:
    action==="HEAT"||action==="COOL" ? (action==="HEAT"?"室温偏低":"室温偏高")+
      (acState.power && acState.mode===action ? (action==="HEAT"?"，正在升温":"，正在降温"):"，等待空调响应"):
    action==="DEHUMIDIFY"?"湿度偏高，优先除湿":"";
  const who=presence?.online ? presence.state.presence : undefined;
  return (
    <div className="care-card room-climate" data-testid={`climate-${room.id}`}>
      <div className="care-title">
        <b>{room.name}</b>
        {presence && (!admin || shared) && <small>{who===true?"有人":who===false?"无人":"状态未知"}</small>}
        <span style={{flex:1}}/>
        <span className={`act tone-${ACTION_TONE[action]}`}>{status}</span>
      </div>
      <div className="care-reading">
        <span className="big">{temp!=null ? temp.toFixed(1) : "—"}</span>℃
        <span className="hum">湿度 {hum!=null ? Math.round(hum)+"%" : "—"}</span>
      </div>
      <div className="climate-values">
        <div>舒适范围<b>{climate?.comfortMin!=null ? `${climate.comfortMin}～${climate.comfortMax}℃`:"—"}</b></div>
        <div>目标温度<b>{target!=null && !paused ? target+"℃":"—"}</b></div>
        <div>空调状态<b>{!ac?"未配置":!ac.online?"离线":acState.power===true?AC_MODE_TEXT[String(acState.mode)]??"已开启":acState.power===false?"已关闭":"未知"}</b></div>
      </div>
      {note && <div className="climate-note">{note}</div>}
      {(stale || sensor?.online===false) && <div className="danger">{stale?"上次读数已过期":"传感器离线"}</div>}
      {ac && climate && action !== "MANUAL_ONLY" && (
        <div className="takeover">
          {controls && climate.manualOverride && createPortal(
            <Modal title={ac.name} onClose={()=>setControls(false)}>
              <div className="ehc"><DeviceControls hideHistory device={ac} type={acType} deviceId={ac.deviceId} command={command} onCommand={sendCommand}/></div>
            </Modal>,document.body)}
          {climate.manualOverride ? (
            <>
              <span className="manual">
                {remain != null ? `约 ${remain} 分钟后恢复自动控制` : "手动控制中"}
              </span>
              <button onClick={openAc}>调节空调</button>
              <button className="primary" onClick={() => {setControls(false);void setTakeover(room.id, false)}} data-testid={`resume-${room.id}`}>
                恢复自动控制
              </button>
            </>
          ) : (
            <>

              <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="接管时长" style={{ width: 92 }}>
                {[30, 60, 120, 240].concat([takeoverMinutes]).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b).map((m) => (
                  <option key={m} value={m}>
                    {m} 分钟
                  </option>
                ))}
              </select>
              <button disabled={switching || !ac.online} onClick={async()=>{
                setSwitching(true);
                const ok=await setTakeover(room.id,true,minutes);
                setSwitching(false);
                if(ok) openAc();
              }} data-testid={`takeover-${room.id}`}>
                {switching?"切换中…":!ac.online?"空调离线":"切换为手动控制"}
              </button>
            </>
          )}
        </div>
      )}
      <div className="climate-tools">
        <button className="link" aria-expanded={details} onClick={()=>setDetails(!details)}><ChevronDown size={15}/>{details?"收起详情":"查看详情"}</button>
        {(!admin || shared) && <button className="link" aria-expanded={trend} onClick={()=>setTrend(!trend)}><ChartLine size={15}/>温湿度趋势</button>}
      </div>
      {details && <div className="climate-info">
        {admin && climate && <RoomRules roomId={room.id} devices={devices} c={climate}/>}
        {who===true && (!admin || shared) && <div className="kv"><span>活动状态</span><b>{LEVEL[Number(presence?.state.activityLevel)] ?? "未知"}</b></div>}
        <div className="kv"><span>采样时间</span><b>{sampledAt?new Date(sampledAt).toLocaleTimeString("zh-CN",{hour12:false}):"—"}</b></div>
        {ac?.online && <div className="kv"><span>空调反馈</span><b>{acState.targetTemperature!=null && `设定 ${acState.targetTemperature}℃ · `}{clock(ac.updatedAt)}</b></div>}
      {climate?.lastCommand && (
        <div className="kv">
          <span>最近自动命令</span>
          <b>
            {CAPABILITY_LABELS[climate.lastCommand.capability] ?? climate.lastCommand.capability} → {cmdValue(climate.lastCommand.value)} · {CMD_STATUS[climate.lastCommand.status] ?? (climate.lastCommand.status || "—")}
            {climate.lastCommand.at && <small> · {clock(climate.lastCommand.at)}</small>}
          </b>
        </div>
      )}

        {climate?.reasons.length ? <details className="reasons"><summary>调节依据</summary><ol>{climate.reasons.map((r,i)=><li key={i}>{r}</li>)}</ol></details>:null}
      </div>}
      {trend && (!admin || shared) && <ClimateTrend key={climate?.sensorId} roomId={room.id} climate={climate}/>}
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
        <input type="number" aria-label={label} min={min} max={max} step={step} value={String(form[k])} onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })} disabled={!admin || !!missing} />
        <span className="unit">{unit}</span>
      </div>
    </div>
  );
  const save = async () => {
    setBusy(true);
    try {
      if (form.tempLow >= form.tempHigh) throw new Error("低温阈值须小于高温阈值");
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
  return (
    <div className="climate-settings">
      <button className="link" aria-expanded={open} onClick={()=>setOpen(!open)}><Settings2 size={16}/>{open?"收起设置":"关怀设置"}</button>
      {open && <div className="care-card settings">
        {missing && <div className="notice">{missing}</div>}
        {!admin && <>
          <div className="kv"><span>夜间时段</span><b>{s.nightStart}～{s.nightEnd}</b></div>
          <div className="kv"><span>小夜灯</span><b>光照 ≤ {s.nightLightLevel} 且有活动时亮 {s.nightLightBrightness}%</b></div>
          <div className="kv"><span>小夜灯延时关闭</span><b>{s.nightLightOffMinutes} 分钟</b></div>
          <div className="kv"><span>无人关灯</span><b>{s.vacancyOffMinutes} 分钟</b></div>
          <div className="kv"><span>白天无活动提醒</span><b>{s.inactivityHours} 小时</b></div>
          <div className="kv"><span>自动除湿</span><b>湿度超过 {s.humidityHigh}%</b></div>
          <div className="kv"><span>默认接管时长</span><b>{s.takeoverMinutes} 分钟</b></div>
          <details>
            <summary>温控提醒</summary>
            <div className="kv"><span>室温低于 {s.tempLow}℃</span><b>{s.lowMinutes} 分钟</b></div>
            <div className="kv"><span>室温高于 {s.tempHigh}℃</span><b>{s.highMinutes} 分钟</b></div>
            <div className="kv"><span>湿度超过 {s.humidityAlert}%</span><b>{s.humidMinutes} 分钟</b></div>
            <div className="kv"><span>升降温不足 {s.minChange}℃</span><b>{s.ineffectiveMinutes} 分钟</b></div>
            <div className="kv"><span>控制连续失败</span><b>{s.failureLimit} 次</b></div>
            <div className="kv"><span>极端温度</span><b>低于 {s.extremeLow}℃ 或高于 {s.extremeHigh}℃ 持续 {s.extremeMinutes} 分钟</b></div>
            <div className="kv"><span>温控中断</span><b>{s.pauseMinutes} 分钟</b></div>
          </details>
        </>}
        {admin && <>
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
          {!api.isMock() && <LightRoles/>}
          <details style={{marginTop:12}}>
            <summary style={{cursor:"pointer", marginBottom:10}}>温控提醒</summary>
            <div className="grid2">
              {num("tempLow","室温低于","℃",-20,50)}
              {num("lowMinutes","低温持续","分钟",1,720)}
              {num("tempHigh","室温高于","℃",-20,50)}
              {num("highMinutes","高温持续","分钟",1,720)}
              {num("humidityAlert","湿度超过","%",1,99)}
              {num("humidMinutes","高湿持续","分钟",1,720)}
              {num("ineffectiveMinutes","制热或制冷时长","分钟",1,720)}
              {num("minChange","升降温不足","℃",0.1,10,0.1)}
              {num("failureLimit","连续控制失败","次",1,20)}
              {num("extremeLow","极端低温","℃",-40,49)}
              {num("extremeHigh","极端高温","℃",-19,70)}
              {num("extremeMinutes","极端温度持续","分钟",1,720)}
              {num("pauseMinutes","温控中断持续","分钟",1,720)}
            </div>
          </details>
          <div className="modal-actions">
            <button onClick={() => setForm(s)}>还原</button>
            <button className="primary" disabled={busy || !!missing} onClick={() => void save()} data-testid="settings-save">
              {busy ? "保存中…" : "保存阈值"}
            </button>
          </div>
        </>}
      </div>}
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
  return (
    <div className="panel-body">
      {p.error && <div className="error-box">{p.error}</div>}
      <div className="climate-top">
        <b>{SEASON_TEXT[env?.season ?? ""] ?? "—"} · 室外 {env?.outdoorTemperature!=null?env.outdoorTemperature+"℃":"—"}</b>
        <span>模拟时间 {env?.simTime?clock(env.simTime,true):"—"}</span>
      </div>
      <div className="climate-scene">当前场景　{scene ? SCENE_TEXT[scene] ?? scene : "日常"}</div>
      <SettingsCard admin={admin}/>
      {sensorRooms.length === 0 && <div className="empty">还没有温湿度传感器</div>}
      {sensorRooms.map((room) => (
        <RoomCard key={room.id} room={room} devices={p.devices} sample={p.samples.find((x) => x.roomId === room.id)} climate={climate[room.id]} admin={admin} takeoverMinutes={settings?.takeoverMinutes ?? DEFAULT_CARE_SETTINGS.takeoverMinutes} />
      ))}
      <MockSimCard />
    </div>
  );
}
