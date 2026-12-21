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
  sketch?: string;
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
  polygon?: [number,number][];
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

// ============================================================================
// 第 14 周：场景（F5）、温度关怀（F5 + E1）、照明与关怀提醒（E1）
// 字段约定见 任务与文档/06-第14周接口约定.md；后端返回的数字 ID 一律转成字符串。
// ============================================================================

export type SceneTriggerType = "MANUAL" | "SCHEDULE" | "SENSOR";
/** 传感器触发条件：某房间有人 / 无人持续 minutes 分钟 */
export type SceneCondition = "PRESENCE" | "NO_PRESENCE";

export interface SceneTrigger {
  type: SceneTriggerType;
  /** SCHEDULE：每天 HH:MM（按模拟时间） */
  time?: string;
  /** SENSOR */
  roomId?: string;
  condition?: SceneCondition;
  minutes?: number;
}

export interface SceneAction {
  deviceId: string;
  capability: string;
  /** useTarget 为真时忽略 value，由后端按房间动态目标温度填入（仅空调 targetTemperature） */
  value: string | number | boolean | null;
  useTarget?: boolean;
  /** 相对上一条动作的延时（秒） */
  delaySeconds: number;
}

export interface Scene {
  quick?: boolean;
  id: string;
  /** HOME / AWAY / SLEEP 为预置场景；自建场景为 CUSTOM-xxx */
  code: string;
  name: string;
  enabled: boolean;
  builtin: boolean;
  trigger: SceneTrigger;
  actions: SceneAction[];
  updatedAt?: string;
}

export type SceneStepStatus = CommandStatus | "SKIPPED" | "REJECTED" | "WAITING";

export interface SceneStepResult {
  index: number;
  deviceId: string;
  deviceName: string;
  roomName?: string;
  capability: string;
  value: string | number | boolean | null;
  status: SceneStepStatus;
  /** 失败、超时、跳过、拒绝的原因；成功时可为空 */
  reason: string;
  requestId?: string;
  actualValue?: string | number | boolean | null;
}

export type SceneExecutionStatus = "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED";

export interface SceneExecution {
  executionId: string;
  sceneId: string;
  sceneName: string;
  status: SceneExecutionStatus;
  /** MANUAL / SCHEDULE / SENSOR */
  trigger: string;
  triggeredBy?: string;
  startedAt: string;
  finishedAt?: string;
  steps: SceneStepResult[];
  /** 后端给出的执行摘要与温控依据 */
  summary?: string;
}

/** 温控决策；PAUSED_* 表示暂停自动调节，MANUAL_ONLY 是第 13 周基线后端的返回值 */
export type ClimateAction =
  | "HEAT"
  | "COOL"
  | "DEHUMIDIFY"
  | "HOLD"
  | "VENTILATE"
  | "OFF"
  | "PAUSED_MANUAL"
  | "PAUSED_SENSOR"
  | "PAUSED_DEVICE"
  | "NO_DATA"
  | "MANUAL_ONLY";

export interface ClimateCommandInfo {
  requestId?: string;
  capability: string;
  value: string | number | boolean | null;
  status: string;
  at?: string;
  message?: string;
}

export interface ClimateStatus {
  roomId: string;
  action: ClimateAction;
  /** 当前是否由系统自动调节（未暂停） */
  automatic: boolean;
  temperature?: number;
  humidity?: number;
  sampledAt?: string;
  sensorOnline: boolean;
  stale: boolean;
  outdoorTemperature?: number;
  season?: string;
  lightLevel?: number;
  comfortMin?: number;
  comfortMax?: number;
  /** 策略计算的目标温度（不是空调回报值） */
  targetTemperature: number | null;
  hysteresis: number;
  scene?: string | null;
  reasons: string[];
  explanation: string;
  manualOverride: boolean;
  manualOverrideUntil: string | null;
  sensorId?: string;
  ranges?: Record<string,[number,number]>;
  acDeviceId?: string;
  lastCommand: ClimateCommandInfo | null;
  /** 后端判断时刻（与 manualOverrideUntil 同一时钟，可能是模拟时间） */
  evaluatedAt: string;
  /** 前端收到这份数据的本机时间，用于推算接管剩余时间 */
  receivedAt: number;
}

export interface CareSettings {
  /** 夜间时段 HH:MM */
  nightStart: string;
  nightEnd: string;
  /** 光照低于等于该值（0～100）算“光线暗” */
  nightLightLevel: number;
  /** 小夜灯亮度 % */
  nightLightBrightness: number;
  /** 连续无活动多少分钟后关小夜灯 */
  nightLightOffMinutes: number;
  /** 普通房间持续无人多少分钟后关灯 */
  vacancyOffMinutes: number;
  /** 白天连续无活动多少小时生成关怀提醒 */
  inactivityHours: number;
  extremeLow: number; extremeHigh: number; extremeMinutes: number; failureLimit: number;
  tempLow: number; tempHigh: number; humidityAlert: number; lowMinutes: number; highMinutes: number; humidMinutes: number; ineffectiveMinutes: number; minChange: number; pauseMinutes: number;
  /** 湿度高于该值（%）触发除湿 */
  humidityHigh: number;
  /** 手动接管默认时长（分钟） */
  takeoverMinutes: number;
}

export const DEFAULT_CARE_SETTINGS: CareSettings = {
  nightStart: "22:00",
  nightEnd: "06:00",
  nightLightLevel: 20,
  nightLightBrightness: 10,
  nightLightOffMinutes: 2,
  vacancyOffMinutes: 15,
  inactivityHours: 3,
  extremeLow: 8, extremeHigh: 36, extremeMinutes: 5, failureLimit: 3,
  tempLow: 16, tempHigh: 30, humidityAlert: 80, lowMinutes: 10, highMinutes: 10, humidMinutes: 10, ineffectiveMinutes: 30, minChange: 0.5, pauseMinutes: 5,
  humidityHigh: 70,
  takeoverMinutes: 60,
};

export type AlertType = "AC_FAILED" | "TEMP_EXTREME" | "TEMP_LOW" | "TEMP_HIGH" | "HUMID_HIGH" | "AC_WEAK" | "CLIMATE_PAUSED" | "GAS" | "INACTIVITY" | "DEVICE_OFFLINE" | "NIGHT_LIGHT";
export type AlertLevel = "URGENT" | "WARN" | "INFO";

export interface CareAlert {
  silent?: boolean;
  falsePositiveBy?: string;
  id: string;
  type: AlertType;
  level: AlertLevel;
  roomId?: string;
  roomName?: string;
  deviceId?: string;
  deviceName?: string;
  message: string;
  reason: string;
  /** 首次发生 / 最近一次上报（持续异常期间只更新这两个字段和 count，不新增提醒） */
  firstAt: string;
  lastAt: string;
  count: number;
  /** OPEN 未处理；READ 当前账号已读；RESOLVED 异常已结束 */
  status: "OPEN" | "READ" | "RESOLVED";
  resolvedAt?: string;
}

export interface EnvironmentInfo {
  outdoorTemperature?: number;
  season?: string;
  lightLevel?: number;
  /** 模拟时钟（模拟器上报）；没有时为空 */
  simTime?: string;
  updatedAt?: string;
}
