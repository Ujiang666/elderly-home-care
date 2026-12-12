import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 前端开发服务器端口 5173；/api 代理到 Spring Boot（8080）。
// 用 127.0.0.1 而不是 localhost：后端只监听 IPv4 的 127.0.0.1，Windows 上 localhost 可能先解析成 ::1 导致连接被拒。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8080",
        changeOrigin: true,
      },
    },
  },
});
