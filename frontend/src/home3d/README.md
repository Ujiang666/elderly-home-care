# Home3D（fork 改造，课程设计指导书 4.3 路线 B）

| 项目 | 内容 |
| --- | --- |
| 来源仓库 | https://github.com/lohith9/Home_View （课程设计指导书第四章指定的 Home3D 仓库） |
| 版本 | commit `392bb92cbb5cf13a673795193aadb5e9c62b5bfe`（2026-07-12），取 `frontend/src/` 下的 engine、store、pages、components 与 `index.css` |
| 依据 | 指导书 4.3 路线 B（推荐）：“克隆源码到本组工程，改造其 store 与后端对接” |
| 许可证 | 该仓库未附 LICENSE 文件；本组按指导书指定的路线 B 使用，在本文件、`docs/11`、《概要设计说明书》7.2 与致谢中注明来源与改动 |
| 说明文档 | `docs/11-路线B-Fork改造Home3D实现3D平面图.md` |

凡本组修改过的位置，代码里都标了 `[本组修改]` 或 `[本组修改·路线B]` 注释。

## 文件清单

| 文件 | 原仓库 SHA-256（前 12 位） | 状态 | 本组改动 |
| --- | --- | --- | --- |
| `engine/constraintEngine.js` | `523cbb49ffa9` | **原样** | 无（约束：墙端点角点吸附、对齐、门窗吸附墙体、15° 取整） |
| `engine/collisionEngine.js` | `1c7c8f128d09` | **原样** | 无（AABB 碰撞检测与推出） |
| `engine/dependencyEngine.js` | `dd5d0906eb83` | **原样** | 无（墙体移动时门窗跟随） |
| `store/useDesignStore.js` | `bed8dce2ddaf` | 修改 | 持久化出口可插拔（`setPersistenceAdapter`），默认仍是 localStorage，运行时换成后端适配器；新对象 ID 加 `new-` 前缀；`locked` 图元（已保存的房间）不能删除 / 复制；复制设备图元时不复制设备关联 |
| `store/useUIStore.js` | `8816dc034893` | 修改 | 去掉 Vastu、楼层、英制；新增 `readOnly`（老人视图）、画房间工具、设备图层、夜景、`fitRequest` |
| `pages/Editor.jsx` | `32a9c1543372` | 修改 | 放下图元时按本项目规则：必须在房间内、落地家具碰撞避让、设备自动关联、门窗吸附并转成与墙平行；右侧面板可由 App 传入；R / Shift+R / Ctrl+S 快捷键；3D 视图按需加载 |
| `components/canvas/Canvas2D.jsx` | `b6129acdeb1f` | 修改 | 0.5 m 网格（Alt 10 cm）；房间图层与画房间工具；墙必须在房间内；只有落地家具参与碰撞；设备图层徽标、灯光光晕、设备示意图；老人视图只读；中文提示 |
| `components/canvas/Canvas3D.jsx` | `03832548584e` | 修改 | 新增灯 / 窗帘 / 空调 / 传感器 3D 模型并按设备实际状态渲染；房间地面；设备图层标签（DOM 投影）；夜景；相机自动对准；去掉需要境外 CDN 的 `<Environment preset>` |
| `components/layout/Sidebar.jsx` | `2bdd0a8059b8` | 修改 | 目录改为后端家具类型（结构 / 门窗 / 家具 / 设备），去掉价格 |
| `components/layout/PropertiesPanel.jsx` | `9d83b5703b43` | 大幅修改 | 中文；去掉价格、材质；新增所在房间、关联设备、设备控制区 |
| `components/layout/TopBar.jsx` | `943aec053481` | 大幅修改 | 保存 / 刷新走后端；导入导出物品清单；角色切换与状态徽标；去掉价格、AI Suggest |
| `components/layout/BottomBar.jsx` | `afc443c0db08` | 修改 | 去掉 Vastu、楼层、单位；新增设备图层、夜景开关 |
| `index.css` | `741eb0df2650` | 修改 | 去掉 Google Fonts 外链、改用系统中文字体；调亮次要文字；追加 3D 标签与右侧页签样式 |

没有带过来的文件：`App.jsx`、`main.jsx`（由本项目的 `App.tsx`、`main.tsx` 代替）、`hooks/useDrag.js` 与 `store/useSceneStore.js`（原仓库中未被使用）、`App.css`、演示图片、Playwright 测试。

校验原样文件：`sha256sum engine/*.js`（Windows：`Get-FileHash engine\*.js`），结果应与上表前 12 位一致。

## 与本项目其他代码的关系

```
src/home3d/            ← 本目录：fork 来的编辑器（2D + 3D + 约束 / 碰撞 / 依赖引擎）
src/bridge/            ← 本组新写的“桥”：
  persistence.ts         挂在 useDesignStore 持久化出口上的后端适配器；登录、加载、保存、轮询、下发命令
  designAdapter.ts       Home3D 图元 ⇄ 本项目整屋布局（Layout）
  useHouseStore.ts       设备实际状态、类型目录、保存状态等业务状态（服务端为准，不进撤销历史）
  deviceVisual.ts        设备状态 → 2D / 3D 展示参数
  geometry.ts            房间、墙体归属、设备自动关联等规则
  presets.ts             后端类型代码 → 3D 模型、高度、颜色
src/api/               ← 原有：整屋布局 ⇄ 后端按房间存储的接口（adapter.ts / client.ts / mockBackend.ts）
```
