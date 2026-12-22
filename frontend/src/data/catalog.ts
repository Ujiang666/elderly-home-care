// 家具库展示用的静态目录：能力中文名、分类映射、每类示意图（SVG 简笔画）。
// 后端 furniture_types 只有 code/name/category/尺寸/deviceType，这里补足前端展示需要的信息。
// 需求规格 UC-F2 E4：每类至少一张示意图。规则：先按类型代码找专属示意图，找不到就用所属分类的示意图，
// 所以后端新增类型也一定有图可显示；sketchFor() 永远不返回空。

export const CATEGORIES = ["照明", "温控", "遮阳", "安防", "感知", "家具"] as const;

/** 设备类型代码 → 前端分类 */
const DEVICE_CATEGORY: Record<string, string> = {
  LIGHT: "照明",
  AC: "温控",
  CURTAIN: "遮阳",
  SENSOR: "感知",
  GAS_ALARM: "安防",
  SMOKE_ALARM: "安防",
  DOOR_SENSOR: "安防",
  PRESENCE: "感知",
};

export function categoryOf(deviceType: string | null | undefined, backendCategory?: string): string {
  if (deviceType && DEVICE_CATEGORY[deviceType]) return DEVICE_CATEGORY[deviceType];
  if (backendCategory && (CATEGORIES as readonly string[]).includes(backendCategory)) return backendCategory;
  if (deviceType) return "感知";
  return "家具";
}

export const CAPABILITY_LABELS: Record<string, string> = {
  fanSpeed: "风速", colorTemperature: "色温",
  power: "开关",
  brightness: "亮度",
  targetTemperature: "目标温度",
  mode: "模式",
  position: "开合度",
  temperature: "温度",
  humidity: "湿度",
  presence: "有人",
  activityLevel: "活动等级",
  alarm: "燃气报警",
  selfTest: "自检",
};

export const ENUM_LABELS: Record<string, string> = {
  LOW: "低速", MEDIUM: "中速", HIGH: "高速",
  COOL: "制冷",
  HEAT: "制热",
  AUTO: "自动",
  FAN: "送风",
  DRY: "除湿",
};

export const CATEGORY_COLOR: Record<string, { fill: string; line: string }> = {
  照明: { fill: "#fef6dc", line: "#c28a12" },
  温控: { fill: "#e2edfd", line: "#2f6fd6" },
  遮阳: { fill: "#e0f2fe", line: "#0277b5" },
  安防: { fill: "#fee9e9", line: "#c62828" },
  感知: { fill: "#efe7fd", line: "#6d35d6" },
  家具: { fill: "#eceff4", line: "#7b8798" },
};

// ---- 示意图（64×64 线稿，stroke 用 currentColor 以便着色） ----
const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const SKETCH_BY_TYPE: Record<string, string> = {
  BED: svg(
    '<rect x="8" y="10" width="48" height="46" rx="4"/><rect x="13" y="15" width="16" height="10" rx="3"/><rect x="35" y="15" width="16" height="10" rx="3"/><path d="M8 32h48"/>',
  ),
  SOFA: svg(
    '<rect x="6" y="22" width="52" height="24" rx="5"/><path d="M6 30h52"/><rect x="2" y="24" width="8" height="22" rx="3"/><rect x="54" y="24" width="8" height="22" rx="3"/><path d="M24 30v16M40 30v16"/>',
  ),
  TABLE: svg('<rect x="10" y="18" width="44" height="28" rx="3"/><circle cx="20" cy="12" r="4"/><circle cx="44" cy="12" r="4"/><circle cx="20" cy="52" r="4"/><circle cx="44" cy="52" r="4"/>'),
  TOILET: svg('<rect x="12" y="5" width="40" height="14" rx="4"/><ellipse cx="32" cy="39" rx="17" ry="20"/><ellipse cx="32" cy="39" rx="11" ry="14"/><path d="M29 12h6"/>'),
  WARDROBE: svg('<rect x="10" y="8" width="44" height="48" rx="2"/><path d="M32 8v48"/><path d="M27 30v6M37 30v6"/><path d="M14 56v4M50 56v4"/>'),
  AC: svg(
    '<rect x="6" y="14" width="52" height="20" rx="5"/><path d="M12 28h40"/><path d="M20 42c0 4-3 4-3 8M32 42c0 4-3 4-3 8M44 42c0 4-3 4-3 8"/>',
  ),
  LIGHT: svg(
    '<circle cx="32" cy="30" r="12"/><path d="M27 42v6h10v-6"/><path d="M32 8v6M14 14l4 4M50 14l-4 4M10 30h6M48 30h6"/>',
  ),
  CURTAIN: svg('<path d="M6 10h52"/><path d="M10 10c4 10-4 20 0 30s-2 10 0 14"/><path d="M22 10c4 10-4 20 0 30s-2 10 0 14"/><path d="M54 10c-4 10 4 20 0 30s2 10 0 14"/><path d="M42 10c-4 10 4 20 0 30s2 10 0 14"/>'),
  SENSOR: svg('<rect x="14" y="10" width="36" height="44" rx="6"/><path d="M28 20v16"/><circle cx="28" cy="40" r="5"/><path d="M38 22h6M38 30h6M38 38h4"/>'),
  PRESENCE: svg('<circle cx="32" cy="36" r="6"/><path d="M20 24a17 17 0 0 1 24 0M14 18a25 25 0 0 1 36 0"/><path d="M32 42v14M24 56h16"/>'),
  GAS_ALARM: svg('<circle cx="32" cy="34" r="20"/><path d="M32 22v14"/><circle cx="32" cy="44" r="1.5"/><path d="M24 8h16"/>'),
};

const SKETCH_BY_CATEGORY: Record<string, string> = {
  照明: SKETCH_BY_TYPE.LIGHT,
  温控: SKETCH_BY_TYPE.AC,
  遮阳: SKETCH_BY_TYPE.CURTAIN,
  安防: svg('<path d="M32 6l20 8v16c0 14-9 22-20 28C21 52 12 44 12 30V14z"/><path d="M24 32l6 6 11-12"/>'),
  感知: SKETCH_BY_TYPE.SENSOR,
  家具: svg('<rect x="10" y="20" width="44" height="16" rx="3"/><path d="M14 36v16M50 36v16M10 28h44"/>'),
};

/** 返回某类型的示意图 SVG 文本；找不到专属图时用分类图，保证每类至少一张 */
export function sketchFor(typeId: string, category: string): string {
  return SKETCH_BY_TYPE[typeId] ?? SKETCH_BY_CATEGORY[category] ?? SKETCH_BY_CATEGORY["家具"];
}

/** 给 <img> / Canvas 用的 data URL，按分类线条色着色 */
export function sketchDataUrl(typeId: string, category: string): string {
  const color = CATEGORY_COLOR[category]?.line ?? "#7b8798";
  const text = sketchFor(typeId, category).replace(/currentColor/g, color);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}
