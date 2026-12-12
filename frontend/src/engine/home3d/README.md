# 复用的 Home3D 引擎（课程设计指导书 4.3 路线 C）

| 项目 | 内容 |
| --- | --- |
| 来源仓库 | https://github.com/lohith9/Home_View （课程设计指导书第四章指定的 Home3D 仓库） |
| 复用依据 | 《2026 智能家居系统-课程设计指导书》4.3 路线 C：“只用其 src/engine/ 纯函数与数据结构，自建 UI” |
| 版本 | commit `392bb92cbb5cf13a673795193aadb5e9c62b5bfe`（2026-07-12）；两个文件最后一次修改于 commit `364c665cffe0d8d3893d79c2309ed827f7b8c0e4` |
| 许可证 | 该仓库未附 LICENSE 文件；本组按指导书路线 C 复用，并在此及《概要设计说明书》7.2、致谢中注明来源 |

## 复用的文件（原样复制，未做任何修改）

| 文件 | 原路径 | SHA-256 | 本项目用到的函数 |
| --- | --- | --- | --- |
| `constraintEngine.js` | `frontend/src/engine/constraintEngine.js` | `523cbb49ffa955f6de4d2936b073ed2247575a6687c871416879ce015efaf43e` | `resolveWallEndpoint`（墙/房间端点：角点吸附 → 网格 + 与其他墙对齐，返回引导线；只传入墙体）、`constrainAngle`（旋转角取整到 15°） |
| `collisionEngine.js` | `frontend/src/engine/collisionEngine.js` | `1c7c8f128d096663dd76aae8dd76dc8a7c629d50adc171d60417c2c9ee2b3dbc` | `checkCollision`（AABB 重叠检测与最小位移推出） |

校验：`sha256sum *.js`（Windows：`Get-FileHash *.js`）应与上表一致，证明未改动。

## 本组编写的部分

- `*.d.ts`、`types.ts`：类型声明（原文件为 JavaScript）。
- `../../lib/engineBridge.ts`：把本项目的整屋布局（厘米、中心点坐标、可 15° 旋转）转换成引擎的对象结构，并决定哪些图元参与碰撞（只有落地家具；灯、空调、窗帘、传感器等设备类不参与，因为吸顶灯本就在床的上方、空调窗帘本就贴墙）。
- 引擎中的阈值（角点吸附 15、边缘对齐 12）在本项目按厘米解释。

## 未复用的部分

- `dependencyEngine.js`（墙体移动带动门窗）：本期没有门窗与墙体移动，未复制。
- Home3D 的全部 UI、store、3D 视图、页面代码：未复制。平面图界面（`components/PlanCanvas.tsx` 等）为本组自建。
