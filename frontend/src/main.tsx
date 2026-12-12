import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
// 先加载 Home3D 的全局样式（深色主题变量），再加载本组组件的样式（限定在 .ehc 内）
import "./home3d/index.css";
import "./styles.css";

createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
