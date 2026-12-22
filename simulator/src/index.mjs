#!/usr/bin/env node
// 设备模拟器入口：node src/index.mjs [--backend=http://127.0.0.1:8080] [--season=WINTER] [--faults=5:fail] …
import { config } from "./config.mjs";
import { startControlServer } from "./control.mjs";
import { Simulator } from "./simulator.mjs";

const major = Number(process.versions.node.split(".")[0]);
if (major < 18) {
  console.error(`需要 Node.js 18 或更高版本（当前 ${process.version}）`);
  process.exit(1);
}

const logBuffer = [];
function log(text, level = "info") {
  const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  logBuffer.push({ time, level, text });
  if (logBuffer.length > 500) logBuffer.splice(0, logBuffer.length - 500);
  if (level === "debug" && config.quiet) return;
  const prefix = { info: "   ", warn: " ! ", error: "!! ", debug: " · " }[level] ?? "   ";
  (level === "error" ? console.error : console.log)(`${time}${prefix}${text}`);
}

const sim = new Simulator(config, log);
log(`设备模拟器启动：后端 ${config.backend}，账号 ${config.user}，时间倍速 ×${config.timeScale}，季节 ${config.season}，种子 ${config.seed}`);
await sim.start();
const server = startControlServer(sim, config.controlPort, logBuffer);
server.on("listening", () => log(`控制台：http://127.0.0.1:${config.controlPort}`));
server.on("error", (e) => log(`控制台端口 ${config.controlPort} 启动失败：${e.message}（可用 --control-port=5181 换端口）`, "error"));

const shutdown = () => {
  log("模拟器退出");
  sim.stop();
  server.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// A per-family simulator must stop even when the Java process is force-closed.
const parentPid = Number(process.env.SIM_PARENT_PID);
if (parentPid > 0 && parentPid === process.ppid) {
  setInterval(() => {
    try { process.kill(parentPid, 0); }
    catch (error) { if (error.code === "ESRCH") process.exit(0); }
  }, 2000).unref();
}
