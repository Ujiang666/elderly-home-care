# sql/

| 文件 | 说明 |
| --- | --- |
| `01-create-database.sql` | MySQL 8 建库、建应用账号（执行一次） |
| 表结构 | 由后端维护：`backend/src/main/resources/schema-mysql.sql`（MySQL）、`schema.sql`（H2），启动时自动执行 |
| 演示数据 | 后端首次启动自动写入房间、账号与 13 台设备；家具与平面图演示数据用 `node simulator/scripts/seed-demo.mjs` 通过接口写入 |

使用 MySQL 时设置环境变量后启动后端（PowerShell）：

```powershell
$env:DB_URL="jdbc:mysql://127.0.0.1:3306/elderly_home_care?useUnicode=true&characterEncoding=utf8&serverTimezone=Asia/Shanghai"
$env:DB_USER="ehc"
$env:DB_PASSWORD="change-me"
./start-all.ps1 -Database mysql
```

也可以用 `docker compose up -d mysql` 启动一个已建好库的 MySQL（见根目录 `docker-compose.yml`）。
