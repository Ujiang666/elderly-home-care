// 路线 B：在 Home3D store 的持久化出口挂上后端适配器，并提供登录、加载、保存、轮询设备状态、下发命令等动作。
//
//   Home3D useDesignStore.saveDesign()/loadDesign()
//        └─ backendPersistence.save()/load()          ← 本文件
//             └─ designAdapter（图元 ⇄ 整屋布局）
//                  └─ api.saveHouse()/loadHouse()      ← api/client.ts（整屋布局 ⇄ 按房间的后端接口）
import { isServerId, validateLayout } from "../api/adapter";
import { api, ApiError, ConflictError } from "../api/client";
import { setPersistenceAdapter, useDesignStore } from "../home3d/store/useDesignStore";
import { useUIStore } from "../home3d/store/useUIStore";
import { filterItems } from "../components/ItemList";
import { exportCsv, exportJson } from "../lib/importExport";
import type { FurnitureItem, Role, Session } from "../types";
import { furnitureToObject, layoutToObjects, objectsToLayout, roomsOf, type DesignObject } from "./designAdapter";
import { notify, useHouseStore } from "./useHouseStore";

const POLL_MS = 3000;

export const errText = (e: unknown, fallback = "未知错误") => (e instanceof Error && e.message ? e.message : fallback);

/** 加载 / 保存期间设计对象的变化不算“用户修改” */
let quiet = false;

/** 挂在 useDesignStore 持久化出口上的后端适配器 */
export const backendPersistence = {
  name: "backend",
  /** 保存成功后重新读取，以服务器数据为准（新对象拿到后端分配的 ID） */
  reloadAfterSave: true,

  async load(): Promise<DesignObject[]> {
    const house = await api.loadHouse();
    useHouseStore.getState().set({ types: house.types, devices: house.devices, roomVersions: house.layout.roomVersions });
    return layoutToObjects(house.layout, house.types);
  },

  async save(objects: DesignObject[]): Promise<boolean> {
    const hs = useHouseStore.getState();
    const layout = objectsToLayout(objects, hs.roomVersions);
    // 保存前校验（需求规格 UC-F3 E3/E4）：不通过就列出问题，不发请求
    const problems = validateLayout(layout, hs.devices);
    if (problems.length) {
      hs.set({ problems });
      return false;
    }
    await api.saveHouse(layout, (t) => hs.set({ toast: { text: `保存中：${t}`, kind: "info" } }));
    return true;
  },
};

let installed = false;

/** 启动时调用一次：换掉 Home3D 默认的 localStorage 持久化，并开始跟踪“有未保存修改” */
export function installBackendPersistence() {
  if (installed) return;
  installed = true;
  setPersistenceAdapter(backendPersistence);
  useDesignStore.subscribe((state, prev) => {
    if (state.objects !== prev.objects && !quiet) useHouseStore.getState().set({ dirty: true });
  });
}

export async function loadHouse(): Promise<boolean> {
  const hs = useHouseStore.getState();
  hs.set({ loading: true, loadError: null });
  quiet = true;
  try {
    await useDesignStore.getState().loadDesign();
    hs.set({ dirty: false });
    useUIStore.getState().requestFit();
    return true;
  } catch (e) {
    hs.set({ loadError: errText(e, "加载失败") });
    return false;
  } finally {
    quiet = false;
    hs.set({ loading: false });
  }
}

export async function saveHouse(): Promise<void> {
  const hs = useHouseStore.getState();
  if (hs.session?.role !== "child" || hs.saving) return;
  hs.set({ saving: true });
  quiet = true;
  try {
    const ok = await useDesignStore.getState().saveDesign();
    if (ok) {
      hs.set({ dirty: false });
      notify("布局已保存到后端，并已重新读取；刷新页面后可完整恢复");
    }
  } catch (e) {
    if (e instanceof ConflictError) notify(e.message, "error");
    else notify(`保存失败：${errText(e)}。已保存的部分以服务器为准，请点“刷新”核对。`, "error");
  } finally {
    quiet = false;
    hs.set({ saving: false });
  }
}

export async function reloadHouse(): Promise<void> {
  const hs = useHouseStore.getState();
  if (hs.dirty && hs.session?.role === "child" && !window.confirm("有未保存的修改，刷新会丢弃这些修改。继续吗？")) return;
  if (await loadHouse()) notify("已从服务器重新加载");
}

export async function login(role: Role, username: string, password: string): Promise<Session> {
  const s = await api.login(role, username, password);
  useHouseStore.getState().set({ session: s, rightTab: s.role === "elder" ? "care" : "inspect", command: null, loginOpen: false, loginError: null });
  useUIStore.getState().setReadOnly(s.role === "elder");
  useUIStore.getState().cancelActiveTool();
  await loadHouse();
  return s;
}

/** 定时刷新设备实际状态与两处温湿度：2D、3D、控制面板读同一份服务端状态 */
export function startPolling(): () => void {
  let stop = false;
  const tick = async () => {
    const hs = useHouseStore.getState();
    if (stop || !hs.session) return;
    try {
      api.mockSensorTick();
      const roomIds = roomsOf(useDesignStore.getState().objects)
        .map((r) => r.id)
        .filter(isServerId);
      const [devices, samples] = await Promise.all([api.listDevices(), api.latestSamples(roomIds)]);
      if (stop) return;
      hs.set({ devices, samples, lastRefresh: new Date().toISOString(), pollError: null });
    } catch (e) {
      if (!stop) hs.set({ pollError: e instanceof ApiError && e.status === 0 ? "与后端的连接已断开，显示的是最后一次读取的状态" : errText(e, "刷新状态失败") });
    }
  };
  void tick();
  const timer = window.setInterval(tick, POLL_MS);
  return () => {
    stop = true;
    window.clearInterval(timer);
  };
}

/** 下发命令并等待模拟器回报；界面只显示实际回报值 */
export async function sendCommand(deviceId: string, capability: string, value: string | number | boolean): Promise<void> {
  const hs = useHouseStore.getState();
  hs.set({ command: { deviceId, capability, status: "PENDING", message: "" } });
  try {
    const res = await api.sendCommand(deviceId, capability, value, (status) => hs.set({ command: { deviceId, capability, status, message: "" } }));
    hs.set({ command: { deviceId, capability, status: res.status, message: res.message + (res.requestId ? `（requestId ${res.requestId.slice(0, 8)}）` : "") } });
  } catch (e) {
    hs.set({ command: { deviceId, capability, status: "ERROR", message: errText(e, "命令下发失败") } });
  }
  try {
    hs.set({ devices: await api.listDevices() });
  } catch {
    /* 下次轮询再刷新 */
  }
}

/** 导入的物品（已逐行校验）加到 Home3D 设计对象里，作为一步可撤销操作 */
export function addImportedItems(items: FurnitureItem[]) {
  const { types } = useHouseStore.getState();
  const store = useDesignStore.getState();
  store.beginGesture();
  let z = store.objects.reduce((m: number, o: DesignObject) => Math.max(m, o.zIndex ?? 0), 0) + 1;
  const added = items.map((f) => furnitureToObject(f, types.find((t) => t.typeId === f.typeId), z++));
  useDesignStore.setState((s: { objects: DesignObject[] }) => ({ objects: [...s.objects, ...added] }));
}

function download(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 导出物品清单（按“物品清单”页当前筛选；坐标为房间内左上角，与后端一致） */
export function exportItems(format: "csv" | "json") {
  const hs = useHouseStore.getState();
  const layout = objectsToLayout(useDesignStore.getState().objects, hs.roomVersions);
  const items = filterItems(layout, hs.types, hs.listFilter);
  const room = hs.listFilter.roomId === "all" ? "全屋" : layout.rooms.find((r) => r.id === hs.listFilter.roomId)?.name ?? hs.listFilter.roomId;
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "csv") download(`物品清单-${room}-${stamp}.csv`, exportCsv(layout, items), "text/csv;charset=utf-8");
  else download(`物品清单-${room}-${stamp}.json`, exportJson(layout, items), "application/json");
  notify(`已导出 ${items.length} 件物品（按物品清单当前筛选）`);
}

/** 切换子女 / 老人：mock 模式直接登录，真实后端弹登录框 */
export function switchRole() {
  const hs = useHouseStore.getState();
  const elder = hs.session?.role === "elder";
  const next: Role = elder ? "child" : "elder";
  if (!elder && hs.dirty && !window.confirm("有未保存的修改，切换账号会丢弃这些修改。继续吗？")) return;
  hs.set({ loginRole: next, loginError: null });
  if (api.isMock()) void login(next, next, `${next}-demo`).catch((e) => notify(errText(e, "登录失败"), "error"));
  else hs.set({ loginOpen: true });
}
