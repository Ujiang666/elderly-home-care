// 模拟器控制台：http://127.0.0.1:5180 （只监听本机）
// 页面上可以看到设备/房间/环境，注入离线、失败、超时、慢响应，切换季节，以及一键重置。
// 也可以直接用接口（便于写测试脚本）：
//   GET  /state
//   POST /fault        {"deviceId":"5","mode":"fail","count":1}     mode: none|fail|timeout|slow|offline
//   POST /online       {"deviceId":"5","online":false}
//   POST /environment  {"season":"WINTER"} 或 {"outdoorTemperature":-2}（null 恢复自动）
//   POST /reset        {"restoreStates":true}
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
      if (req.method === "GET" && url.pathname === "/state") return send(200, { ...sim.status(), log: logBuffer.slice(-80) });
      if (req.method !== "POST") return send(404, { error: "not found" });
      const body = await readJson(req);
      switch (url.pathname) {
        case "/fault":
          await sim.setFault(String(body.deviceId), String(body.mode), body.count ?? null);
          return send(200, { ok: true });
        case "/online":
          await sim.setOnline(String(body.deviceId), body.online === true);
          return send(200, { ok: true });
        case "/environment":
          if (body.season) sim.env.setSeason(String(body.season).toUpperCase());
          if ("outdoorTemperature" in body) sim.env.manualOutdoor = body.outdoorTemperature == null ? null : Number(body.outdoorTemperature);
          await sim.pushEnvironment();
          return send(200, sim.env.snapshot());
        case "/reset":
          return send(200, await sim.reset(body.restoreStates === true));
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
main{display:grid;grid-template-columns:1.4fr 1fr;gap:12px;padding:12px}
section{background:#fff;border:1px solid #e3e8f0;border-radius:10px;padding:10px 12px}
h2{font-size:14px;margin:0 0 8px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #eef1f6;font-size:12px}
.on{color:#15803d}.off{color:#b91c1c}.badge{padding:1px 6px;border-radius:999px;background:#eef2f8;font-size:11px}
button,select{font:inherit;border:1px solid #d6deea;background:#fff;border-radius:6px;padding:2px 8px;cursor:pointer}
button.primary{background:#2563eb;color:#fff;border-color:#2563eb}
pre{background:#0f172a;color:#cbd5e1;border-radius:8px;padding:8px;height:420px;overflow:auto;font-size:11px;margin:0;white-space:pre-wrap}
.warn{color:#fbbf24}.error{color:#f87171}.debug{color:#64748b}
</style></head><body>
<header><b>设备模拟器控制台</b><span id="conn" class="badge">…</span><span id="env"></span>
<span style="flex:1"></span>
季节 <select id="season"><option>AUTO</option><option>SPRING</option><option>SUMMER</option><option>AUTUMN</option><option>WINTER</option></select>
<button onclick="post('/reset',{restoreStates:false})">重置模拟器</button>
<button class="primary" onclick="post('/reset',{restoreStates:true})">重置并恢复设备初始状态</button></header>
<main><section><h2>设备（故障在下一条命令生效；次数留空 = 一直生效）</h2><table><thead><tr><th>ID</th><th>名称</th><th>房间</th><th>在线</th><th>当前状态</th><th>故障</th><th></th></tr></thead><tbody id="devs"></tbody></table>
<h2 style="margin-top:12px">房间温湿度模型</h2><div id="rooms"></div><div id="stats" style="margin-top:8px;color:#6b7280"></div></section>
<section><h2>日志</h2><pre id="log"></pre></section></main>
<script>
const MODES=${JSON.stringify(FAULT_MODES)};
const LABEL={none:"正常",fail:"失败",timeout:"超时",slow:"慢响应",offline:"离线"};
async function post(p,b){const r=await fetch(p,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)});const j=await r.json();if(!r.ok)alert(j.error);refresh();}
document.getElementById("season").onchange=e=>post("/environment",{season:e.target.value});
function setFault(id){const m=document.getElementById("m"+id).value;const c=document.getElementById("c"+id).value;post("/fault",{deviceId:id,mode:m,count:c?Number(c):null});}
const esc=s=>String(s).replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
async function refresh(){
 const s=await (await fetch("/state")).json();
 document.getElementById("conn").textContent=s.connected?"已连接 "+s.backend:"未连接 "+s.backend;
 document.getElementById("conn").className="badge "+(s.connected?"on":"off");
 document.getElementById("env").textContent="模拟时间 "+new Date(s.simTime).toLocaleTimeString()+" ×"+s.timeScale+" · "+s.environment.season+" 室外 "+s.environment.outdoorTemperature+"℃ 光照 "+s.environment.lightLevel;
 const active=document.activeElement&&document.activeElement.closest&&document.activeElement.closest("#devs");
 if(!active)document.getElementById("devs").innerHTML=s.devices.map(d=>"<tr><td>"+d.id+"</td><td>"+esc(d.name)+"</td><td>"+esc(d.room)+"</td><td class='"+(d.online?"on":"off")+"'>"+(d.online?"在线":"离线")+"</td><td>"+esc(JSON.stringify(d.state))+"</td><td><select id='m"+d.id+"'>"+MODES.map(m=>"<option value='"+m+"'"+(d.fault.mode===m?" selected":"")+">"+LABEL[m]+"</option>").join("")+"</select> <input id='c"+d.id+"' size='2' placeholder='次' value='"+(d.fault.remaining??"")+"'></td><td><button onclick='setFault(\\""+d.id+"\\")'>应用</button></td></tr>").join("");
 document.getElementById("rooms").innerHTML=s.rooms.map(r=>"<span class='badge'>"+esc(r.name)+"：模型 "+r.temperature+"℃ / "+r.humidity+"%</span> ").join("");
 const st=s.stats;document.getElementById("stats").textContent="已领取 "+st.claimed+" · 成功 "+st.success+" · 失败 "+st.failed+" · 未回报 "+st.ignored+" · 采样 "+st.samples+"（失败 "+st.sampleErrors+"）· 环境上报 "+st.envUpdates;
 const box=document.getElementById("log");const atEnd=box.scrollTop+box.clientHeight>=box.scrollHeight-4;
 box.innerHTML=s.log.map(l=>"<span class='"+l.level+"'>"+esc(l.time+" "+l.text)+"</span>").join("\\n");if(atEnd)box.scrollTop=box.scrollHeight;
}
refresh();setInterval(refresh,1500);
</script></body></html>`;
