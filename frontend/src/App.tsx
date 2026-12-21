// 路线 B：页面主体是 fork 改造后的 Home3D 编辑器（src/home3d），本文件只负责
// 登录、启动时挂上后端持久化适配器、定时刷新设备状态、右侧页签面板与各种对话框。
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api/client";
import { logout } from "./bridge/persistence";
import { objectsToLayout, roomsOf, type DesignObject } from "./bridge/designAdapter";
import { addImportedItems, errText, installBackendPersistence, enterSession, loadHouse, login, sendCommand, startPolling } from "./bridge/persistence";
import { ROOM_COLORS } from "./bridge/presets";
import { notify, useHouseStore } from "./bridge/useHouseStore";
import { ImportDialog, LoginDialog, ProblemsDialog, RoomNameDialog } from "./components/Dialogs";
import TypeDialog from "./components/TypeDialog";
import ItemList from "./components/ItemList";
import TemperatureCare from "./components/TemperatureCare";
import ScenePanel, { SceneQuickBar } from "./components/ScenePanel";
import AlertsPanel, { GasBanner } from "./components/AlertsPanel";
import PropertiesPanel from "./home3d/components/layout/PropertiesPanel";
import Editor from "./home3d/pages/Editor";
import { useDesignStore } from "./home3d/store/useDesignStore";
import { useUIStore } from "./home3d/store/useUIStore";
import { importText, type ImportResult } from "./lib/importExport";
import type { Role } from "./types";

installBackendPersistence();

if (import.meta.env.DEV) {
  // 便于在浏览器控制台调试：__ehc.useDesignStore.getState().objects
  (window as unknown as Record<string, unknown>).__ehc = { useDesignStore, useHouseStore, useUIStore, sendCommand };
}

let seq = 0;
const newId = (prefix = "new") => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

type Store = { objects: DesignObject[]; selectedIds: string[] };

function RightPanel() {
  const tab = useHouseStore((s) => s.rightTab);
  const session = useHouseStore((s) => s.session);
  const types = useHouseStore((s) => s.types);
  const devices = useHouseStore((s) => s.devices);
  const samples = useHouseStore((s) => s.samples);
  const lastRefresh = useHouseStore((s) => s.lastRefresh);
  const pollError = useHouseStore((s) => s.pollError);
  const listFilter = useHouseStore((s) => s.listFilter);
  const roomVersions = useHouseStore((s) => s.roomVersions);
  const alertCount = useHouseStore((s) => s.alerts.filter((a) => a.status === "OPEN").length);
  const set = useHouseStore((s) => s.set);
  const objects = useDesignStore((s: Store) => s.objects);
  const selectedIds = useDesignStore((s: Store) => s.selectedIds);
  const layout = useMemo(() => objectsToLayout(objects, roomVersions), [objects, roomVersions]);
  const elder = session?.role === "elder";

  const summary = !useHouseStore(s => s.shared) && !elder;
  const [habits,setHabits]=useState<import("./api/client").Habit[]>([]);
  const [habitError,setHabitError]=useState(false);
  useEffect(()=>{
    setHabits([]);
    if(!elder || api.isMock()) return;
    let active=true, revision=0;
    const refresh=async()=>{
      const seq=++revision;
      try {
        const data=await api.habits();
        if(active && seq===revision){setHabits(data);setHabitError(false);}
      } catch { if(active && seq===revision) setHabitError(true); }
    };
    void refresh();
    const timer=setInterval(refresh,10000);
    return ()=>{active=false; clearInterval(timer);};
  },[elder,session?.username]);
  const unread=alertCount+(elder?habits.filter(h=>!h.accepted).length:0);
  const alertsLabel = unread ? `提醒 ${unread}` : "提醒";
  const tabs: { key: typeof tab; label: string }[] = elder
    ? [
        { key: "inspect", label: "设备" },
        { key: "scene", label: "场景" },
        { key: "care", label: "温度关怀" },
        { key: "alerts", label: alertsLabel },
      ]
    : [
        { key: "inspect", label: "属性" },
        { key: "list", label: "清单" },
        { key: "scene", label: "场景" },
        { key: "care", label: "温控" },
        { key: "alerts", label: alertsLabel },
      ];

  return (
    <aside className="right-panel" style={summary ? {width:"100%",minWidth:0,borderRadius:16,overflow:"hidden"} : undefined}>
      <div className="ehc">
        <SceneQuickBar />
      </div>
      <div className="right-tabs">
        {tabs.filter(t => !summary || ["care","alerts","scene"].includes(t.key)).map((t) => (
          <button key={t.key} className={`${tab === t.key ? "on" : ""} ${t.key === "alerts" && unread ? "has-alert" : ""}`} onClick={() => set({ rightTab: t.key })} data-testid={`tab-${t.key}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "inspect" && <PropertiesPanel />}
      {tab === "list" && !elder && (
        <div className="right-scroll ehc">
          <ItemList
            samples={samples}
            layout={layout}
            types={types}
            devices={devices}
            selectedId={selectedIds[0] ?? null}
            filter={listFilter}
            readOnly={elder}
            onFilter={(f) => set({ listFilter: f })}
            onSelect={(id) => useDesignStore.getState().selectObject(id)}
            onDelete={(id) => {
              const obj = objects.find((o) => o.id === id);
              useDesignStore.getState().removeObject(id);
              notify(obj?.deviceId ? `已从平面图移除「${obj.name}」，设备 #${obj.deviceId} 保留，可重新布放` : `已删除「${obj?.name ?? id}」`);
            }}
          />
        </div>
      )}
      {tab === "scene" && (
        <div className="right-scroll ehc">
          <ScenePanel rooms={layout.rooms} />
        </div>
      )}
      {tab === "care" && (
        <div className="right-scroll ehc">
          <TemperatureCare rooms={layout.rooms} devices={devices} samples={samples} lastRefresh={lastRefresh} error={pollError} />
        </div>
      )}
      {tab === "alerts" && (
        <div className="right-scroll ehc">
          <AlertsPanel habits={habits} changed={setHabits} unavailable={habitError} />
        </div>
      )}
    </aside>
  );
}

export default function App() {
  const session = useHouseStore((s) => s.session);
  const loading = useHouseStore((s) => s.loading);
  const loadError = useHouseStore((s) => s.loadError);
  const dirty = useHouseStore((s) => s.dirty);
  const toast = useHouseStore((s) => s.toast);
  const pollError = useHouseStore((s) => s.pollError);
  const roomDraft = useHouseStore((s) => s.roomDraft);
  const problems = useHouseStore((s) => s.problems);
  const importOpen = useHouseStore((s) => s.importOpen);
  const loginOpen = useHouseStore((s) => s.loginOpen);
  const loginRole = useHouseStore((s) => s.loginRole);
  const loginError = useHouseStore((s) => s.loginError);
  const types = useHouseStore((s) => s.types);
  const devices = useHouseStore((s) => s.devices);
  const set = useHouseStore((s) => s.set);
  const objects = useDesignStore((s: Store) => s.objects);
  const selectedIds = useDesignStore((s: Store) => s.selectedIds);
  const [loginBusy, setLoginBusy] = useState(false);
  const [newType, setNewType] = useState<string | null>(null);
  const source = useRef<{name:string; text:string; targetRoomId:string|null} | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const started = useRef(false);
  const elder = session?.role === "elder";

  const doLogin = async (role: Role, username: string, password: string) => {
    setLoginBusy(true);
    set({ loginError: null });
    try {
      await login(role, username, password);
    } catch (e) {
      set({ loginError: errText(e, "登录失败") });
    } finally {
      setLoginBusy(false);
    }
  };

  // mock 模式自动以子女身份进入；真实后端先弹登录框
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void api.restoreSession().then(s => {
      if (s) return enterSession(s).then(() => undefined);
      set({ loginOpen: true });
    }).catch(e => set({ loginOpen: true, loginError: errText(e, "恢复登录失败") }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 登录后每 3 秒刷新设备实际状态与温湿度
  useEffect(() => {
    if (!session) return undefined;
    return startPolling();
  }, [session]);

  // 在温度关怀 / 场景 / 提醒页点选设备时，切到控制页
  useEffect(() => {
    if (selectedIds.length && ["care", "scene", "alerts"].includes(useHouseStore.getState().rightTab)) set({ rightTab: "inspect" });
  }, [selectedIds, set]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty && !elder) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, elder]);

  /** 新建房间 + 四面外墙，作为一步可撤销操作；保存时 POST /rooms */
  const createRoom = (name: string) => {
    if (!roomDraft) return;
    const r = roomDraft;
    const store = useDesignStore.getState();
    const count = roomsOf(store.objects).length;
    store.beginGesture();
    const room: DesignObject = { id: newId("new-room"), type: "room", polygon:r.polygon, name, x: r.x + r.w / 2, y: r.y + r.h / 2, width: r.w, height: r.h, color: ROOM_COLORS[count % ROOM_COLORS.length], zIndex: -1000 + count };
    const key = (a: number[], b: number[]) => [a.join(","), b.join(",")].sort().join("|");
    const existing = new Set(store.objects.filter((o: DesignObject) => o.type === "wall" && o.start && o.end).map((o: DesignObject) => key(o.start!, o.end!)));
    const corners: [number, number][] = r.polygon ? r.polygon.map(([x,y])=>[r.x+x,r.y+y] as [number,number]) : [
      [r.x, r.y],
      [r.x + r.w, r.y],
      [r.x + r.w, r.y + r.h],
      [r.x, r.y + r.h],
    ];
    let z = store.objects.reduce((m: number, o: DesignObject) => Math.max(m, o.zIndex ?? 0), 0) + 1;
    const walls: DesignObject[] = corners
      .map((c, i) => [c, corners[(i + 1) % corners.length]] as [[number, number], [number, number]])
      .filter(([a, b]) => !existing.has(key(a, b)))
      .map(([a, b]) => ({ id: newId("new-w"), type: "wall", name: "墙体", start: a, end: b, thickness: 12, zIndex: z++ }));
    useDesignStore.setState((s: Store) => ({ objects: [...s.objects, room, ...walls], selectedIds: [] }));
    set({ roomDraft: null });
    useUIStore.getState().cancelActiveTool();
    notify(`已新建房间「${name}」和 ${walls.length} 面外墙，保存后写入后端`);
  };

  const pickImport = async (file: File, targetRoomId: string | null) => {
    try {
      const text = await file.text();
      source.current = {name:file.name, text, targetRoomId};
      const layout = objectsToLayout(useDesignStore.getState().objects, useHouseStore.getState().roomVersions);
      setImportResult(importText(file.name, text, { layout, types, devices, targetRoomId, newId }));
    } catch (e) {
      notify(errText(e, "读取文件失败"), "error");
    }
  };

  const shared = useHouseStore(s => s.shared);
  // ---------- 渲染 ----------
  if (!session) {
    return (
      <>
        <div className="ehc splash">
          <b style={{ fontSize: 22 }}>居家温度关怀系统</b>
          <span>{loginOpen || loginError ? "请登录" : "正在恢复登录…"}</span>
        </div>
        {(loginOpen || loginError) && (
          <div className="ehc">
            <LoginDialog
              role={loginRole}
              mock={api.isMock()}
              error={loginError}
              busy={loginBusy}
              onRole={(r) => set({ loginRole: r })}
              onSubmit={(u, pw) => void doLogin(loginRole, u, pw)}
            />
          </div>
        )}
      </>
    );
  }

  if (loadError && objects.length === 0) {
    return (
      <div className="ehc splash error">
        <p>布局加载失败：{loadError}</p>
        <button className="primary" onClick={() => void loadHouse()}>
          重试
        </button>
      </div>
    );
  }
  if (loading && objects.length === 0) return <div className="ehc splash">正在加载平面图与家具库…</div>;

  const layoutRooms = roomsOf(objects);
  if (!elder && !shared) return <main className="ehc" style={{height:"100vh",overflow:"auto",background:"#0b1120",color:"#e2e8f0",padding:"24px"}}>
    <div style={{maxWidth:740,margin:"auto"}}>
      <button className="primary" style={{float:"right"}} onClick={() => void logout()}>退出</button>
      <h2>居家温度关怀系统</h2>
      <p style={{margin:"16px 0",color:"#b6c4da"}}>当前为关怀摘要。老人可在「家庭管理」中为你的账号授权查看明细。</p>
      <GasBanner />
      <RightPanel />
    </div>
  </main>;

  return (
    <>
      <Editor onNewType={() => setNewType("")} rightPanel={<RightPanel />} />

      {pollError && <div className="ehc banner">{pollError}</div>}
      <GasBanner />

      <div className="ehc">
        {loginOpen && (
          <LoginDialog
            role={loginRole}
            mock={api.isMock()}
            error={loginError}
            busy={loginBusy}
            onRole={(r) => set({ loginRole: r })}
            onSubmit={(u, pw) => void doLogin(loginRole, u, pw)}
            onCancel={() => set({ loginOpen: false })}
          />
        )}
        {newType !== null && !elder && <TypeDialog code={newType} onClose={() => setNewType(null)} onCreated={type => {
          const current = useHouseStore.getState();
          const types = [...current.types.filter(t => t.typeId !== type.typeId), type];
          set({types});
          if (importOpen && source.current) {
            const {name,text,targetRoomId} = source.current;
            const layout = objectsToLayout(useDesignStore.getState().objects,current.roomVersions);
            setImportResult(importText(name,text,{layout,types,devices:current.devices,targetRoomId,newId}));
          }
          setNewType(null);
          notify(`已新增类型「${type.name}」`);
        }} />}
        {importOpen && newType === null && (
          <ImportDialog
            rooms={layoutRooms}
            defaultRoomId={useHouseStore.getState().listFilter.roomId !== "all" ? useHouseStore.getState().listFilter.roomId : null}
            result={importResult}
            onPick={pickImport}
            onUnknown={setNewType}
            onApply={() => {
              if (!importResult) return;
              addImportedItems(importResult.items);
              notify(`已加入 ${importResult.items.length} 件物品，跳过 ${importResult.errors.length} 条错误；请保存`);
              set({ importOpen: false });
              setImportResult(null);
            }}
            onClose={() => {
              set({ importOpen: false });
              setImportResult(null);
            }}
          />
        )}
        {roomDraft && (
          <RoomNameDialog
            size={roomDraft}
            existing={layoutRooms.map((r) => r.name)}
            onOk={createRoom}
            onCancel={() => set({ roomDraft: null })}
          />
        )}
        {problems && (
          <ProblemsDialog
            problems={problems}
            onClose={() => set({ problems: null })}
            onLocate={(target) => {
              const obj = objects.find((o: DesignObject) => (o.name ?? o.typeId) === target);
              if (obj) {
                useDesignStore.getState().selectObject(obj.id);
                set({ rightTab: "inspect", problems: null });
              }
            }}
          />
        )}
      </div>

      {toast && <div className={`ehc toast ${toast.kind}`}>{toast.text}</div>}
    </>
  );
}
