#!/usr/bin/env node
// 契约自测桩：把 src/api/mockBackend.ts（含第 14 周 mockCare.ts）包成一个 HTTP 服务，冒充 Spring Boot 后端。
// 用途：组长的 feature/week14-backend 合并前，先用“真正的设备模拟器 + 真实模式前端”跑通第 14 周主流程：
//   模拟器上报主卧低温 → 桩生成制热命令 → 模拟器领取执行并回报 → 桩更新状态 → 网页显示空调开启、室温回升。
// 它不是真后端，验收、测试报告一律以 Spring Boot 为准。
//
//   cd frontend && npm run stub                  # 监听 127.0.0.1:8080（与后端相同端口，二者不要同时开）
//   node tools/contract-stub.mjs --port=18080
// 然后：simulator 里 node src/index.mjs --season=WINTER；frontend 里 VITE_USE_MOCK=false npm run dev
import { build } from "esbuild";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const port = Number(arg("port", process.env.STUB_PORT ?? 8080));

const out = mkdtempSync(join(tmpdir(), "ehc-stub-"));
await build({ entryPoints: [join(here, "../src/api/mockBackend.ts")], bundle: true, format: "esm", platform: "node", outfile: join(out, "mock.mjs"), logLevel: "error" });
const { MockBackend } = await import(pathToFileURL(join(out, "mock.mjs")).href);
rmSync(out, { recursive: true, force: true });

// 与真实后端一致：命令由外部模拟器执行（autoExecute=false），场景动作不加演示间隔
const backend = new MockBackend({ autoExecute: false, demoLayout: arg("demo-layout", "true") !== "false", sceneStepGapMs: 0 });
const sessions = new Map(); // sid → username

function userOf(req) {
  const h = req.headers.authorization ?? "";
  if (h.startsWith("Basic ")) {
    const [u, ...p] = Buffer.from(h.slice(6), "base64").toString("utf8").split(":");
    return backend.authenticate(u, p.join(":")) ? u : false;
  }
  const sid = /(?:^|;\s*)EHCSID=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  return sid && sessions.has(sid) ? sessions.get(sid) : null;
}

const DISPLAY = { child: { role: "child", displayName: "家庭管理员" }, elder: { role: "elder", displayName: "老人" } };

http
  .createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      const send = (status, body, headers = {}) => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
        res.end(body === undefined ? "" : JSON.stringify(body));
      };
      const user = userOf(req);
      if (user === false) return send(401, { error: "账号或密码错误", status: 401 });
      const path = req.url.split("?")[0];
      // /api/session：模拟 Spring Session（前端真实模式登录用）
      if (path === "/api/session") {
        if (req.method === "POST" && user && DISPLAY[user]) {
          const sid = randomUUID();
          sessions.set(sid, user);
          return send(200, { username: user, ...DISPLAY[user] }, { "Set-Cookie": `EHCSID=${sid}; Path=/; HttpOnly; SameSite=Lax` });
        }
        if (req.method === "GET") return user && DISPLAY[user] ? send(200, { username: user, ...DISPLAY[user] }) : send(401, { error: "未登录", status: 401 });
        if (req.method === "DELETE") return send(200, {}, { "Set-Cookie": "EHCSID=; Path=/; Max-Age=0" });
      }
      let body;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        return send(400, { error: "JSON 格式错误", status: 400 });
      }
      const r = backend.handle(req.method, req.url, body, user || null);
      if (process.env.STUB_LOG && req.method !== "GET") console.log(`${req.method} ${req.url} ${user ?? "-"} → ${r.status}`);
      send(r.status, r.body);
    });
  })
  .listen(port, "127.0.0.1", () => console.log(`契约自测桩已启动：http://127.0.0.1:${port}/api（第 14 周 mock 规则，命令由外部模拟器执行）`));

// 没有请求时也要推进命令超时、场景和规则（真实后端由定时任务做）
setInterval(() => backend.handle("GET", "/api/health", undefined, null), 1000);
