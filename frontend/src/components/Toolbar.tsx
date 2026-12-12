import type { CanvasMode, Session } from "../types";

interface Props {
  session: Session;
  mode: CanvasMode;
  onMode: (m: CanvasMode) => void;
  onSwitchRole: () => void;
  onSave: () => void;
  onReload: () => void;
  onExport: (format: "json" | "csv") => void;
  onImport: () => void;
  onResetMock?: () => void;
  dirty: boolean;
  saving: boolean;
  mock: boolean;
}

export default function Toolbar(p: Props) {
  const elder = p.session.role === "elder";
  const tool = (m: CanvasMode, text: string) => (
    <button className={p.mode === m ? "active" : ""} disabled={elder} onClick={() => p.onMode(m)}>
      {text}
    </button>
  );

  return (
    <div className="toolbar">
      <div className="brand">
        <span className="logo">⌂</span>
        <span>居家温度关怀系统</span>
      </div>
      <div className="sep" />
      <span className="who">
        {p.session.displayName}（{p.session.username}）
      </span>
      <button onClick={p.onSwitchRole}>{elder ? "切换到子女（配置）" : "切换到老人（查看）"}</button>

      {!elder && (
        <>
          <div className="sep" />
          {tool("select", "选择")}
          {tool("room", "画房间")}
          {tool("wall", "画墙")}
          {tool("place", "布家具")}
          <div className="sep" />
          <button className="primary" onClick={p.onSave} disabled={p.saving}>
            {p.saving ? "保存中…" : "保存布局"}
          </button>
        </>
      )}
      <button onClick={p.onReload} disabled={p.saving}>
        刷新
      </button>

      <span className="spacer" />

      {!elder && (p.dirty ? <span className="badge dirty">有未保存修改</span> : <span className="badge ok">已保存</span>)}
      {p.mock ? <span className="badge mock">本地模拟数据</span> : <span className="badge ok">已连接后端</span>}

      {!elder && (
        <>
          <div className="sep" />
          <button onClick={() => p.onExport("csv")}>导出 CSV</button>
          <button onClick={() => p.onExport("json")}>导出 JSON</button>
          <button onClick={p.onImport}>导入…</button>
          {p.mock && p.onResetMock && (
            <button title="清空浏览器里的模拟数据，恢复种子数据" onClick={p.onResetMock}>
              重置演示数据
            </button>
          )}
        </>
      )}
    </div>
  );
}
