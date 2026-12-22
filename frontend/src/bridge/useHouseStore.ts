// 业务状态（路线 B 新增）：登录会话、家具类型、设备实际状态、采样、保存状态、对话框与提示。
// 与 Home3D 的 useDesignStore（图元）分开：设备状态以服务端为准（单一数据源），前端只做投影与缓存，
// 不写进设计对象，也不进撤销历史。
import { create } from "zustand";
import type { LayoutProblem } from "../api/adapter";
import type { ListFilter } from "../components/ItemList";
import type { CareAlert, CareSettings, ClimateStatus, CommandStatus, Device, EnvironmentInfo, FurnitureType, Role, RoomSample, Scene, SceneExecution, Session } from "../types";

export interface Toast {
  text: string;
  kind: "info" | "error";
}

export interface CommandView {
  deviceId: string;
  capability: string;
  status: CommandStatus | "ERROR";
  message: string;
}

export type RightTab = "inspect" | "list" | "scene" | "care" | "alerts";

export interface HouseState {
  session: Session | null;
  preparing?: boolean;
  shared: boolean;
  types: FurnitureType[];
  devices: Device[];
  samples: RoomSample[];
  /** 每个房间读取时的布局版本号（保存时做并发修改检测） */
  roomVersions: Record<string, number>;
  lastRefresh: string | null;
  pollError: string | null;
  loading: boolean;
  loadError: string | null;
  dirty: boolean;
  saving: boolean;
  command: CommandView | null;
  toast: Toast | null;
  rightTab: RightTab;
  roomDraft: { polygon?: [number,number][]; x: number; y: number; w: number; h: number } | null;
  problems: LayoutProblem[] | null;
  importOpen: boolean;
  /** 物品清单的筛选条件（导出按当前筛选） */
  listFilter: ListFilter;
  loginOpen: boolean;
  loginRole: Role;
  loginError: string | null;
  // ---- 第 14 周 ----
  /** 各房间温控决策（GET /rooms/{id}/temperature-advice） */
  climate: Record<string, ClimateStatus>;
  environment: EnvironmentInfo | null;
  alerts: CareAlert[];
  scenes: Scene[];
  /** 最近一次（或正在进行的）场景执行 */
  sceneRun: SceneExecution | null;
  sceneBusy: string | null;
  careSettings: CareSettings | null;
  /** 后端还没提供的功能：key → 提示文字（第 14 周后端分支合并前） */
  missing: Record<string, string>;
  set: (patch: Partial<HouseState>) => void;
  notify: (text: string, kind?: Toast["kind"]) => void;
}

let toastTimer: number | undefined;

export const useHouseStore = create<HouseState>((set) => ({
  session: null,
  shared: false,
  types: [],
  devices: [],
  samples: [],
  roomVersions: {},
  lastRefresh: null,
  pollError: null,
  loading: false,
  loadError: null,
  dirty: false,
  saving: false,
  command: null,
  toast: null,
  rightTab: "inspect",
  roomDraft: null,
  problems: null,
  importOpen: false,
  listFilter: { q: "", roomId: "all", cat: "全部" },
  loginOpen: false,
  loginRole: "child",
  loginError: null,
  climate: {},
  environment: null,
  alerts: [],
  scenes: [],
  sceneRun: null,
  sceneBusy: null,
  careSettings: null,
  missing: {},
  set: (patch) => set(patch),
  notify: (text, kind = "info") => {
    set({ toast: { text, kind } });
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => set({ toast: null }), kind === "error" ? 5000 : 2600);
  },
}));

export const notify = (text: string, kind: Toast["kind"] = "info") => useHouseStore.getState().notify(text, kind);
