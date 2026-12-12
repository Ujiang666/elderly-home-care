# 11 路线 B：Fork 改造 Home3D 实现 3D 平面图

> 编写：吴依鸣　日期：2026-12-12　状态：已实现，待组长确认后替换《概要设计说明书》7.2
> 本文取代 `09-平面图方案与Home3D引擎复用.md`（路线 C）。路线 C 的代码在 git 提交 `750c665` 及之前，需要对比时可 `git show 750c665:frontend/src/components/PlanCanvas.tsx`。

## 0. 一句话说明

把 Home3D（https://github.com/lohith9/Home_View ，commit `392bb92`）的前端源码整体搬进 `frontend/src/home3d/`，**在它的 store 持久化出口挂上本组的后端适配器**，让 Home3D 画的房间、墙、门窗、家具直接保存到 Spring Boot 后端；再给家具图元加上设备标识，3D 视图按设备的**实际状态**渲染（灯发光、窗帘按开合度变形、空调按模式变色），并新增“设备图层”在 2D / 3D 上叠加实时状态。

---

## 1. 三条路线对比：为什么改成 B

| 路线 | 做法（指导书 4.3） | 本组评估 |
| --- | --- | --- |
| A. iframe 嵌入 | Home3D 独立页面，postMessage 通信 | 设计数据锁在 iframe 里，设备状态叠加要来回传消息，不选 |
| **B. Fork 改造（推荐）** | 克隆源码到本组工程，改造其 store 与后端对接 | **现在采用**。拿到 Home3D 的完整 2D 编辑器 + 3D 视图 + 撤销重做；改动集中在 store 出口和几个界面组件 |
| C. 复用引擎 | 只用 `src/engine/` 纯函数，自建 UI | 第 12 周的做法：只有 2D、没有 3D；组长希望用 B 实现 3D 平面图 |

路线 B 下，Home3D 原本的三个引擎文件（约束、碰撞、依赖）**原样保留**（SHA-256 可校验），改动都在 store、页面和界面组件里，每处都标了 `[本组修改]` 注释，来源与改动清单见 `frontend/src/home3d/README.md`。

---

## 2. 需要下载和配置的东西（Windows）

### 2.1 软件（和第 12 周相同，没有新增软件）

| 软件 | 版本 | 检查命令（PowerShell） |
| --- | --- | --- |
| JDK | 21 | `java -version` |
| Node.js | **20.19 以上或 22.12 以上**（Vite 7 的要求；之前能跑起来说明已满足） | `node -v` |
| npm | 随 Node 安装 | `npm -v` |
| Maven | 3.9+（没有也行，脚本会用 `mvnw.cmd`） | `mvn -v` |
| 浏览器 | Chrome / Edge，**需开启硬件加速**（3D 用 WebGL） | 地址栏打开 `chrome://gpu`，WebGL 一行显示 Hardware accelerated |

### 2.2 新增的 npm 依赖（只在前端）

| 包 | 用途 |
| --- | --- |
| `three` | 3D 渲染引擎 |
| `@react-three/fiber` | 在 React 里写 three.js |
| `@react-three/drei` | 轨道相机、网格、接触阴影等常用组件 |
| `zustand` | Home3D 的状态管理（store） |
| `lucide-react` | Home3D 界面图标 |

已写进 `frontend/package.json` 和 `package-lock.json`，**不用手动一个个装**，执行一次 `npm install` 即可（约 300 MB，首次需几分钟）。

下载慢时先切到国内镜像（只需设置一次）：

```powershell
npm config set registry https://registry.npmmirror.com
```

### 2.3 获取代码

把新压缩包解压到一个**新文件夹**（不要直接覆盖旧文件夹，旧的 `node_modules` 混在一起容易出问题），然后用 IDEA / VS Code 打开 `elderly-home-care`。

如果用 git 管理，建议在新分支上提交本次改动：

```powershell
git checkout -b feature/home3d-route-b
git add -A
git commit -m "feat(frontend): 按指导书 4.3 路线 B fork 改造 Home3D，接入后端与设备状态 3D 渲染"
```

### 2.4 安装前端依赖

```powershell
cd frontend
npm install
cd ..
```

> `start-all.ps1` 也会检查：`node_modules` 里没有 `three` 时自动执行 `npm install`。

### 2.5 启动

```powershell
# 在 elderly-home-care 目录
./start-all.ps1 -Reset -Demo
```

脚本会依次打开“后端 8080”“设备模拟器”“前端 5173”三个窗口，并自动打开浏览器。登录：子女 `child` / `child-demo`，老人 `elder` / `elder-demo`。

只想看界面、不启动后端：把 `frontend/.env` 改成 `VITE_USE_MOCK=true` 后 `npm run dev`，数据存在浏览器里（右上角显示“本地模拟数据”）。

### 2.6 跑起来以后对照检查

1. 登录子女账号，看到深色的 Home3D 界面，平面图上有主卧、客厅两个房间和 17 件物品，设备上方有黄色 / 灰色状态标签。
2. 点“3D 视图”：能看到墙、地面、家具、空调、窗帘、灯，可以拖动旋转。
3. 回到 2D，点“主卧顶灯” → 右侧点“关（点击打开）” → 显示“执行成功”，平面图上出现黄色光晕；切到 3D、点底部“夜景”，灯亮、地面有光斑。
4. 选“客厅窗帘”，把开合度拖到 100% → 3D 中窗帘收到两侧。
5. 家具库“门窗”里把“单开门”拖到墙上 → 吸附并出现 ⛓ 标记；点“保存到后端” → 按 F5 刷新页面 → 门还在。
6. 顶部“切换到老人” → 没有家具库，不能拖家具，但能点设备控制。

### 2.7 常见问题

| 现象 | 处理 |
| --- | --- |
| 白屏，控制台报找不到 `three` / `@react-three/fiber` | 依赖没装全：`cd frontend; npm install` |
| `npm install` 很慢或卡住 | 设置 2.2 节的镜像后重试；仍失败就删掉 `frontend/node_modules` 再装 |
| 3D 视图一直“正在加载”或黑屏 | 浏览器开启硬件加速（Chrome 设置 → 系统 → 使用图形加速功能）后重启浏览器 |
| 登录提示“后端未启动或出错（HTTP 500）” | 后端没启动或报错，看“后端 8080”窗口；浏览器打开 http://127.0.0.1:8080/api/health 应返回 UP |
| 禁止运行脚本 | `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` 后再运行 |

---

## 3. 改造步骤（按指导书 4.3“走 B 路线的关键改点”逐条说明）

指导书原话：*在 store 的持久化出口挂适配器，把设计对象同步到后端；给家具对象增加设备标识，建立“图元 ↔ 设备”关联；在 3D 中按设备状态渲染效果（灯光自发光、窗帘按开合度改几何）；新增“设备图层”叠加实时状态。* 下面 3.2～3.5 分别对应这四点，3.1 和 3.6 是前后的准备与收尾。

### 3.1 第 1 步：把 Home3D 搬进工程

- 复制 `Home_View/frontend/src/` 下的 `engine/`、`store/`、`pages/`、`components/`、`index.css` 到 `frontend/src/home3d/`。
- `package.json` 加入 2.2 节的 5 个依赖。
- Home3D 是 JavaScript（`.jsx`），本项目是 TypeScript：`tsconfig.json` 加 `"allowJs": true, "checkJs": false`，两种文件可以互相引用，`npm run build` 的类型检查只检查 `.ts/.tsx`。
- 删除路线 C 的自建画布：`components/PlanCanvas.tsx`、`Toolbar.tsx`、`FurnitureLibrary.tsx`、`lib/engineBridge.ts`、`engine/home3d/`。原 `Inspector.tsx` 的设备控制部分改名 `DeviceControls.tsx`，嵌进 Home3D 的属性面板。
- `App.tsx` 改为：登录 → 渲染 Home3D 的 `Editor` 页面，右侧传入本组的三个页签（属性 / 控制、物品清单、温度关怀）。

### 3.2 第 2 步：在 store 的持久化出口挂适配器（核心）

Home3D 的所有图元都在一个 store 里（`useDesignStore.objects`），原来保存 / 读取是直接写 `localStorage`。改造方式：

1. **把出口变成可插拔**（`home3d/store/useDesignStore.js`）：

   ```js
   let persistence = localStoragePersistence;          // 默认仍是原来的 localStorage
   export const setPersistenceAdapter = (adapter) => { persistence = adapter; };

   saveDesign: async () => {
     const ok = await persistence.save(get().objects);
     if (ok && persistence.reloadAfterSave) await get().loadDesign();   // 以服务器数据为准
     return ok;
   },
   loadDesign: async () => { const objects = await persistence.load(); set({ objects, ... }); },
   ```

2. **写后端适配器**（`bridge/persistence.ts` 的 `backendPersistence`），启动时 `installBackendPersistence()` 挂上去：

   ```
   保存：Home3D objects ──designAdapter.objectsToLayout──▶ 整屋 Layout ──validateLayout（保存前校验）
                         ──api.saveHouse──▶ 按房间：版本检查 → POST /rooms → PUT /rooms/{id}/layout → 家具 DELETE/PUT/POST
   读取：GET /rooms、/furniture-types、/device-types、/devices、/rooms/{id}/furniture
                         ──api.loadHouse──▶ 整屋 Layout ──designAdapter.layoutToObjects──▶ Home3D objects
   ```

   第 12 周写好的 `api/adapter.ts`、`api/client.ts`（整屋 ⇄ 按房间、版本冲突检测、逐条增删改）**原样复用**，只新增了门窗字段。新写的 `bridge/designAdapter.ts` 只做“图元形状”的转换：

   | Home3D 图元 | 本项目 Layout | 后端 |
   | --- | --- | --- |
   | `{type:'room', x,y(中心), width,height}`（本组新增类型） | `Room`（左上角 x,y,w,h） | `rooms` 表 + `layout_json.origin` |
   | `{type:'wall', start:[x,y], end:[x,y], thickness}` | `Wall`（x1,y1,x2,y2） | `layout_json.walls`（房间内局部坐标） |
   | `{type:'door'/'window', x,y, width,height, depth, elevation, rotation, attachedTo}` | `Opening`（本组新增） | `layout_json.doors / windows`（见第 5 节） |
   | `{type:'furniture'/'device', typeId, x,y, width,height, rotation, deviceId}` | `FurnitureItem` | `furniture` 表（房间内左上角） |

3. **“有未保存修改”**：订阅 store，`objects` 变了就标脏；加载 / 保存时不算。

### 3.3 第 3 步：给家具对象加设备标识，建立“图元 ↔ 设备”关联

- 图元新增字段：`typeId`（后端家具类型代码）、`deviceType`（关联的设备类型）、`deviceId`（关联的设备实例）。有 `deviceType` 的图元 `type` 为 `'device'`，与纯家具区分（碰撞、3D 模型、设备图层都按这个判断）。
- **自动关联**：从家具库把空调 / 灯 / 窗帘 / 传感器拖进房间时，自动关联“同房间、同类型、还没有图元”的设备（`bridge/geometry.ts` 的 `freeDevice`）。
- **手动关联**：属性面板“关联设备”下拉框，可换成本房间其他空闲的同类设备或解除关联。
- **保存**：后端 `PUT /furniture/{id}` 不允许改 `deviceId`，所以关联变了的图元按“删旧建新”保存（`api/client.ts` 的 `saveHouse`）。保存前校验“一台设备只能关联一个图元”。
- 删除设备图元不删除设备实例，可以重新布放。

### 3.4 第 4 步：3D 中按设备状态渲染效果

设备的**实际状态**来自后端（每 3 秒轮询 `GET /devices`，存在 `bridge/useHouseStore.ts`，不写进设计对象、不进撤销历史）。`bridge/deviceVisual.ts` 把状态换算成展示参数，`Canvas3D.jsx` 新增 4 个模型：

| 设备 | 3D 效果 | 依据的实际状态 |
| --- | --- | --- |
| 灯 `Light3D` | 灯罩自发光（`emissiveIntensity` 随亮度）+ 点光源 + 地面光斑（半径、透明度随亮度）；名称含“床头 / 台灯”的画成台灯 | `power`、`brightness` |
| 窗帘 `Curtain3D` | 两片布的宽度 = 半宽 ×（1 − 0.85 × 开合度），**每次开合度变化重新生成平面几何的顶点**，收得越拢褶皱越深 | `position` |
| 空调 `AC3D` | 开机时出风口按模式着色（制冷蓝 / 制热橙 / 自动绿），下方有闪动的气流面 | `power`、`mode` |
| 传感器 `Sensor3D` | 在线绿灯、离线红灯 | `online` |

离线设备整体变灰。底部“夜景”调暗环境光，方便演示灯光。另外去掉了 Home3D 原来的 `<Environment preset="city" />`：它要从境外 CDN 下载 HDR 贴图，网络不通时整个 3D 视图会空白。

### 3.5 第 5 步：新增“设备图层”叠加实时状态

- **2D**（`Canvas2D.jsx`）：设备上方显示“名称：状态”徽标（开 · 80% / 制冷 24℃ / 开合 45% / 21.3℃ · 45% / 离线 / 未关联设备），颜色区分开、关、离线；灯亮时在平面图上画光晕；没有关联设备的图元为橙色虚线框。
- **3D**（`Canvas3D.jsx`）：同样的标签 + 房间名与当前温湿度。标签是画布外的普通 DOM，每帧把 3D 坐标投影到屏幕更新位置（`LabelProjector`）。没用 drei 的 `<Html>`，因为它给每个标签建一个 React 根，切换 2D / 3D 时 React 19 会报警告。
- 底部“设备图层”按钮开关。

### 3.6 第 6 步：接入本项目已有的业务规则

| 规则（需求规格 / 后端约束） | 在 Home3D 里的落点 |
| --- | --- |
| 后端按房间存数据 | 新增 `room` 图元和“画房间”工具（拖矩形 → 命名 → 自动生成四面外墙）；已保存的房间 `locked`，不能删除（后端没有删除房间接口） |
| 主网格 0.5 m，Alt 切 10 cm；端点捕捉 15 cm；旋转 15° | `Canvas2D.jsx` 顶部 `GRID = 50`、`FINE_GRID = 10`；端点捕捉、15° 取整用 Home3D 原引擎；设备默认 10 cm 网格（贴墙 / 吸顶需要更细） |
| 墙必须完整落在一个房间内 | 画墙第二次点击时检查，不满足就提示并取消 |
| 只有落地家具参与碰撞避让 | 碰撞引擎的障碍物只传墙和 `furniture`，设备与门窗不参与 |
| 保存前校验（超出房间、跨房间设备等） | 沿用 `validateLayout`，新增“门窗中心必须在房间内”“设备不能重复关联” |
| 老人只能查看与控制 | `useUIStore.readOnly`：不显示家具库，不能拖动 / 删除 / 画图，只能点选设备控制 |
| 门窗 | Home3D 原有的门窗吸附墙体与依赖引擎直接可用；本组让门窗吸附时转成与墙平行，并保存到 `layout_json` |

---

## 4. 文件变动清单（相对提交 `750c665`）

| 类别 | 文件 |
| --- | --- |
| 新增：fork 来的 Home3D | `frontend/src/home3d/**`（engine 3 个文件原样，其余按 `home3d/README.md` 修改） |
| 新增：本组的桥接层 | `frontend/src/bridge/persistence.ts`、`designAdapter.ts`、`useHouseStore.ts`、`deviceVisual.ts`、`geometry.ts`、`presets.ts` |
| 修改 | `frontend/src/App.tsx`（重写）、`main.tsx`、`styles.css`（改为深色、限定在 `.ehc` 内）、`types.ts`（新增 `Opening`）、`api/adapter.ts`（门窗读写、墙 ID 加房间前缀、新校验）、`api/client.ts`（关联变化删旧建新、HTTP 500 提示）、`components/DeviceControls.tsx`（由 `Inspector.tsx` 改名精简）、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`index.html` |
| 删除（路线 C） | `components/PlanCanvas.tsx`、`Toolbar.tsx`、`FurnitureLibrary.tsx`、`lib/engineBridge.ts`、`engine/home3d/*` |
| 脚本与文档 | `start-all.ps1`、`start.sh`（缺 3D 依赖时自动 `npm install`）；`README.md`、`frontend/README.md`、`docs/05`、`docs/07`、`docs/09`、`docs/README.md`、本文 |

后端、模拟器、数据库脚本**没有改动**。

---

## 5. 数据格式变化（接口契约增量，已同步到 docs/05 第 3.1 节）

后端 `LayoutValidator` 只校验 `walls / doors / windows` 的基本字段，其余字段原样保存，所以**后端不用改**。

**门窗**：之前是空数组，现在每项为

```json
{ "id": "new-mj3k2a…", "x": 155, "y": 594, "width": 90, "height": 6,
  "cx": 200, "cy": 600, "w": 90, "h": 12, "rotation": 0, "depth": 210, "elevation": 0,
  "name": "单开门", "attachedTo": "1-p2" }
```

- `x / y / width / height`：给后端校验的外接矩形（房间内局部坐标、整数、裁剪在房间画布内）。门窗骑在外墙上，外接矩形有一半在房间外，所以要裁剪。
- `cx / cy / w / h / rotation`：前端还原用的真实中心、尺寸、角度；`depth`：3D 高度；`elevation`：离地高度；`attachedTo`：吸附的墙 ID。
- 门窗按**中心点所在房间**保存；在两房间共用墙上时存在第一个包含它的房间。

**墙体 ID**：种子数据里两个房间的外墙都叫 `p0～p3`，Home3D 按 ID 选中和修改图元，重复会出错。读取时加房间前缀（`1-p0`、`2-p0`），已带前缀的不再加，保存再读取 ID 不变。

---

## 6. 测试情况

| 测试 | 方式 | 结果 |
| --- | --- | --- |
| 类型检查与打包 | `npm run build`（tsc + vite） | 通过；主包 351 kB，3D 视图单独 949 kB、切到 3D 时才加载 |
| 端到端交互（35 项） | Playwright + Chrome，前端 mock 模式（`mockBackend.ts` 复刻后端规则） | 35/35 通过：加载后 ID 唯一；灯开关与亮度、空调模式、窗帘开合度命令回报后实际状态改变；2D 徽标与光晕；3D 标签投影；门吸附水平墙、窗吸附竖墙并转 90°；拖床吸附网格 / 对齐线；R 旋转与 Ctrl+Z 撤销；解除 / 重新关联设备（删旧建新）；画房间；保存 → 刷新页面后门窗、床位置、新房间、关联关系全部恢复；家具拖出房间时保存被拒并列出问题；老人视图不能拖动但能控制；控制台无报错 |
| 门窗 JSON 与后端一致 | 用后端原文件 `LayoutValidator.java` 单独编译，校验前端生成的各房间 `layout_json`（含角上的门、共用墙上的门、旋转 45° 的窗） | 全部通过 |
| 连真实后端 + 模拟器 | **未在编写环境中运行**（下载 Maven 依赖受限） | 请按 2.6 节清单在本机跑一遍，结果填进 `06-测试报告` |

---

## 7. 已知限制

- 门窗在 3D 里是贴在墙上的面板，墙上没有挖洞。
- 家具 / 设备的 3D 高度、颜色按类型给定，不保存到后端（后端家具表没有这些字段）；门窗的高度、离地高度保存在 `layout_json` 里。
- 房间创建后不能移动、改尺寸、删除（后端没有对应接口）。
- 设备多时标签会互相遮挡，可用底部“设备图层”关掉。
- Home3D 原有的价格、币种、Vastu、楼层、AI Suggest 与本课题无关，已去掉。

---

## 8. 需要组长确认 / 修改的文档

1. **确认改为路线 B**，并把下面文字替换进《概要设计说明书》。
2. 技术栈表“平面图”一行改为：

   > 平面图 ｜ Home3D（React 19 + Vite + three.js + react-three-fiber + Zustand），按指导书 4.3 路线 B fork 改造 ｜ 2D 平面图与 3D 视图同源同步；store 持久化出口接入后端；设备状态驱动 3D 效果与设备图层。

3. **7.2 节**整节替换为：

   > **7.2 平面图方案：Fork 改造 Home3D（指导书 4.3 路线 B）**
   >
   > 本组按课程设计指导书 4.3 推荐的路线 B，将 Home3D（https://github.com/lohith9/Home_View ，commit 392bb92）前端源码复制到 `frontend/src/home3d/` 并改造。Home3D 以单一设计数据（Zustand store）同时投影出 2D 平面图与 3D 视图，两者天然同步；其约束引擎（墙端点角点吸附、对齐、门窗吸附墙体、15° 取整）、碰撞引擎（AABB 重叠检测与推出）、依赖引擎（墙体移动带动门窗）原样保留。
   >
   > 改造要点：（1）在 store 的持久化出口挂接本组编写的后端适配器，保存时把设计对象转换为整屋布局，经保存前校验与布局版本检查后，按房间写入 `rooms.layout_json`（墙体、门窗、房间位置、版本号）与 `furniture` 表，读取时反向转换；（2）家具图元增加设备标识，建立“图元 ↔ 设备”关联，布放设备类图元时自动关联同房间空闲设备，也可手动更换；（3）3D 视图按设备实际状态渲染：灯按亮度自发光并照亮地面，窗帘按开合度重新生成几何，空调按开关与模式着色；（4）新增设备图层，在 2D 与 3D 上叠加设备实时状态与房间温湿度。设备状态以服务端为准，前端每 3 秒刷新，只做投影与缓存。
   >
   > 编辑器以厘米为单位，主网格 0.5 m（按住 Alt 切换 10 cm），端点捕捉 15 cm，旋转步长 15°；老人账号只读，只能点选设备控制。该仓库未附许可证文件，本组按指导书指定的路线 B 使用，并在代码目录说明文件、本文档与致谢中注明来源及改动。

4. **致谢 / 参考资料**改为：

   > Home3D（lohith9/Home_View，commit 392bb92）：按课程设计指导书 4.3 路线 B fork 改造其前端（编辑器、store、2D / 3D 视图），约束、碰撞、依赖三个引擎文件原样使用。

5. `docs/10` 第 1 节第 1 项的结论可写：改为路线 B，见 `docs/11`。

**可直接发给组长的消息：**

> 组长，平面图已按你的意思改成指导书 4.3 的路线 B：把 Home3D 前端整体 fork 进 `frontend/src/home3d/`，在它 store 的保存出口挂了后端适配器，房间、墙、门窗、家具都存到我们的后端；设备图元带设备 ID，3D 里灯会按亮度发光、窗帘按开合度收拢、空调按模式变色，还加了 2D / 3D 的设备图层。后端接口没改（门窗存进 layout_json 的 doors / windows 数组，LayoutValidator 校验通过）。说明和概要设计 7.2 的替换文字在 `docs/11`。拉代码后前端要重新 `npm install`（新增 three 等 3D 库）。
