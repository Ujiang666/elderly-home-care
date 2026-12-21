-- MySQL 8 初始化：建库与应用账号（只需执行一次，用 root 账号）
-- 表结构由后端启动时自动执行 backend/src/main/resources/schema-mysql.sql 创建，这里不重复维护。
-- 用法：mysql -u root -p < sql/01-create-database.sql
-- 密码请改成自己的，不要提交真实密码到仓库。

CREATE DATABASE IF NOT EXISTS elderly_home_care
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;

CREATE USER IF NOT EXISTS 'ehc'@'localhost' IDENTIFIED BY 'change-me';
GRANT ALL PRIVILEGES ON elderly_home_care.* TO 'ehc'@'localhost';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON `ehchome%`.* TO 'ehc'@'localhost';
FLUSH PRIVILEGES;
