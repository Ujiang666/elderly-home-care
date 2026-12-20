# 设备模拟器（吴依鸣 · F 模块）

无真实硬件时代替 13 台设备：执行灯 / 空调 / 窗帘命令并回报，主卧、客厅两台温湿度传感器独立采样，本地环境模拟器提供室外温度、季节、光照（不计入 13 台设备）。可控地注入离线、失败、超时、慢响应。

**第 14 周新增**：人体存在（每个房间 presence + activityLevel，按日常作息或预设变化）、燃气报警、可重复触发的演示预设、推进 / 跳转模拟时间、控制台直接改室温湿度与光照；所有上报带 `simTime`。接口字段见 `任务与文档/06-第14周接口约定.md`。

只用 Node.js 内置模块（需要 Node 18+），**不用 `npm install`**。

## 运行

```bash
cd simulator
node src/index.mjs                      # 或 npm start
node src/index.mjs --season=WINTER      # 固定季节，演示条件可重复
node scripts/seed-demo.mjs              # 写入演示数据（主卧/客厅墙体与家具，13 台设备布放）
npm test                                # 单元测试（16 个：第 13 周 7 个 + 第 14 周 9 个）
```

控制台：http://127.0.0.1:5180 ——演示预设、推进模拟时间、房间温湿度与人体活动、燃气、光照、设备列表、故障注入、季节 / 倍速切换、日志、一键重置。

## 工作方式

```
网页 ──POST /devices/{id}/commands──▶ 后端（PENDING）
                                        │
模拟器 ──GET /commands/pending──────────┤ 每 0.8 s
       ──POST /commands/{rid}/claim────▶ DISPATCHED，返回 attempt
       ──（执行 0.3 s）
       ──POST /commands/{rid}/report───▶ SUCCESS / FAILED，后端更新实际状态
                                        │
网页 ◀──GET /commands/{rid}、/devices────┘ 显示实际回报
```

- 模拟器不直接改网页，也不直接改设备状态；一切经后端接口记录。
- 每条命令日志带 `requestId`，每条采样带 `sampleId`（如 `S-3-000123`），便于和后端记录对账。
- 空调目标温度的实际值按 0.5℃ 取整、限制在能力范围内，演示“界面以实际回报为准”。

## 第 14 周：人体活动、燃气、预设、模拟时间

### 演示预设（控制台“演示预设”，可重复点击）

| 预设 | 模拟器做什么 | 期望后端 / 网页表现 |
| --- | --- | --- |
| 主卧低温 `cold-bedroom` | 冬季；主卧 15.5℃ 并钉住平衡点 15℃（空调介入后解除），客厅不变 | 主卧决策“制热”，下发 HEAT / 目标温度 / 开机；模拟器执行后主卧逐步回升，客厅独立变化 |
| 客厅高湿 `humid-living` | 客厅 82%，湿度平衡点 +25%，室温 24℃ | 客厅决策“除湿”，空调 `mode=DRY`；湿度回落后结束 |
| 夜间起身 `night-wake` | 跳到下一个 02:00（光照 0）；主卧走动 2 分钟 → 客厅（走廊）走动 6 分钟 → 回主卧 | 走廊小夜灯 10% 打开；客厅连续 2 分钟无活动后关闭 |
| 白天久无活动 `daytime-inactive` | 跳到下一个 09:00；客厅有人但静止 6 小时 | 再点“+3 小时”→ 生成一条久无活动提醒，持续期间只合并计数 |
| 燃气报警 `gas-alarm` | 燃气报警器持续上报 `alarm=true` | 一条紧急提醒（老人和管理员都可见），网页顶部红色横幅 |
| 设备离线 `device-offline` | 客厅空调离线 | 执行“回家”：客厅灯成功、客厅空调“未下发（设备离线）”；管理员看到离线提醒 |
| 恢复正常 `normal` | 清除以上全部（活动回到日常作息、燃气解除、温湿度平衡点恢复、设备上线） | 提醒变为“已结束” |

### 模拟时间

- 默认 ×30（现实 1 秒 = 模拟 30 秒），控制台“倍速”可改为 1～120；看“2 分钟关小夜灯”这类计时时可调到 ×5。
- **推进**：+2 分钟 / +10 分钟 / +1 小时 / +3 小时 / 任意分钟。按 1 模拟分钟一步演算各房间温湿度（空调按当前实际状态参与），每 5 模拟分钟补报一次人体存在，结束后立即上报环境、采样、人体存在、燃气。
- **跳到**：输入 HH:MM，跳到下一个该时刻（只向前，温湿度同步演算）。
- 所有上报带 `simTime`，后端按模拟时间计时（夜间、无活动、接管截止、定时场景）。

### 人体存在

- 后端有 `PRESENCE` / `GAS_ALARM` 设备时用真实设备 ID 上报：`POST /sensors/{id}/presence`、`POST /sensors/{id}/gas`。
- 后端还没有这两类设备（第 13 周基线）时，模拟器建“本地虚拟设备”，控制台显示、不上报，日志提示一次；后端合并后自动改为上报。
- 后端有设备但还没有接口（404）时也只提示一次；返回 403 说明 SecurityConfig 还没给 SIMULATOR 开这两个路径。
- 日常作息：07:00～22:00 在客厅活动（1～2 级），主卧无人；22:00～07:00 在主卧睡觉（有人、0 级），客厅无人。控制台每个房间可以手动设“走动 5 分钟 / 静止 / 无人 / 恢复作息”。

### 控制接口（便于写脚本）

```bash
curl -X POST http://127.0.0.1:5180/preset   -d '{"id":"cold-bedroom"}'
curl -X POST http://127.0.0.1:5180/advance  -d '{"minutes":180}'
curl -X POST http://127.0.0.1:5180/clock    -d '{"time":"02:00"}'
curl -X POST http://127.0.0.1:5180/speed    -d '{"timeScale":5}'
curl -X POST http://127.0.0.1:5180/room     -d '{"roomId":"1","temperature":16,"humidity":50}'
curl -X POST http://127.0.0.1:5180/activity -d '{"roomId":"2","presence":true,"activityLevel":2,"minutes":5}'
curl -X POST http://127.0.0.1:5180/gas      -d '{"alarm":true}'
curl -X POST http://127.0.0.1:5180/environment -d '{"lightLevel":5}'     # null 恢复自动
```

### 没有第 14 周后端时怎么联调

`frontend` 里有契约自测桩（把前端 mock 后端包成 HTTP 服务，规则与 06 文档一致）：

```bash
cd frontend && npm run stub            # 冒充后端，监听 8080（不要和 Spring Boot 同时开）
cd simulator && node src/index.mjs --season=WINTER
cd frontend && VITE_USE_MOCK=false npm run dev
```

它不是真后端，测试报告以 Spring Boot 为准。

## 故障注入

| 类型 | 效果 | 后端 / 网页表现 |
| --- | --- | --- |
| 失败 fail | 领取后回报 FAILED“模拟故障：执行机构无响应” | 面板“执行失败”，状态不变 |
| 超时 timeout | 领取后不回报 | 10 s 后后端重派，再 10 s 标记 TIMEOUT；面板“执行超时” |
| 慢响应 slow | 3 s 后才回报 | 面板较长时间显示“执行中” |
| 离线 offline | `PUT /devices/{id}/online {"online":false}`，停止该传感器采样 | 平面图红点，控件禁用；后端拒绝下发（409） |

在控制台设置；“次”留空 = 一直生效，填数字 = 只生效 N 次。也可启动时预置：`SIM_FAULTS="5:fail,10:offline"`，或调接口：

```bash
curl -X POST http://127.0.0.1:5180/fault -d '{"deviceId":"5","mode":"fail","count":1}'
curl -X POST http://127.0.0.1:5180/reset -d '{"restoreStates":true}'
```

## 可重复的初始状态

- 带种子的随机数（`SIM_SEED`），模拟时钟每次从 08:00 开始；同一种子 + 同一操作得到同一读数序列。
- **重置模拟器**：清故障、全部设备上线、温湿度模型与环境时钟复位。
- **重置并恢复设备初始状态**：再用查询账号把灯 / 空调 / 窗帘恢复到种子数据的初始值（走正常命令链路，由模拟器执行）。
- **空白环境**：删除 `backend/data` 后重启后端（`./start-all.ps1 -Reset`）；**完整演示数据**：`node scripts/seed-demo.mjs`（可重复执行，结果相同）。

## 温湿度模型

每个房间独立：无空调时以 1 小时时间常数趋向“室外温度 + 季节偏移”，空调开启时以 10 分钟时间常数趋向目标温度（制冷只降、制热只升、自动双向）。主卧初始比客厅低 1.5℃，便于区分两处读数。`SIM_TIME_SCALE=30` 表示现实 1 秒 = 模拟 30 秒，课堂上一两分钟就能看到空调效果。

## 配置（环境变量或 `--参数=值`）

| 环境变量 | 参数 | 默认 | 说明 |
| --- | --- | --- | --- |
| `SIM_BACKEND` | `--backend` | `http://127.0.0.1:8080` | 后端地址 |
| `SIM_USER` / `SIM_PASSWORD` | `--user` / `--password` | `simulator` / `simulator-demo` | 模拟器账号 |
| `SIM_VIEWER_USER` / `SIM_VIEWER_PASSWORD` | | `child` / `child-demo` | 只读发现设备与恢复初始状态用；后端开放模拟器读设备接口后可去掉 |
| `SIM_SENSORS` | `--sensors` | `3:1,4:2` | 发现失败时的静态映射：传感器 ID:房间 ID |
| `SIM_ACS` | `--acs` | `1:1,2:2` | 同上：空调 ID:房间 ID |
| `SIM_POLL_MS` | `--poll-ms` | 800 | 命令轮询间隔 |
| `SIM_EXEC_MS` | `--exec-ms` | 300 | 正常执行耗时 |
| `SIM_SLOW_MS` | `--slow-ms` | 3000 | 慢响应耗时 |
| `SIM_SAMPLE_MS` | `--sample-ms` | 5000 | 采样间隔 |
| `SIM_ENV_MS` | `--env-ms` | 10000 | 室外环境上报间隔 |
| `SIM_ACTIVITY_MS` | `--activity-ms` | 2000 | 人体存在上报间隔（×30 时约每模拟分钟一次） |
| `SIM_PRESENCE` | `--presence` | 空 | 发现失败时的静态映射：人体存在传感器 ID:房间 ID |
| `SIM_GAS` | `--gas` | 空 | 同上：燃气报警器 ID:房间 ID |
| `SIM_TIME_SCALE` | `--time-scale` | 30 | 环境与室温变化加速倍数 |
| `SIM_SEASON` | `--season` | `AUTO` | `AUTO` 按月份，或 `SPRING/SUMMER/AUTUMN/WINTER` |
| `SIM_SEED` | `--seed` | 20261211 | 随机种子 |
| `SIM_FAULTS` | `--faults` | 空 | 启动时预置故障 |
| `SIM_CONTROL_PORT` | `--control-port` | 5180 | 控制台端口 |
| `SIM_QUIET` | `--quiet` | false | 不打印采样日志 |

## 目录

```
src/index.mjs        入口
src/config.mjs       配置与设备初始状态
src/backend.mjs      后端 REST 客户端（Basic 认证）
src/simulator.mjs    命令执行、故障注入、采样、环境 / 人体存在 / 燃气上报、推进时间、重置
src/climate.mjs      环境模拟器与房间温湿度模型（带种子随机数；除湿 DRY、平衡点钉住）
src/activity.mjs     人体活动（日常作息 + 预设覆盖）与燃气模型
src/presets.mjs      可重复触发的演示预设
src/control.mjs      控制台网页与控制接口
scripts/seed-demo.mjs 演示数据
test/                单元测试
```
