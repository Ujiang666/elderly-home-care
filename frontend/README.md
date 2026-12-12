# 前端（吴依鸣 · D 模块，E 模块入口）

React 19 + Vite 7 + TypeScript 5.9。平面图界面为本组自建的 Canvas 2D 编辑器；墙体端点吸附和家具碰撞避让复用 Home3D 的引擎纯函数（指导书 4.3 路线 C，来源与校验值见 `src/engine/home3d/README.md` 和 `docs/09-平面图方案与Home3D引擎复用.md`）。

## 启动

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173
npm run build    # 先 tsc --noEmit 类型检查，再打包到 dist/
```

依赖版本：react / react-dom ^19.2，vite ^7.1，@vitejs/plugin-react ^5.1，typescript ^5.9。Node.js 18 以上。

## 两种数据模式

复制 `.env.example` 为 `.env`：

| `VITE_USE_MOCK` | 数据来源 | 用途 |
| --- | --- | --- |
| `false` | 真实后端 `/api`，Vite 代理到 `http://127.0.0.1:8080` | 联调、验收 |
| `true`（默认） | 浏览器内 `MockBackend`（按后端源码复刻的同一套规则），数据存 localStorage | 后端没起时演示界面 |

mock 模式自动以子女身份登录，工具栏有“重置演示数据”；温湿度由页面内代替模拟器生成。

## 功能对照

| 需求 | 实现 |
| --- | --- |
| F2 家具库 | 类型来自 `GET /furniture-types` + `GET /device-types`；6 个分类；每种类型一张 SVG 示意图（新类型自动用分类示意图）；默认尺寸；能力摘要；可拖放到平面图 |
| F3 平面图 | 画房间（拖矩形）、画墙（房间内）、选中墙体删除；家具拖放、移动、旋转（R 15° / Shift+R 90°）、删除、属性编辑；主网格 0.5 m，按住 Alt 10 cm；角点吸附 15 cm 与对齐引导线（Home3D constraintEngine）；落位碰撞避让（Home3D collisionEngine） |
| F3 保存恢复 | 保存前校验（超出房间轮廓 / 坐标越界 / 房间重叠 / 墙不在房间内 / 设备跨房间）；版本冲突检测；按房间写布局 + 家具逐条增删改；保存后从后端重读 |
| F1 物品清单 | 按房间、类别筛选，关键字搜索；点行定位；行内删除；导出 CSV / JSON（按当前筛选）；导入逐行校验、错误行显示行号与原因并跳过 |
| F4（入口） | 能力定义自动生成控件；命令显示 发送中 → 执行中 → 成功 / 失败 / 超时；显示以模拟器实际回报为准；离线禁用 |
| 温度关怀 | 主卧 / 客厅分别读取 `GET /rooms/{id}/samples/latest`，空调实际状态与手动设定值 |
| 角色 | 子女：全部配置功能；老人：温度关怀 + 点选设备控制，无建图入口（权限以后端为准） |
| 性能自测 | `?fps=1` 显示帧率；`?perf=50` 临时生成 50 件家具测拖拽帧率（不要保存） |

## 目录

```
src/
├── api/
│   ├── client.ts        统一请求（Basic 认证、错误处理、mock 开关）与业务接口：loadHouse / saveHouse / sendCommand …
│   ├── adapter.ts       整屋模型 ⇄ 后端按房间存储模型的换算与保存前校验（纯函数）
│   └── mockBackend.ts   内存版后端（mock 模式用），规则与 feature/backend-core 一致
├── components/          Toolbar / FurnitureLibrary / PlanCanvas / Inspector / ItemList / TemperatureCare / Dialogs
├── data/catalog.ts      分类、能力中文名、示意图
├── engine/home3d/       复用的 Home3D 引擎（原样复制的 2 个 .js + 本组写的类型声明与来源说明）
├── lib/engineBridge.ts  本项目布局 ⇄ Home3D 引擎数据结构的桥接
├── lib/importExport.ts  CSV 解析、导入逐行校验、导出
├── types.ts             前端数据模型
└── App.tsx              页面编排与状态
```

## 与后端的约定

见 `docs/05-接口契约.md`。最关键的三条：

1. 1 个画布单位 = 1 cm；前端家具 `x/y` 是整屋坐标的**中心点**，后端是房间内**左上角**，换算在 `adapter.ts`。
2. 房间在整屋中的位置 `origin` 和布局版本 `layoutVersion` 存在各房间的 `layout_json` 里。
3. 命令提交后轮询 `GET /commands/{requestId}` 直到结束，界面只显示实际回报值。

## 已知限制

- 门窗暂未绘制（`doors` / `windows` 为空数组）。
- 历史曲线、手动接管开关、一键场景、自动温控属于第 13～14 周。
- 保存跨多个接口，后端没有整屋事务；中途失败会提示刷新核对。
