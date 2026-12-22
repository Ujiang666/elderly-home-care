import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 前端开发服务器端口 5173；/api 代理到 Spring Boot（8080）。
// 用 127.0.0.1 而不是 localhost：后端只监听 IPv4 的 127.0.0.1，Windows 上 localhost 可能先解析成 ::1 导致连接被拒。
export default defineConfig({
  plugins: [react()],
  // 3D 视图（three.js）单独打包、按需加载，体积约 1 MB，属正常
  build: { chunkSizeWarningLimit: 1200 },
  server: {
    port: 5173,
    proxy: {
      ...Object.fromEntries(Array.from({length:8},(_,index)=>{
        const prefix="/homes/"+(index+1);
        return [prefix+"/api",{
          target:"http://127.0.0.1:"+(18881+index),
          changeOrigin:true, ws:true,
          rewrite:(path:string)=>path.slice(prefix.length),
          cookiePathRewrite:prefix+"/api"
        }];
      })),
      "/api": {
        target: "http://127.0.0.1:8080",
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
