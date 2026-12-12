import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { perimeterWalls, dedupeWalls, fitCanvas, roomsOfWall, validateLayout, type LayoutProblem } from "./api/adapter";
import { api, ApiError, ConflictError } from "./api/client";
import { ImportDialog, LoginDialog, ProblemsDialog, RoomNameDialog } from "./components/Dialogs";
import FurnitureLibrary from "./components/FurnitureLibrary";
import Inspector, { type CommandView } from "./components/Inspector";
import ItemList, { filterItems, type ListFilter } from "./components/ItemList";
import PlanCanvas, { GRID_MAIN } from "./components/PlanCanvas";
import TemperatureCare from "./components/TemperatureCare";
import Toolbar from "./components/Toolbar";
import { CATEGORIES } from "./data/catalog";
import { resolveCollision, snapAngle } from "./lib/engineBridge";
import { exportCsv, exportJson, importText, type ImportResult } from "./lib/importExport";
import type { CanvasMode, Device, FurnitureItem, FurnitureType, Layout, Role, RoomSample, Session } from "./types";

const POLL_MS = 3000;
const params = new URLSearchParams(window.location.search);
const SHOW_FPS = params.has("fps") || params.has("perf");
const PERF_ITEMS = Math.min(500, Number(params.get("perf") ?? 0) || 0);

let seq = 0;
const newId = (prefix = "new") => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loginRole, setLoginRole] = useState<Role>("child");
  const [loginOpen, setLoginOpen] = useState(!api.isMock());
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

  const [types, setTypes] = useState<FurnitureType[]>([]);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [samples, setSamples] = useState<RoomSample[]>([]);
  const [lastRefresh, setLastRefresh] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
  const [mode, setMode] = useState<CanvasMode>("select");
  const [pendingType, setPendingType] = useState<string | null>(null);
  const [libCat, setLibCat] = useState("全部");
  const [filter, setFilter] = useState<ListFilter>({ q: "", roomId: "all", cat: "全部" });
  const [rightTab, setRightTab] = useState<"inspect" | "list" | "care">("inspect");

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [command, setCommand] = useState<CommandView | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: "info" | "error" } | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [roomDraft, setRoomDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [problems, setProblems] = useState<LayoutProblem[] | null>(null);

  const toastTimer = useRef<number | undefined>(undefined);
  const notify = useCallback((text: string, kind: "info" | "error" = "info") => {
    setToast({ text, kind });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), kind === "error" ? 5000 : 2600);
  }, []);

  const elder = session?.role === "elder";

  // ---------- 登录与加载 ----------
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const house = await api.loadHouse();
      setTypes(house.types);
      setDevices(house.devices);
      let l = house.layout;
      if (PERF_ITEMS > 0) l = withPerfItems(l, house.types, PERF_ITEMS);
      setLayout(l);
      setDirty(PERF_ITEMS > 0);
      setSelectedId(null);
      setSelectedWallId(null);
      if (PERF_ITEMS > 0) notify(`性能测试：已临时加入 ${PERF_ITEMS} 件家具（不要保存）`);
    } catch (e) {
      setLoadError(errText(e, "加载失败"));
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const login = async (role: Role, username: string, password: string) => {
    setLoginBusy(true);
    setLoginError(null);
    try {
      const s = await api.login(role, username, password);
      setSession(s);
      setLoginOpen(false);
      setMode("select");
      setPendingType(null);
      setRightTab(s.role === "elder" ? "care" : "inspect");
      await load();
    } catch (e) {
      setLoginError(errText(e, "登录失败"));
    } finally {
      setLoginBusy(false);
    }
  };

  useEffect(() => {
    if (api.isMock()) void login("child", "child", "child-demo");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 定时刷新设备状态与温湿度（三个视图读同一份服务端状态）
  useEffect(() => {
    if (!session || !layout) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      try {
        api.mockSensorTick();
        const [d, s] = await Promise.all([api.listDevices(), api.latestSamples(layout.rooms.map((r) => r.id))]);
        if (stop) return;
        setDevices(d);
        setSamples(s);
        setLastRefresh(new Date().toISOString());
        setPollError(null);
      } catch (e) {
        if (!stop) setPollError(e instanceof ApiError && e.status === 0 ? "与后端的连接已断开，显示的是最后一次读取的状态" : errText(e, "刷新状态失败"));
      }
    };
    void tick();
    const t = window.setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
    // 房间列表变化时重新订阅
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, layout?.rooms.map((r) => r.id).join(",")]);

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

  // ---------- 派生数据 ----------
  const selected = useMemo(() => layout?.furniture.find((f) => f.id === selectedId) ?? null, [layout, selectedId]);
  const selectedType = useMemo(() => (selected ? types.find((t) => t.typeId === selected.typeId) : undefined), [selected, types]);
  const selectedDevice = useMemo(() => (selected?.deviceId ? devices.find((d) => d.deviceId === selected.deviceId) : undefined), [selected, devices]);

  // ---------- 编辑 ----------
  const patch = (fn: (l: Layout) => Layout) => {
    setLayout((prev) => (prev ? fn(prev) : prev));
    setDirty(true);
  };
  const roomAt = (l: Layout, x: number, y: number) => l.rooms.find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) ?? null;

  const updateItem = (id: string, p: Partial<FurnitureItem>) =>
    patch((l) => ({
      ...l,
      furniture: l.furniture.map((f) => {
        if (f.id !== id) return f;
        const next = { ...f, ...p };
        if (p.rotation !== undefined) next.rotation = snapAngle(p.rotation);
        if (p.x !== undefined || p.y !== undefined) {
          const room = roomAt(l, next.x, next.y);
          if (room) next.roomId = room.id;
        }
        return next;
      }),
    }));

  const placeType = (x: number, y: number, typeId?: string) => {
    const tid = typeId ?? pendingType;
    if (!tid || !layout) {
      notify("先在左侧家具库选一个类型", "error");
      setMode("select");
      return;
    }
    const t = types.find((tt) => tt.typeId === tid);
    if (!t) return;
    const room = roomAt(layout, x, y);
    if (!room) {
      notify("请把家具放在房间范围内", "error");
      return;
    }
    // 落位后整体留在房间内
    const cx = Math.min(Math.max(x, room.x + t.defaultSize.w / 2), room.x + room.w - t.defaultSize.w / 2);
    const cy = Math.min(Math.max(y, room.y + t.defaultSize.h / 2), room.y + room.h - t.defaultSize.h / 2);
    // 设备类：自动关联本房间里还没有图元的同类设备
    let deviceId: string | undefined;
    if (t.deviceType) {
      const linked = new Set(layout.furniture.map((f) => f.deviceId));
      deviceId = devices.find((d) => d.typeId === t.deviceType && d.roomId === room.id && !linked.has(d.deviceId))?.deviceId;
    }
    const device = deviceId ? devices.find((d) => d.deviceId === deviceId) : undefined;
    const id = newId();
    const item: FurnitureItem = { id, typeId: t.typeId, roomId: room.id, x: cx, y: cy, w: t.defaultSize.w, h: t.defaultSize.h, rotation: 0, name: device?.name ?? t.name, deviceId };
    // 落位避让（Home3D collisionEngine）：重叠时推到最近的空位，推不开则拒绝布放
    const hit = resolveCollision(item, layout, types, room);
    if (hit.status === "blocked") {
      notify(`此处已有家具（${hit.others.join("、")}），换个位置再放`, "error");
      return;
    }
    if (hit.status === "pushed") {
      item.x = hit.x;
      item.y = hit.y;
    }
    patch((l) => ({ ...l, furniture: [...l.furniture, item] }));
    setSelectedId(id);
    setSelectedWallId(null);
    setMode("select");
    setPendingType(null);
    setRightTab("inspect");
    notify(
      hit.status === "pushed"
        ? `已布放「${item.name}」，与${hit.others.join("、")}重叠，已自动避让`
        : t.deviceType
        ? device
          ? `已布放「${device.name}」到${room.name}，关联设备 #${device.deviceId}`
          : `已布放「${t.name}」到${room.name}；本房间没有空闲的${t.name}设备，暂不可控制`
        : `已布放「${t.name}」到${room.name}`,
    );
  };

  const deleteItem = (id: string) => {
    const item = layout?.furniture.find((f) => f.id === id);
    if (!item || elder) return;
    patch((l) => ({ ...l, furniture: l.furniture.filter((f) => f.id !== id) }));
    if (selectedId === id) setSelectedId(null);
    notify(item.deviceId ? `已从平面图移除「${item.name}」，设备 #${item.deviceId} 保留，可重新布放` : `已删除「${item.name ?? item.typeId}」`);
  };

  const deleteSelected = () => {
    if (elder) return;
    if (selectedId) return deleteItem(selectedId);
    if (selectedWallId) {
      patch((l) => ({ ...l, walls: l.walls.filter((w) => w.id !== selectedWallId) }));
      setSelectedWallId(null);
      notify("已删除墙体");
    }
  };

  const rotateSelected = (step: number) => {
    if (!selected || elder) return;
    updateItem(selected.id, { rotation: (((selected.rotation + step) % 360) + 360) % 360 });
  };

  const addWall = (w: { x1: number; y1: number; x2: number; y2: number }) => {
    if (!layout) return;
    const wall = { id: newId("w"), ...w, thickness: 12 };
    if (roomsOfWall(layout.rooms, wall).length === 0) {
      notify("墙体两端都要在同一个房间内（后端按房间保存墙体）。跨房间请分段画。", "error");
      return;
    }
    patch((l) => ({ ...l, walls: dedupeWalls([...l.walls, wall]) }));
    notify(`已添加墙体 ${Math.round(Math.hypot(w.x2 - w.x1, w.y2 - w.y1))} cm`);
  };

  const requestRoom = (rect: { x: number; y: number; w: number; h: number }) => {
    if (!layout) return;
    if (rect.w < 100 || rect.h < 100) return notify("房间至少 1 m × 1 m", "error");
    if (rect.x < 0 || rect.y < 0) return notify("房间不能超出画布左上边界", "error");
    const overlap = layout.rooms.find((r) => rect.x < r.x + r.w && r.x < rect.x + rect.w && rect.y < r.y + r.h && r.y < rect.y + rect.h);
    if (overlap) return notify(`与「${overlap.name}」重叠，请贴边画或换个位置`, "error");
    setRoomDraft(rect);
  };

  const createRoom = (name: string) => {
    if (!roomDraft) return;
    const room = { id: newId("room"), name, ...roomDraft };
    patch((l) => {
      const rooms = [...l.rooms, room];
      return { ...l, rooms, walls: dedupeWalls([...l.walls, ...perimeterWalls(room)]), canvas: fitCanvas(rooms) };
    });
    setRoomDraft(null);
    setMode("select");
    notify(`已新建房间「${name}」，保存后写入后端`);
  };

  // 键盘：Delete 删除；R 旋转 15°；Shift+R 旋转 90°；Esc 退出当前工具
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (["INPUT", "SELECT", "TEXTAREA"].includes(tag) || elder) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelected();
      } else if (e.key.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey) {
        rotateSelected(e.shiftKey ? 90 : 15);
      } else if (e.key === "Escape") {
        setMode("select");
        setPendingType(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ---------- 保存 / 刷新 ----------
  const save = async () => {
    if (!layout || elder) return;
    const found = validateLayout(layout, devices);
    if (found.length) {
      setProblems(found);
      return;
    }
    setSaving(true);
    try {
      await api.saveHouse(layout, (t) => setToast({ text: `保存中：${t}`, kind: "info" }));
      await load();
      notify("布局已保存；已从后端重新读取，刷新页面后可完整恢复");
    } catch (e) {
      if (e instanceof ConflictError) notify(e.message, "error");
      else {
        notify(`保存失败：${errText(e, "未知错误")}。已保存的部分以服务器为准，请点“刷新”核对。`, "error");
      }
    } finally {
      setSaving(false);
    }
  };

  const reload = async () => {
    if (dirty && !elder && !window.confirm("有未保存的修改，刷新会丢弃这些修改。继续吗？")) return;
    await load();
    notify("已从服务器重新加载");
  };

  const download = (name: string, content: string, mime: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const doExport = (format: "json" | "csv") => {
    if (!layout) return;
    const items = filterItems(layout, types, filter);
    const room = filter.roomId === "all" ? "全屋" : layout.rooms.find((r) => r.id === filter.roomId)?.name ?? filter.roomId;
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === "csv") download(`物品清单-${room}-${stamp}.csv`, exportCsv(layout, items), "text/csv;charset=utf-8");
    else download(`物品清单-${room}-${stamp}.json`, exportJson(layout, items), "application/json");
    notify(`已导出 ${items.length} 件物品（按当前清单筛选）`);
  };

  const pickImport = async (file: File, targetRoomId: string | null) => {
    if (!layout) return;
    try {
      const text = await file.text();
      setImportResult(importText(file.name, text, { layout, types, devices, targetRoomId, newId }));
    } catch (e) {
      notify(errText(e, "读取文件失败"), "error");
    }
  };

  const applyImport = () => {
    if (!importResult) return;
    const items = importResult.items;
    patch((l) => ({ ...l, furniture: [...l.furniture, ...items] }));
    notify(`已加入 ${items.length} 件物品，跳过 ${importResult.errors.length} 条错误；请保存布局`);
    setImportOpen(false);
    setImportResult(null);
  };

  // ---------- 命令 ----------
  const sendCommand = async (deviceId: string, capability: string, value: string | number | boolean) => {
    setCommand({ deviceId, capability, status: "PENDING", message: "" });
    try {
      const res = await api.sendCommand(deviceId, capability, value, (status) => setCommand({ deviceId, capability, status, message: "" }));
      setCommand({ deviceId, capability, status: res.status, message: res.message + (res.requestId ? `（requestId ${res.requestId.slice(0, 8)}）` : "") });
      setDevices(await api.listDevices());
    } catch (e) {
      setCommand({ deviceId, capability, status: "ERROR", message: errText(e, "命令下发失败") });
      try {
        setDevices(await api.listDevices());
      } catch {
        /* 下次轮询再刷新 */
      }
    }
  };

  // ---------- 渲染 ----------
  if (!session && api.isMock() && !loginError) return <div className="splash">正在进入演示模式…</div>;
  if (!session || loginOpen) {
    return (
      <div className="app">
        {!session && <div className="splash">居家温度关怀系统</div>}
        <LoginDialog
          role={loginRole}
          mock={api.isMock()}
          error={loginError}
          busy={loginBusy}
          onRole={setLoginRole}
          onSubmit={(u, pw) => login(loginRole, u, pw)}
          onCancel={session ? () => setLoginOpen(false) : undefined}
        />
      </div>
    );
  }

  if (loading && !layout) return <div className="splash">正在加载平面图与家具库…</div>;
  if (!layout) {
    return (
      <div className="splash error">
        <p>布局加载失败：{loadError ?? "未知错误"}</p>
        <button className="primary" onClick={() => void load()}>
          重试
        </button>
      </div>
    );
  }

  const switchRole = () => {
    const next: Role = elder ? "child" : "elder";
    if (!elder && dirty && !window.confirm("有未保存的修改，切换账号会丢弃这些修改。继续吗？")) return;
    setLoginRole(next);
    setLoginError(null);
    if (api.isMock()) void login(next, next, `${next}-demo`);
    else setLoginOpen(true);
  };

  return (
    <div className="app">
      <Toolbar
        session={session}
        mode={mode}
        onMode={(m) => {
          setMode(m);
          if (m !== "place") setPendingType(null);
          if (m === "place" && !pendingType) notify("请先在家具库选一个类型，再到图上点击");
        }}
        onSwitchRole={switchRole}
        onSave={save}
        onReload={reload}
        onExport={doExport}
        onImport={() => {
          setImportResult(null);
          setImportOpen(true);
        }}
        onResetMock={() => {
          if (!window.confirm("清空浏览器中的模拟数据并恢复种子数据？")) return;
          api.resetMock();
          void load();
        }}
        dirty={dirty}
        saving={saving}
        mock={api.isMock()}
      />

      {pollError && <div className="banner">{pollError}</div>}

      <div className="body">
        {!elder && (
          <FurnitureLibrary
            types={types}
            categories={CATEGORIES}
            activeCat={libCat}
            onCategory={setLibCat}
            onPick={(typeId) => {
              setPendingType(typeId);
              setMode("place");
            }}
            pendingType={pendingType}
            disabled={false}
          />
        )}

        <PlanCanvas
          layout={layout}
          types={types}
          devices={devices}
          selectedId={selectedId}
          selectedWallId={selectedWallId}
          mode={elder ? "select" : mode}
          pendingType={pendingType}
          elderMode={elder}
          showFps={SHOW_FPS}
          onSelect={(id) => {
            setSelectedId(id);
            if (id) setRightTab("inspect");
          }}
          onSelectWall={setSelectedWallId}
          onMoveItem={(id, x, y) => updateItem(id, { x, y })}
          onMoveEnd={(id, from, to) => {
            const l = layout;
            const old = l.furniture.find((f) => f.id === id);
            if (!old) return;
            // 用画布给出的最终位置，避免读到尚未渲染的旧坐标
            const item = { ...old, x: to.x, y: to.y };
            const room = roomAt(l, to.x, to.y) ?? l.rooms.find((r) => r.id === old.roomId);
            const hit = resolveCollision(item, l, types, room);
            if (hit.status === "pushed") {
              updateItem(id, { x: hit.x, y: hit.y });
              notify(`与${hit.others.join("、")}重叠，已自动避让`);
            } else if (hit.status === "blocked") {
              updateItem(id, from);
              notify(`此处已有家具（${hit.others.join("、")}），已放回原处`, "error");
            }
          }}
          onAddWall={addWall}
          onAddRoom={requestRoom}
          onPlace={placeType}
        />

        <aside className="panel right inspector">
          <div className="tabs">
            <button className={rightTab === "inspect" ? "on" : ""} onClick={() => setRightTab("inspect")}>
              {elder ? "设备控制" : "属性 / 控制"}
            </button>
            {!elder && (
              <button className={rightTab === "list" ? "on" : ""} onClick={() => setRightTab("list")}>
                物品清单（{layout.furniture.length}）
              </button>
            )}
            <button className={rightTab === "care" ? "on" : ""} onClick={() => setRightTab("care")}>
              温度关怀
            </button>
          </div>
          {rightTab === "inspect" && (
            <Inspector
              item={selected}
              type={selectedType}
              device={selectedDevice}
              rooms={layout.rooms}
              readOnly={elder}
              command={command}
              onChange={(p) => selected && updateItem(selected.id, p)}
              onDelete={deleteSelected}
              onRotate={rotateSelected}
              onCommand={sendCommand}
            />
          )}
          {rightTab === "list" && !elder && (
            <ItemList
              layout={layout}
              types={types}
              devices={devices}
              selectedId={selectedId}
              filter={filter}
              readOnly={elder}
              onFilter={setFilter}
              onSelect={(id) => {
                setSelectedId(id);
                setSelectedWallId(null);
              }}
              onDelete={deleteItem}
            />
          )}
          {rightTab === "care" && <TemperatureCare rooms={layout.rooms} devices={devices} samples={samples} lastRefresh={lastRefresh} error={pollError} />}
        </aside>
      </div>

      {importOpen && (
        <ImportDialog
          rooms={layout.rooms}
          defaultRoomId={filter.roomId !== "all" ? filter.roomId : null}
          result={importResult}
          onPick={pickImport}
          onApply={applyImport}
          onClose={() => {
            setImportOpen(false);
            setImportResult(null);
          }}
        />
      )}
      {roomDraft && <RoomNameDialog size={roomDraft} existing={layout.rooms.map((r) => r.name)} onOk={createRoom} onCancel={() => setRoomDraft(null)} />}
      {problems && (
        <ProblemsDialog
          problems={problems}
          onClose={() => setProblems(null)}
          onLocate={(target) => {
            const f = layout.furniture.find((x) => (x.name ?? x.typeId) === target);
            if (f) {
              setSelectedId(f.id);
              setRightTab("inspect");
              setProblems(null);
            }
          }}
        />
      )}
      {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}

/** ?perf=N：临时生成 N 件家具用于帧率测试（需求：50 件家具内拖拽 ≥30 FPS） */
function withPerfItems(l: Layout, types: FurnitureType[], n: number): Layout {
  const plain = types.filter((t) => !t.deviceType);
  if (!plain.length || !l.rooms.length) return l;
  const items: FurnitureItem[] = [];
  for (let i = 0; i < n; i++) {
    const room = l.rooms[i % l.rooms.length];
    const t = plain[i % plain.length];
    const w = Math.min(t.defaultSize.w, room.w / 4), h = Math.min(t.defaultSize.h, room.h / 4);
    const cols = Math.max(1, Math.floor(room.w / (w + 10)));
    const k = Math.floor(i / l.rooms.length);
    items.push({
      id: `perf-${i}`,
      typeId: t.typeId,
      roomId: room.id,
      x: Math.round((room.x + 10 + (k % cols) * (w + 10) + w / 2) / 10) * 10,
      y: Math.round((room.y + 10 + Math.floor(k / cols) * (h + 10) + h / 2 + GRID_MAIN) / 10) * 10,
      w,
      h,
      rotation: 0,
      name: `测试${i + 1}`,
    });
  }
  return { ...l, furniture: [...l.furniture, ...items] };
}
