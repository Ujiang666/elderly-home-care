# 独居老人居家温度关怀系统

当前仓库先实现后端与模拟器对接接口。前端和设备模拟器由另一位组员在本仓库后续加入。

## 运行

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

## 接口约定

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

## 当前待联调项

- 当前家庭与演示账号已保存在数据库中，仍采用 HTTP Basic；尚未实现密码修改和网页登录流程。
- 模拟器由组员实现；当前提供命令轮询、领取和回报接口，需与组员联调执行结果。
- 温控自动策略、滞回、场景和 E1/E4 属于下一迭代；目前只预留独立查询入口。
- 平面图 JSON 的墙体/门窗坐标细节须在与 Home3D 适配时进一步固定。
- CSV 与 JSON 导入都只新增物品，不覆盖已有 ID；无可写权限的老人不能导入。
- 当前项目使用 IntelliJ 创建的 Spring Boot 4.2.0；分工 MD 中的 Spring Boot 3 需要同步更新或统一改版。
