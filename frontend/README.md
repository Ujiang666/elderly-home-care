# 前端（吴依鸣 · D 模块，E 模块入口）

React 19 + Vite 7。平面图编辑器为 **fork 改造的 Home3D**（课程设计指导书 4.3 路线 B）：2D 平面图与 3D 视图读同一份设计数据，store 的持久化出口接入本组后端；three.js + @react-three/fiber 渲染 3D，Zustand 管理状态。本组原有代码为 TypeScript，fork 来的 Home3D 为 JavaScript（`tsconfig` 开启 `allowJs`）。改造说明见 `docs/11-路线B-Fork改造Home3D实现3D平面图.md`，来源与改动清单见 `src/home3d/README.md`。

## 启动

```bash
cd frontend
npm install      # 路线 B 新增 three / @react-three/fiber / @react-three/drei / zustand / lucide-react，已装过的也要再执行一次
npm run dev      # http://localhost:5173
npm run build    # 先 tsc --noEmit 类型检查，再打包到 dist/（3D 视图单独分包，切到 3D 时才加载）
```

Node.js 20.19+ 或 22.12+；浏览器需开启硬件加速（WebGL）。下载慢时：`npm config set registry https://registry.npmmirror.com`。

## 两种数据模式

复制 `.env.example` 为 `.env`：

| `VITE_USE_MOCK` | 数据来源 | 用途 |
| --- | --- | --- |
| `false` | 真实后端 `/api`，Vite 代理到 `http://127.0.0.1:8080` | 联调、验收 |
| `true`（默认） | 浏览器内 `MockBackend`（按后端源码复刻的同一套规则），数据存 localStorage | 后端没起时演示界面 |

mock 模式自动以子女身份登录；温湿度由页面内代替模拟器生成，命令立即执行成功。

## 功能对照

| 需求 | 实现 |
| --- | --- |
| F2 家具库 | 左侧四个分类：结构（画房间、画墙）、门窗（Home3D 目录）、家具与设备（来自 `GET /furniture-types` + `/device-types`，新类型自动出现）；示意图、默认尺寸、能力摘要、未布放设备台数；拖放到平面图 |
| F3 平面图（2D） | Home3D 编辑器：画房间（自动生成四面外墙）、画墙（端点 15 cm 角点吸附 + 对齐引导线，两端须在同一房间）、家具拖放 / 移动 / 改尺寸 / 旋转（R 15°、Shift+R 90°）/ 复制 / 删除；主网格 0.5 m，按住 Alt 10 cm；落地家具碰撞避让；门窗吸附墙体并随墙移动；多选；撤销重做；测量 |
| F3 平面图（3D） | 墙、房间地面、家具、门窗、设备模型；轨道相机；子女可在 3D 中拖动家具；夜景 |
| F3 保存恢复 | 保存前校验（超出房间轮廓 / 坐标越界 / 房间重叠 / 墙不在房间内 / 设备跨房间或重复关联 / 门窗不在房间内）；版本冲突检测；按房间写布局（含门窗）+ 家具逐条增删改；保存后从后端重读 |
| 图元 ↔ 设备 | 布放设备类图元时自动关联同房间空闲设备；属性面板可更换或解除关联 |
| 设备状态可视化 | 2D：设备图层徽标、灯光光晕；3D：灯自发光 + 地面光斑（随亮度）、窗帘按开合度改几何、空调按模式着色与气流、传感器在线灯、离线变灰；房间温湿度标签 |
| F1 物品清单 | 按房间、类别筛选，关键字搜索；点行在平面图上选中；行内删除；导出 CSV / JSON（按当前筛选）；导入逐行校验、错误行显示行号与原因并跳过 |
| F4（入口） | 能力定义自动生成控件；命令显示 发送中 → 执行中 → 成功 / 失败 / 超时；显示以模拟器实际回报为准；离线禁用 |
| 温度关怀 | 主卧 / 客厅分别读取 `GET /rooms/{id}/samples/latest`，空调实际状态与手动设定值 |
| 角色 | 子女：全部配置功能；老人：只读平面图（2D / 3D），点选设备控制 + 温度关怀 |

## 目录

```
src/
├── home3d/              fork 自 Home3D（路线 B），改动见该目录 README.md
│   ├── engine/          约束 / 碰撞 / 依赖引擎（原样）
│   ├── store/           useDesignStore（图元、选择、撤销；持久化出口可插拔）、useUIStore（工具、视图、只读、图层）
│   ├── pages/Editor.jsx 编辑器页面：放置规则、快捷键
│   ├── components/      canvas/Canvas2D.jsx、Canvas3D.jsx；layout/TopBar、Sidebar、PropertiesPanel、BottomBar
│   └── index.css        Home3D 深色主题
├── bridge/              本组编写的桥接层
│   ├── persistence.ts   后端持久化适配器（挂到 useDesignStore）+ 登录 / 加载 / 保存 / 轮询 / 命令 / 导出
│   ├── designAdapter.ts Home3D 图元 ⇄ 整屋布局 Layout
│   ├── useHouseStore.ts 设备实际状态、类型目录、保存状态、对话框（服务端为准，不进撤销历史）
│   ├── deviceVisual.ts  设备状态 → 2D / 3D 展示参数
│   ├── geometry.ts      房间、墙体归属、设备关联规则
│   └── presets.ts       类型代码 → 3D 模型、高度、颜色；门窗目录
├── api/
│   ├── client.ts        统一请求（Basic 认证、错误处理、mock 开关）与业务接口：loadHouse / saveHouse / sendCommand …
│   ├── adapter.ts       整屋模型 ⇄ 后端按房间存储模型的换算（含门窗）与保存前校验（纯函数）
│   └── mockBackend.ts   内存版后端（mock 模式用），规则与 feature/backend-core 一致
├── components/          DeviceControls（设备控制区）、ItemList、TemperatureCare、Dialogs（登录 / 导入 / 新建房间 / 保存问题）
├── data/catalog.ts      分类、能力中文名、示意图
├── lib/importExport.ts  CSV 解析、导入逐行校验、导出
├── types.ts             前端数据模型
├── styles.css           本组组件样式（限定在 .ehc 内，深色）
└── App.tsx              登录、挂后端适配器、定时刷新、右侧页签、对话框
```

## 与后端的约定

见 `docs/05-接口契约.md`。最关键的四条：

1. 1 个画布单位 = 1 cm；前端家具 `x/y` 是整屋坐标的**中心点**，后端是房间内**左上角**，换算在 `api/adapter.ts`。
2. 房间在整屋中的位置 `origin`、布局版本 `layoutVersion`、门窗 `doors / windows` 存在各房间的 `layout_json` 里。
3. 命令提交后轮询 `GET /commands/{requestId}` 直到结束，界面只显示实际回报值。
4. 后端 `PUT /furniture/{id}` 不能改房间和关联设备：换房间或换关联的图元按“删旧建新”保存。

## 已知限制

- 门窗在 3D 中贴在墙面上，墙体不开洞。
- 家具 / 设备的 3D 高度与颜色按类型给定，不保存到后端；房间创建后不能移动、改尺寸、删除（后端无对应接口）。
- 历史曲线、手动接管开关、一键场景、自动温控属于第 13～14 周。
- 保存跨多个接口，后端没有整屋事务；中途失败会提示刷新核对。
