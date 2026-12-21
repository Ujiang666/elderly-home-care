// 前端内部数据模型（与后端之间的换算见 api/adapter.ts）
//
// 约定（与后端接口保持一致）：
// - 长度单位：1 个后端画布单位 = 1 cm；前端统一用 cm。
// - 前端把所有房间拼在同一张“整屋画布”上显示，房间在整屋中的位置 origin 存在该房间的 layout JSON 里。
// - 前端家具坐标 x/y 是**中心点**（便于绕中心旋转）；后端家具 x/y 是房间内的**左上角**，保存时换算。
// - 业务 ID 一律用字符串保存；后端返回的数字 ID 转成字符串，未保存的新对象以 "new-" 开头。

export type CapabilityType = "bool" | "number" | "enum";

export interface CapabilitySpec {
  /** 能力键，与后端 device_types.capabilities_json 的键一致：power / brightness / targetTemperature / mode / position … */
  key: string;
  label: string;
  dataType: CapabilityType;
  min?: number;
  max?: number;
  unit?: string;
  /** 枚举取值（后端原值，如 COOL） */
  options?: string[];
  /** 枚举取值的中文显示 */
  optionLabels?: Record<string, string>;
  /** 是否可写；传感器类一律只读 */
  writable: boolean;
}

export interface FurnitureType {
  modelHeight?: number;
  elevation?: number;
  /** 类型代码，与后端 furniture_types.code 一致：BED / AC / LIGHT … */
  typeId: string;
  name: string;
  /** 前端展示分类：照明 / 温控 / 遮阳 / 安防 / 感知 / 家具 */
  category: string;
  /** 后端原始分类（家具 / 设备） */
  backendCategory?: string;
  defaultSize: { w: number; h: number };
  capabilities: CapabilitySpec[];
  /** 关联的设备类型代码，纯家具为空 */
  deviceType?: string;
}

export interface Room {
  id: string;
  name: string;
  /** 房间左上角在整屋画布中的位置（cm） */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Wall {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
}

export interface FurnitureItem {
  modelHeight?: number;
  elevation?: number;
  id: string;
  typeId: string;
  roomId: string;
  /** 中心点（整屋坐标，cm） */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 角度，0～345，步长 15° */
  rotation: number;
  deviceId?: string;
  name?: string;
}

/** 门 / 窗（路线 B 新增：来自 Home3D 的门窗图元，保存在房间 layout_json 的 doors / windows 数组里） */
export type OpeningKind = "door" | "window";

export interface Opening {
  id: string;
  kind: OpeningKind;
  /** 所在房间（按中心点判断） */
  roomId: string;
  /** 中心点（整屋坐标，cm） */
  x: number;
  y: number;
  /** 沿墙宽度、厚度（cm） */
  w: number;
  h: number;
  rotation: number;
  /** 3D 高度（cm）：门 210，窗 120 */
  height3d: number;
  /** 离地高度（cm）：门 0，窗台 90 */
  elevation: number;
  name?: string;
  /** 吸附的墙体 ID（Home3D 依赖引擎：墙移动时门窗跟着动） */
  attachedTo?: string | null;
}

export interface Layout {
  unit: "cm";
  canvas: { width: number; height: number };
  rooms: Room[];
  walls: Wall[];
  furniture: FurnitureItem[];
  openings: Opening[];
  /** 每个房间读取时的布局版本号，保存时用来检测并发修改 */
  roomVersions: Record<string, number>;
  savedAt?: string;
}

export interface Device {
  deviceId: string;
  name: string;
  /** 设备类型代码：AC / LIGHT / CURTAIN / SENSOR */
  typeId: string;
  roomId: string;
  online: boolean;
  state: Record<string, string | number | boolean>;
  updatedAt: string;
}

export type CommandStatus = "PENDING" | "DISPATCHED" | "SUCCESS" | "FAILED" | "TIMEOUT";

export interface CommandResult {
  requestId: string;
  deviceId: string;
  capability: string;
  value: string | number | boolean;
  status: CommandStatus;
  message: string;
  actualValue?: string | number | boolean;
  updatedAt: string;
}

export interface RoomSample {
  roomId: string;
  temperature?: number;
  humidity?: number;
  sampledAt?: string;
  sensorId?: string;
}

export interface HouseData {
  types: FurnitureType[];
  layout: Layout;
  devices: Device[];
}

/** child = 子女（配置）；elder = 老人（查看与日常控制） */
export type Role = "child" | "elder";

export interface Session {
  role: Role;
  username: string;
  displayName: string;
}
