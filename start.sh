#!/usr/bin/env bash
# 一键启动：后端 + 设备模拟器 + 前端（Linux / macOS / Windows Git Bash）
#   ./start.sh            启动全部（H2）
#   ./start.sh --demo     启动后写入演示数据
#   ./start.sh --reset    清空 H2 数据库后启动（空白环境）
#   ./start.sh --mysql    使用 MySQL（需先设置 DB_URL / DB_USER / DB_PASSWORD）
# 日志写在 .run/ 目录；按 Ctrl+C 停止全部。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
DEMO=0; RESET=0; PROFILE=""; SEASON="AUTO"
for a in "$@"; do
  case "$a" in
    --demo) DEMO=1 ;;
    --reset) RESET=1 ;;
    --mysql) PROFILE="-Dspring-boot.run.profiles=mysql" ;;
    --season=*) SEASON="${a#*=}" ;;
    -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
    *) echo "未知参数 $a"; exit 1 ;;
  esac
done
for c in java node npm curl; do command -v "$c" >/dev/null || { echo "缺少 $c，请先安装"; exit 1; }; done
MVN=mvn; command -v mvn >/dev/null || { MVN=./mvnw; chmod +x "$ROOT/backend/mvnw" 2>/dev/null || true; }
mkdir -p "$ROOT/.run"
PIDS=()
cleanup() { echo; echo "停止全部…"; for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

health() { curl -fs http://127.0.0.1:8080/api/health >/dev/null 2>&1; }

if health; then
  echo "8080 已有后端在运行，跳过启动后端"
else
  [ "$RESET" = 1 ] && rm -rf "$ROOT/backend/data" && echo "已清空 H2 数据库"
  echo "启动后端（日志 .run/backend.log）…首次需下载依赖"
  (cd "$ROOT/backend" && exec $MVN -q spring-boot:run ${PROFILE:+"$PROFILE"} >"$ROOT/.run/backend.log" 2>&1) & PIDS+=($!)
  for i in $(seq 1 100); do health && break; sleep 3; printf .; done; echo
  health || { echo "后端未就绪，请查看 .run/backend.log"; exit 1; }
fi
echo "后端已就绪"

[ "$DEMO" = 1 ] && node "$ROOT/simulator/scripts/seed-demo.mjs"

echo "启动设备模拟器（控制台 http://127.0.0.1:5180，日志 .run/simulator.log）"
(cd "$ROOT/simulator" && exec node src/index.mjs --season="$SEASON" >"$ROOT/.run/simulator.log" 2>&1) & PIDS+=($!)

[ -f "$ROOT/frontend/.env" ] || echo "VITE_USE_MOCK=false" >"$ROOT/frontend/.env"
# 路线 B 新增了 3D 依赖：以前装过 node_modules 也要补装
[ -d "$ROOT/frontend/node_modules/three" ] && [ -d "$ROOT/frontend/node_modules/@react-three/drei" ] || (cd "$ROOT/frontend" && npm install)
echo "启动前端 http://localhost:5173（日志 .run/frontend.log）"
(cd "$ROOT/frontend" && exec npm run dev >"$ROOT/.run/frontend.log" 2>&1) & PIDS+=($!)

echo "全部已启动。账号：子女 child / child-demo，老人 elder / elder-demo。按 Ctrl+C 停止。"
wait
