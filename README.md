# 居家温度关怀系统

## 项目简介

面向独居老人的智能家居课程设计。系统通过模拟传感器采集温湿度和活动数据，按房间自动调节空调，并提供夜间照明和异常提醒。用户可在 2D 平面图和 3D 视图中布置家具、控制设备，一键切换回家、离家和睡眠场景。

## 技术栈

- 前端使用 React、TypeScript 和 Three.js
- 后端使用 Java 和 Spring Boot，支持 H2 和 MySQL 8
- 设备模拟器使用 Node.js

## 目录结构

```text
frontend/       网页界面与户型编辑
backend/        设备控制、场景与温控策略
simulator/      设备与环境模拟
sql/            数据库初始化脚本
start-all.ps1   Windows 启动脚本
start.sh        Linux 和 macOS 启动脚本
```

## 运行方式

准备 JDK 21、Node.js 22.12 或更高版本及 npm。首次运行需联网下载依赖。

**Windows** 在 IDEA 的项目根目录打开终端，执行

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start-all.ps1
```

启动脚本优先使用已保存的本机 MySQL 配置，未配置时自动使用 H2。新电脑可直接运行，无需安装 MySQL。详见 [MySQL 配置说明](sql/README.md)。

**Linux / macOS** 安装 Bash、curl 和 Maven 后，在项目根目录执行 `bash ./start.sh`。

打开 [系统首页](http://localhost:5173) 或 [模拟器控制台](http://127.0.0.1:5180)。在启动终端按 **Ctrl+C** 停止本次启动的服务。

## 演示账号

| 身份 | 账号 | 密码 |
| --- | --- | --- |
| 老人 | elder | elder-demo |
| 家庭管理员 | child | child-demo |

管理员若只看到关怀摘要，请先用老人账号在「家庭管理」中授权查看明细。需要空白户型时，注册新家庭即可。
