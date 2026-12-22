# sql/

## 多家庭数据库

MySQL 模式下，主库保存演示家庭和家庭目录。新注册的家庭使用同一服务器上的独立库，库名由 ehchome 和随机标识组成。请为本项目保留这个前缀，备份时同时备份主库和所有家庭库。切换数据库不会迁移 H2 中的账号和数据。

- 本机首次安装执行 01-create-database.sql，先替换示例密码。
- 已有本机应用账号 ehc@localhost 时，管理员只需执行 02-family-grants.sql。自定义账号请先替换授权对象。使用 MySQL 8 默认数据库名通配授权，需关闭 partial_revokes 才能按前缀匹配。
- Docker 首次初始化会运行 init-families.sh。已有数据卷不会重跑初始化，请按 02-family-grants.sql 给实际容器账号授权，默认是 ehc@%。
- 家庭注册后若启动失败，可能留下未关联的独立库。先核对主库 home_directory 的 storage_key 和备份，再决定如何处理。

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
