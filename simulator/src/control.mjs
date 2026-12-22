// 模拟器控制台：http://127.0.0.1:5180 （只监听本机）
// 页面上可以看到设备/房间/环境/人体活动/燃气，注入离线、失败、超时、慢响应，切换季节，触发演示预设，推进模拟时间，以及一键重置。
// 也可以直接用接口（便于写测试脚本）：
//   GET  /state
//   POST /fault        {"deviceId":"5","mode":"fail","count":1}     mode: none|fail|timeout|slow|offline
//   POST /online       {"deviceId":"5","online":false}
//   POST /environment  {"season":"WINTER"} 或 {"outdoorTemperature":-2} 或 {"lightLevel":5}（null 恢复自动）
//   POST /reset        {"restoreStates":true}
//   —— 第 14 周 ——
//   POST /preset       {"id":"cold-bedroom"}   cold-bedroom|humid-living|night-wake|daytime-inactive|gas-alarm|device-offline|normal
//   POST /advance      {"minutes":180}          推进模拟时间（温湿度同步推进，随后立即上报）
//   POST /clock        {"time":"02:00"}         跳到下一个该时刻
//   POST /speed        {"timeScale":5}          时间倍速 1～600
//   POST /room         {"roomId":"1","temperature":16,"humidity":50}   直接改某房间的模拟读数
//   POST /activity     {"roomId":"2","presence":true,"activityLevel":2,"minutes":5}  或 {"roomId":"2","clear":true}
//   POST /gas          {"alarm":true}
import http from "node:http";
import { FAULT_MODES } from "./simulator.mjs";

export function startControlServer(sim, port, logBuffer) {
  const server = http.createServer(async (req, res) => {
    const send = (status, body, type = "application/json; charset=utf-8") => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/") return send(200, PAGE, "text/html; charset=utf-8");
      if (req.method === "GET" && url.pathname === "/state") return send(200, { ...sim.status(), log: logBuffer.slice(-120) });
      if (req.method !== "POST") return send(404, { error: "not found" });
      const body = await readJson(req);
      switch (url.pathname) {
        case "/habits":
          return send(200, await sim.api.post("/simulator/habits",{mode:body.mode}));
        case "/fault":
          await sim.setFault(String(body.deviceId), String(body.mode), body.count ?? null);
          return send(200, { ok: true });
        case "/online":
          await sim.setOnline(String(body.deviceId), body.online === true);
          return send(200, { ok: true });
        case "/environment":
          if (body.season) sim.env.setSeason(String(body.season).toUpperCase());
          if ("outdoorTemperature" in body) sim.env.manualOutdoor = body.outdoorTemperature == null || body.outdoorTemperature === "" ? null : Number(body.outdoorTemperature);
          if ("lightLevel" in body) {
            const v = body.lightLevel == null || body.lightLevel === "" ? null : Number(body.lightLevel);
            if (v != null && (!Number.isFinite(v) || v < 0 || v > 100)) throw new Error("光照须在 0～100 之间");
            if (body.roomId != null) {
              const id = String(body.roomId);
              if (!sim.roomNames.has(id)) throw new Error("房间不存在");
              if (v == null) sim.lightOverrides.delete(id);
              else sim.lightOverrides.set(id, Math.round(v));
            } else sim.env.manualLight = v == null ? null : Math.round(v);
          }
          await sim.pushEnvironment();
          return send(200, sim.env.snapshot());
        case "/reset":
          return send(200, await sim.reset(body.restoreStates === true));
        case "/preset":
          return send(200, await sim.applyPreset(String(body.id)));
        case "/advance":
          return send(200, await sim.advance(body.minutes));
        case "/clock":
          return send(200, await sim.jumpTo(String(body.time)));
        case "/speed":
          sim.setTimeScale(body.timeScale);
          return send(200, { timeScale: sim.env.timeScale });
        case "/room":
          await sim.setRoomReading(String(body.roomId), { temperature: body.temperature, humidity: body.humidity });
          return send(200, { ok: true });
        case "/activity":
          if (body.clear) sim.activity.clearOverrides(String(body.roomId));
          else sim.activity.setOverride(String(body.roomId), { presence: body.presence === true, activityLevel: body.activityLevel ?? 0, minutes: body.minutes ?? null, label: "控制台手动设定" });
          await sim.reportActivity();
          return send(200, sim.activity.state(String(body.roomId)));
        case "/gas":
          sim.gas.set(body.alarm === true, sim.env.now().toISOString());
          await sim.reportGas();
          return send(200, { alarm: sim.gas.alarm });
        default:
          return send(404, { error: "not found" });
      }
    } catch (e) {
      send(400, { error: e.message });
    }
  });
  server.listen(port, "127.0.0.1");
  return server;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let text = "";
    req.on("data", (c) => {
      text += c;
      if (text.length > 1e5) reject(new Error("请求体过大"));
    });
    req.on("end", () => {
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error("JSON 格式错误"));
      }
    });
  });
}

const PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>设备模拟器控制台</title>
<style>
body{font:13px/1.6 "Microsoft YaHei",system-ui,sans-serif;margin:0;background:#f3f5f9;color:#1f2937}
header{background:#fff;border-bottom:1px solid #e3e8f0;padding:10px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
main{display:grid;grid-template-columns:1.45fr 1fr;gap:12px;padding:12px}
section{background:#fff;border:1px solid #e3e8f0;border-radius:10px;padding:10px 12px;margin-bottom:12px}
h2{font-size:14px;margin:0 0 8px}h3{font-size:13px;margin:10px 0 4px}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #eef1f6;font-size:12px;vertical-align:top}#rooms td:first-child{white-space:nowrap}#rooms td:nth-child(2),#rooms td:nth-child(3){min-width:84px}
.on{color:#15803d}.off{color:#b91c1c}.badge{padding:1px 6px;border-radius:999px;background:#eef2f8;font-size:11px;white-space:nowrap}
.badge.alarm{background:#fee2e2;color:#b91c1c;font-weight:700}.badge.virtual{background:#fef3c7;color:#92400e}
button,select,input{font:inherit;border:1px solid #d6deea;background:#fff;border-radius:6px;padding:2px 8px;cursor:pointer}
input{cursor:text}button.primary{background:#2563eb;color:#fff;border-color:#2563eb}button.warn{background:#fff7ed;border-color:#fdba74}
.presets{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px}
.preset{border:1px solid #e3e8f0;border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:4px}
.preset p{margin:0;color:#6b7280;font-size:11.5px;line-height:1.5}.preset button{align-self:flex-start}
.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0}
.notice{background:#fffbeb;border:1px solid #fde68a;color:#92400e;border-radius:8px;padding:6px 10px;margin:8px 12px 0;font-size:12px}
pre{background:#0f172a;color:#cbd5e1;border-radius:8px;padding:8px;height:520px;overflow:auto;font-size:11px;margin:0;white-space:pre-wrap}
.warn-l{color:#fbbf24}.error{color:#f87171}.debug{color:#64748b}
.muted{color:#6b7280}
</style></head><body>
<header><b>设备模拟器控制台</b><span id="conn" class="badge">…</span><b id="clock"></b><span id="env"></span>
<span style="flex:1"></span>
倍速 <select id="speed"><option>1</option><option>5</option><option>10</option><option>30</option><option>60</option><option>120</option></select>
季节 <select id="season"><option>AUTO</option><option>SPRING</option><option>SUMMER</option><option>AUTUMN</option><option>WINTER</option></select>
<button onclick="post('/reset',{restoreStates:false})">重置模拟器</button>
<button class="primary" onclick="post('/reset',{restoreStates:true})">重置并恢复设备初始状态</button></header>
<div id="notices"></div>
<main><div>
<section><h2>睡眠习惯演示</h2>
<p class="muted">模拟过去三晚的手动调节，空调 22℃、灯光 15%。仅用于已启用的睡眠场景。清除后恢复原偏好。</p>
<button class="primary" onclick="demoHabits('generate')">生成三晚记录</button>
<button onclick="demoHabits('clear')">清除习惯演示</button>
<span id="habitResult" role="status"></span></section>
<section><h2>演示预设</h2><div class="presets" id="presets"></div><div id="last" class="muted" style="margin-top:6px"></div></section>
<section><h2>模拟时间</h2>
<div class="row">推进 <button onclick="adv(2)">+2 分钟</button><button onclick="adv(10)">+10 分钟</button><button onclick="adv(60)">+1 小时</button><button onclick="adv(180)">+3 小时</button>
<input id="advm" size="4" placeholder="分钟"><button onclick="adv(Number(v('advm')))">推进</button>
<span style="width:16px"></span>跳到 <input id="hhmm" size="5" placeholder="02:00"><button onclick="post('/clock',{time:v('hhmm')})">跳转</button></div>
<div class="muted">推进时各房间温湿度按空调当前实际状态同步演算，随后立即上报环境、采样、人体存在和燃气；所有上报带 simTime，后端按模拟时间计时。</div>
<h3>环境</h3>
<div id="roomLights"></div>
<div class="row">光照 <input id="light" size="4" placeholder="自动"><button onclick="post('/environment',{lightLevel:v('light')})">设定</button><button onclick="post('/environment',{lightLevel:null})">自动</button>
<span style="width:16px"></span>室外温度 <input id="outdoor" size="4" placeholder="自动"><button onclick="post('/environment',{outdoorTemperature:v('outdoor')})">设定</button><button onclick="post('/environment',{outdoorTemperature:null})">自动</button></div>
</section>
<section><h2>房间：温湿度与人体活动</h2><table><thead><tr><th>房间</th><th>模型读数</th><th>空调实际</th><th>改读数</th><th>人体存在</th><th>设定活动</th></tr></thead><tbody id="rooms"></tbody></table>
<h3>燃气报警器</h3><div class="row" id="gas"></div></section>
<section><h2>设备（故障在下一条命令生效；次数留空 = 一直生效）</h2><table><thead><tr><th>ID</th><th>名称</th><th>类型</th><th>房间</th><th>在线</th><th>当前状态</th><th>故障</th><th></th></tr></thead><tbody id="devs"></tbody></table>
<div id="stats" style="margin-top:8px;color:#6b7280"></div></section>
</div>
<section><h2>日志</h2><pre id="log"></pre></section></main>
<script>
const MODES=${JSON.stringify(FAULT_MODES)};
const LABEL={none:"正常",fail:"失败",timeout:"超时",slow:"慢响应",offline:"离线"};
const MODE={COOL:"制冷",HEAT:"制热",AUTO:"自动",DRY:"除湿",FAN:"送风"};
const LV=["静止","轻微","走动","剧烈"];
const v=id=>document.getElementById(id).value.trim();
async function demoHabits(mode){
 const tip=document.getElementById("habitResult");
 tip.textContent="处理中…";
 try{
   const r=await post("/habits",{mode});
   tip.textContent=r.error?"操作失败":mode==="clear"?"演示记录和演示偏好已清除":r.count?"已生成 "+r.count+" 条记录、"+r.suggestions+" 条建议，请用老人账号查看提醒":"请先启用睡眠场景，配置动态温度或灯光亮度";
 }catch{tip.textContent="请检查模拟器与系统的连接";}
}
async function post(p,b){const r=await fetch(p,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)});const j=await r.json();if(!r.ok)alert(j.error);refresh();return j;}
function adv(m){if(!m)return alert("请输入分钟数");post("/advance",{minutes:m});}
document.getElementById("season").onchange=e=>post("/environment",{season:e.target.value});
document.getElementById("speed").onchange=e=>post("/speed",{timeScale:Number(e.target.value)});
function setFault(id){const m=document.getElementById("m"+id).value;const c=document.getElementById("c"+id).value;post("/fault",{deviceId:id,mode:m,count:c?Number(c):null});}
function setRoom(id){post("/room",{roomId:id,temperature:v("t"+id)||null,humidity:v("h"+id)||null});}
function roomLight(id,auto){post("/environment",{roomId:id,lightLevel:auto?null:v("lux"+id)});}
function act(id,presence,level,minutes){post("/activity",{roomId:id,presence,activityLevel:level,minutes});}
const esc=s=>String(s).replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));
const busy=sel=>{const a=document.activeElement;return a&&a.closest&&a.closest(sel)&&(a.tagName==="INPUT"||a.tagName==="SELECT");};
let presetsDrawn=false;
async function refresh(){
 const s=await (await fetch("/state")).json();
 document.getElementById("conn").textContent=s.connected?"已连接 "+s.backend:"未连接 "+s.backend;
 document.getElementById("conn").className="badge "+(s.connected?"on":"off");
 const t=new Date(s.simTime);
 document.getElementById("clock").textContent="模拟时间 "+t.toLocaleDateString("zh-CN",{month:"2-digit",day:"2-digit"})+" "+t.toLocaleTimeString("zh-CN",{hour12:false,hour:"2-digit",minute:"2-digit"});
 document.getElementById("env").textContent="×"+s.timeScale+" · "+s.environment.season+" 室外 "+s.environment.outdoorTemperature+"℃ 光照 "+s.environment.lightLevel+(s.manualLight!=null?"（手动）":"");
 if(!busy("header")){document.getElementById("speed").value=String(s.timeScale);document.getElementById("season").value=s.seasonSetting;}
 document.getElementById("notices").innerHTML=(s.notices||[]).map(n=>"<div class='notice'>"+esc(n)+"</div>").join("");
 if(!presetsDrawn){presetsDrawn=true;document.getElementById("presets").innerHTML=s.presets.map(p=>"<div class='preset'><b>"+esc(p.label)+"</b><p>"+esc(p.description)+"</p><button class='"+(p.id==="normal"?"":"warn")+"' onclick='post(\\"/preset\\",{id:\\""+p.id+"\\"})'>触发</button></div>").join("");}
 document.getElementById("last").textContent=s.lastPreset?"最近预设：「"+s.lastPreset.label+"」"+s.lastPreset.detail:"";
 if(!busy("#roomLights"))document.getElementById("roomLights").innerHTML=Object.entries(s.lightRooms).map(([id,name])=>
   "<div class='row'>"+esc(name)+" 光照 "+s.environment.roomLightLevels[id]+" <input size='4' placeholder='0～100' id='lux"+id+"'><button onclick='roomLight("+id+",false)'>设定</button><button onclick='roomLight("+id+",true)'>恢复自动</button></div>").join("");
 if(!busy("#rooms"))document.getElementById("rooms").innerHTML=s.rooms.map(r=>{
   const a=s.activity.find(x=>x.roomId===r.roomId);
   const ac=r.ac?((r.ac.power?"开":"关")+" · "+(MODE[r.ac.mode]||r.ac.mode||"—")+" · "+(r.ac.targetTemperature??"—")+"℃"):"无 / 离线";
   const pres=a?(a.presence?"有人 · "+LV[a.activityLevel]:"无人")+"<br><span class='muted'>"+esc(a.source)+(a.until?" 至 "+new Date(a.until).toLocaleTimeString("zh-CN",{hour12:false,hour:"2-digit",minute:"2-digit"}):"")+"</span>":"—";
   return "<tr><td><b>"+esc(r.name)+"</b><br><span class='muted'>#"+esc(r.roomId)+"</span></td><td>"+r.temperature+"℃ / "+r.humidity+"%"+(r.pinned!=null?"<br><span class='muted'>平衡点钉在 "+r.pinned+"℃</span>":"")+(r.humidityOffset?"<br><span class='muted'>湿度 +"+r.humidityOffset+"%</span>":"")+"</td><td>"+ac+"</td>"
   +"<td><input id='t"+r.roomId+"' size='3' placeholder='℃'> <input id='h"+r.roomId+"' size='3' placeholder='%'> <button onclick='setRoom(\\""+r.roomId+"\\")'>改</button></td>"
   +"<td>"+pres+"</td><td><button onclick='act(\\""+r.roomId+"\\",true,2,5)'>走动 5 分钟</button> <button onclick='act(\\""+r.roomId+"\\",true,0,null)'>静止</button> <button onclick='act(\\""+r.roomId+"\\",false,0,null)'>无人</button> <button onclick='post(\\"/activity\\",{roomId:\\""+r.roomId+"\\",clear:true})'>恢复作息</button></td></tr>";}).join("");
 const gasDev=s.devices.find(d=>d.type==="GAS_ALARM");
 document.getElementById("gas").innerHTML=(s.gas.alarm?"<span class='badge alarm'>报警中</span>":"<span class='badge on'>正常</span>")+" "+esc(gasDev?gasDev.name+"（"+gasDev.room+"）":"")+(gasDev&&gasDev.virtual?" <span class='badge virtual'>本地虚拟，未上报</span>":"")+" <button onclick='post(\\"/gas\\",{alarm:"+(!s.gas.alarm)+"})'>"+(s.gas.alarm?"解除报警":"触发报警")+"</button>";
 if(!busy("#devs"))document.getElementById("devs").innerHTML=s.devices.map(d=>"<tr><td>"+esc(d.id)+"</td><td>"+esc(d.name)+(d.virtual?" <span class='badge virtual'>本地</span>":"")+"</td><td>"+esc(d.type)+"</td><td>"+esc(d.room)+"</td><td class='"+(d.online?"on":"off")+"'>"+(d.online?"在线":"离线")+"</td><td>"+esc(JSON.stringify(d.state))+"</td><td><select id='m"+esc(d.id)+"'>"+MODES.map(m=>"<option value='"+m+"'"+(d.fault.mode===m?" selected":"")+">"+LABEL[m]+"</option>").join("")+"</select> <input id='c"+esc(d.id)+"' size='2' placeholder='次' value='"+(d.fault.remaining??"")+"'></td><td><button onclick='setFault(\\""+esc(d.id)+"\\")'>应用</button></td></tr>").join("");
 const st=s.stats;document.getElementById("stats").textContent="已领取 "+st.claimed+" · 成功 "+st.success+" · 失败 "+st.failed+" · 未回报 "+st.ignored+" · 采样 "+st.samples+"（失败 "+st.sampleErrors+"）· 环境上报 "+st.envUpdates+" · 人体存在 "+st.presence+" · 燃气 "+st.gas+"（失败 "+st.eventErrors+"）";
 const box=document.getElementById("log");const atEnd=box.scrollTop+box.clientHeight>=box.scrollHeight-4;
 box.innerHTML=s.log.map(l=>"<span class='"+(l.level==="warn"?"warn-l":l.level)+"'>"+esc(l.time+" "+l.text)+"</span>").join("\\n");if(atEnd)box.scrollTop=box.scrollHeight;
}
refresh();setInterval(refresh,1500);
</script></body></html>`;
