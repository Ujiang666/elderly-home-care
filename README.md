# 独居老人居家温度关怀系统

软件工程课程设计（2026）· 叶妍泽（组长，后端 / 数据 / 控制）、吴依鸣（前端 / 平面图 / 设备模拟器）

浏览器里跑通一条链路：**建房间和平面图 → 从家具库布放家具与设备 → 保存并重新打开 → 点选设备下发命令 → 模拟器执行 → 后端保存实际状态 → 平面图、设备列表和控制面板一致显示**。

## 仓库结构

```
├── backend/              Spring Boot 后端（叶妍泽）：REST 接口、数据、命令与状态
├── frontend/             React 19 + Vite 网页（吴依鸣）：fork 改造的 Home3D 平面图（2D + 3D）、家具库、物品清单、控制、温度关怀
├── simulator/            设备模拟器（吴依鸣）：命令执行、两处温湿度采样、室外环境、故障注入
├── sql/                  MySQL 建库脚本（表结构由后端启动时创建）
├── docs/                 课程文档，按 01- 顺序编号，索引见 docs/README.md
├── docker-compose.yml    可选：本机没装 MySQL 时用 Docker 起一个
├── start-all.ps1         Windows 一键启动（后端 + 模拟器 + 前端）
├── start.sh              Linux / macOS / Git Bash 一键启动
├── start-backend.ps1     只启动后端
└── README.md
```

## 快速开始

需要：JDK 21、Maven 3.9+、Node.js 20.19+ 或 22.12+（Vite 7 的要求）、Chrome 或 Edge（需开启硬件加速，3D 视图用 WebGL）。

> 平面图于 2026-12-12 改为指导书 4.3 路线 B（fork 改造 Home3D），前端新增 three.js 等依赖，**已有 `node_modules` 的也要在 `frontend` 目录重新执行一次 `npm install`**（`start-all.ps1` 会自动检查补装）。详见 [docs/11](docs/11-路线B-Fork改造Home3D实现3D平面图.md)。

```powershell
# Windows，在仓库根目录
./start-all.ps1 -Demo        # 启动全部并写入演示数据；首次启动后端需下载依赖，约 1～3 分钟
```

```bash
# Linux / macOS / Git Bash
./start.sh --demo
```

| 地址 | 内容 |
| --- | --- |
| http://localhost:5173 | 网页（子女 `child` / `child-demo`，老人 `elder` / `elder-demo`） |
| http://127.0.0.1:5180 | 设备模拟器控制台：注入离线 / 失败 / 超时，切换季节，一键重置 |
| http://127.0.0.1:8080/api/health | 后端健康检查 |

**两套数据**：`-Reset` 清空数据库 = 空白环境（只有房间、账号和 13 台设备）；`-Demo` 写入完整演示数据（主卧、客厅的墙体与家具，13 台设备全部布放）。`./start-all.ps1 -Reset -Demo` 可随时回到干净的演示起点。

### 分别启动

```powershell
cd backend;   mvn spring-boot:run                # 1. 后端 8080
cd simulator; node src/index.mjs                 # 2. 设备模拟器（无第三方依赖，不用 npm install）
cd simulator; node scripts/seed-demo.mjs         #    可选：写入演示数据
cd frontend;  npm install; npm run dev           # 3. 网页 5173
```

前端读取 `frontend/.env`：`VITE_USE_MOCK=false` 连接真实后端；不建该文件或设为 `true` 时使用浏览器内的模拟数据，后端没起也能演示界面（右上角显示“本地模拟数据”）。

## 前端（frontend/）

见 [frontend/README.md](frontend/README.md)。要点：平面图编辑器为 fork 改造的 Home3D（指导书 4.3 路线 B，见 [docs/11](docs/11-路线B-Fork改造Home3D实现3D平面图.md)），2D 平面图与 3D 视图同源同步，store 持久化出口接入后端；3D 中灯按亮度发光、窗帘按开合度变形、空调按模式变色，2D / 3D 设备图层叠加实时状态；画房间、画墙、门窗吸附墙体、0.5 m 网格（Alt 切 10 cm）、15 cm 角点吸附、碰撞避让、15° 旋转、撤销重做；保存前校验与版本冲突检测；物品清单筛选搜索与逐行容错导入导出；按后端能力定义自动生成的设备控件；分房间的温度关怀。

## 设备模拟器（simulator/）

见 [simulator/README.md](simulator/README.md)。模拟 13 台设备中的灯、空调、窗帘执行命令，主卧 / 客厅两台温湿度传感器独立采样，室外温度 / 季节 / 光照由本地环境模拟器提供（不计入 13 台设备）；可控地注入离线、失败、超时；同一随机种子可重复演示。

## 文档

见 [docs/README.md](docs/README.md)。接口约定以 [docs/05-接口契约.md](docs/05-接口契约.md) 为准（含前后端坐标换算、命令与回报、导入导出格式）。

## 致谢

平面图编辑器 fork 自 [Home3D](https://github.com/lohith9/Home_View)（commit 392bb92），依据课程设计指导书 4.3 路线 B 改造其 store、界面与 3D 视图，约束 / 碰撞 / 依赖三个引擎文件原样使用；来源、校验值与改动清单见 `frontend/src/home3d/README.md`。

## 分支约定

`main` 只放合并后的稳定版本；功能在 `feature/*` 分支开发（后端 `feature/backend-core`，前端与模拟器 `feature/frontend-plan`），提交信息用 `feat:` / `fix:` / `docs:` / `refactor:` / `test:` 前缀，不直接提交到 `main`。

---

## 后端（backend/）

> 以下为后端说明（叶妍泽），原文保留。

### 运行

需要 JDK 21 和 Maven 3.9+。在 `backend` 目录执行：

```powershell
mvn spring-boot:run
```

默认使用项目目录下的 H2 文件数据库，首次启动会建立主卧、客厅及 13 台模拟设备；重启后保留数据。服务只监听本机 `127.0.0.1`。访问 `http://localhost:8080/api/health`，返回 `{"status":"UP"}` 表示服务正常。

也可以在仓库根目录运行 `./start-backend.ps1`；连接 MySQL 时运行 `./start-backend.ps1 -Database mysql`。

当前演示版使用 HTTP Basic：老人账号 `elder`、子女账号 `child`、模拟器账号 `simulator`，默认密码分别为 `elder-demo`、`child-demo`、`simulator-demo`。首次初始化时会把密码哈希存入数据库；之后修改环境变量不会自动改写已有账号。子女能配置房间、布局、家具和设备；老人能查看并控制设备；模拟器只能读取待执行命令、回报状态及上报采样。前端请求需发送 Basic `Authorization` 头，演示时不要把默认密码用于公网部署。

使用 MySQL 8 时先创建空库 `elderly_home_care`，设置 `DB_URL`、`DB_USER`、`DB_PASSWORD` 环境变量，再执行：

```powershell
mvn spring-boot:run '-Dspring-boot.run.profiles=mysql'
```

MySQL 和 H2 使用不同建表脚本。项目不保存数据库密码。运行测试：`mvn test`。

### 接口约定

所有 URL 以 `/api` 开头；请求/响应使用 JSON，时间由数据库保存，错误统一返回 `{"error":"原因","status":400}`。画布坐标与尺寸用像素；温度用 ℃，湿度用 %。布局中的墙体使用 `x1,y1,x2,y2`；门窗使用 `x,y,width,height`，坐标不能超出房间画布。`roomId` 和 `canvas.width/height` 可附带，附带时必须与房间一致。

| 接口 | 说明 |
| --- | --- |
| `GET /health` | 健康检查 |
| `GET /family`、`GET /users` | 单个家庭和演示账号（用户列表仅子女可见，不返回密码哈希） |
| `GET /rooms`、`POST /rooms`、`GET /rooms/{id}` | 房间查询、新建、详情 |
| `GET/PUT /rooms/{id}/layout` | 读取/保存平面图 JSON；须有 `walls`、`doors`、`windows` 数组 |
| `GET /rooms/{id}/furniture?type=&category=&keyword=` | 按房间、类型、类别、关键词查询家具 |
| `POST /furniture`、`PUT/DELETE /furniture/{id}` | 家具增改删；关联设备须同房间 |
| `GET/POST /furniture-types` | 家具类型库；提供分类、默认尺寸和关联设备类型 |
| `POST /rooms/{id}/furniture/import` | JSON 数组批量导入，失败回报条目序号并回滚 |
| `GET /rooms/{id}/furniture/export` | JSON 导出 |
| `POST /rooms/{id}/furniture/import.csv`、`GET /rooms/{id}/furniture/export.csv` | CSV 导入导出；固定表头 `type,name,x,y,width,height,rotation,deviceId` |
| `GET /devices?roomId=`、`GET /devices/{id}` | 设备及实际状态 |
| `GET /devices/{id}/state-history` | 最近 100 条实际状态变化 |
| `GET/POST /device-types`、`POST /devices` | 查询/新增设备类型和能力配置，新增设备实例 |
| `GET /devices/{id}/capabilities` | 能力类型、范围、只读标识 |
| `PUT /devices/{id}/online` | 模拟器设置在线/离线 |
| `POST /devices/{id}/commands` | 网页请求命令，创建 `PENDING` 记录 |
| `GET /commands/pending` | 模拟器轮询待执行命令 |
| `POST /commands/{requestId}/claim` | 模拟器原子领取命令，避免重复执行 |
| `POST /commands/{requestId}/report` | 模拟器回报成功或失败，成功后更新实际状态 |
| `POST /commands/{requestId}/timeout` | 联调时将超时命令标记为 `TIMEOUT` |
| `GET /commands/{requestId}`、`GET /devices/{id}/commands` | 查询命令结果及设备历史 |
| `GET /logs/commands` | 最近 200 条操作命令记录 |
| `GET /logs/activities` | 最近 200 条写入操作日志，含操作者、路径和结果状态 |
| `POST /sensors/{id}/samples` | 温湿度传感器上报本房间采样 |
| `GET /rooms/{id}/samples[/latest]` | 按房间查历史或最新采样 |
| `GET/PUT /environment` | 室外温度、季节、光照；只允许模拟器更新 |
| `GET/PUT /rooms/{id}/comfort` | 房间舒适温度区间；子女设置 |
| `PUT /rooms/{id}/manual-override` | 老人或子女设置手动接管标记 |
| `GET /rooms/{id}/temperature-advice` | 温控模块预留入口；汇总采样、室外环境、区间、空调实际状态与接管标记，不自动下发命令 |

例：`POST /api/devices/1/commands` 请求体 `{"capability":"targetTemperature","value":24}`。返回的 `requestId` 用于模拟器轮询、领取。领取响应带 `attempt`，回报时传 `POST /api/commands/{requestId}/report`，请求体 `{"status":"SUCCESS","actualValue":24,"attempt":1}`。失败时传 `{"status":"FAILED","errorMessage":"设备无响应","attempt":1}`。模拟器超过 10 秒未回报时自动重试一次，第二次仍未回报则标记为超时。网页应在命令回报后重新读取设备状态，不直接把请求值当成实际值。

例：`POST /api/sensors/3/samples` 请求体 `{"temperature":24.5,"humidity":55}`。前端按 `roomId` 分别查询主卧和客厅。

### 当前待联调项

- 当前家庭与演示账号已保存在数据库中，仍采用 HTTP Basic；尚未实现密码修改和网页登录流程。
- 模拟器由组员实现；当前提供命令轮询、领取和回报接口，需与组员联调执行结果。
- 温控自动策略、滞回、场景和 E1/E4 属于下一迭代；目前只预留独立查询入口。
- 平面图 JSON 的墙体/门窗坐标细节须在与 Home3D 适配时进一步固定。
- CSV 与 JSON 导入都只新增物品，不覆盖已有 ID；无可写权限的老人不能导入。
- 当前项目使用 IntelliJ 创建的 Spring Boot 4.2.0；分工 MD 中的 Spring Boot 3 需要同步更新或统一改版。
