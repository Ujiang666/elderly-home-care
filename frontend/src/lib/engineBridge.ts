// 本项目布局 ⇄ Home3D 引擎（src/engine/home3d，按指导书 4.3 路线 C 复用）的桥接层。
// 引擎坐标同样以中心点 + 宽高描述图元、墙用 start/end，单位在本项目中按厘米解释。
import { rotatedBounds } from "../api/adapter";
import { checkCollision } from "../engine/home3d/collisionEngine";
import { constrainAngle, resolveWallEndpoint } from "../engine/home3d/constraintEngine";
import type { EngineObject, Guide } from "../engine/home3d/types";
import type { FurnitureItem, FurnitureType, Layout, Room } from "../types";

export type { Guide };

/** 只有落地家具参与碰撞；设备类（灯、空调、窗帘、传感器）挂墙或吸顶，允许与家具、墙重叠 */
export function isFloorItem(item: FurnitureItem, types: FurnitureType[]): boolean {
  const t = types.find((x) => x.typeId === item.typeId);
  return !!t && !t.deviceType;
}

/** 旋转后的外接矩形作为 AABB 尺寸（引擎只支持轴对齐矩形，结果偏保守） */
function engineItem(f: FurnitureItem) {
  const b = rotatedBounds(f);
  return { id: f.id, type: "furniture", x: f.x, y: f.y, width: b.right - b.left, height: b.bottom - b.top };
}

export function toEngineObjects(layout: Layout, types: FurnitureType[], opts: { furniture: boolean }): EngineObject[] {
  const objects: EngineObject[] = layout.walls.map((w) => ({ id: w.id, type: "wall", start: [w.x1, w.y1], end: [w.x2, w.y2], thickness: w.thickness }));
  if (opts.furniture) for (const f of layout.furniture) if (isFloorItem(f, types)) objects.push(engineItem(f));
  return objects;
}

/**
 * 墙 / 房间端点吸附：Home3D resolveWallEndpoint —— 15 cm 内吸附已有墙端点（角点），
 * 否则吸附网格，并与附近墙体的端点/中点对齐（12 cm 内），返回引导线。
 * 只传墙体、不传家具：引擎的边缘对齐会把墙端点拉到家具边缘上，对户型结构没有意义。
 */
export function snapWallPoint(p: { x: number; y: number }, layout: Layout, types: FurnitureType[], grid: number) {
  const r = resolveWallEndpoint(p.x, p.y, toEngineObjects(layout, types, { furniture: false }), null, grid);
  return { x: Math.round(r.x), y: Math.round(r.y), guides: r.guides, corner: r.connectedTo !== null };
}

export const snapAngle = (deg: number) => ((constrainAngle(deg, 15) % 360) + 360) % 360;

export type CollisionResult =
  | { status: "free" }
  | { status: "pushed"; x: number; y: number; others: string[] }
  | { status: "blocked"; others: string[] };

/**
 * 落位避让（需求规格 UC-F3“落位时吸附网格、避让碰撞”）：Home3D checkCollision 检测与墙体、其他落地家具的 AABB 重叠，
 * 并按最小位移推出。推出后仍在本房间内且不再碰撞 → pushed；否则 → blocked（调用方提示“此处已有家具”并放回原处）。
 */
export function resolveCollision(item: FurnitureItem, layout: Layout, types: FurnitureType[], room: Room | undefined): CollisionResult {
  if (!isFloorItem(item, types)) return { status: "free" };
  const objects = toEngineObjects(layout, types, { furniture: true });
  const me = engineItem(item);
  const nameOf = (id: string) => layout.furniture.find((f) => f.id === id)?.name ?? (layout.walls.some((w) => w.id === id) ? "墙体" : id);
  const first = checkCollision(item.x, item.y, me, objects, item.id);
  if (!first.collides) return { status: "free" };
  const others = [...new Set(first.collidingIds.map(nameOf))];
  const x = Math.round(first.x), y = Math.round(first.y);
  const moved = { ...item, x, y };
  const b = rotatedBounds(moved);
  const inRoom = !!room && b.left >= room.x && b.top >= room.y && b.right <= room.x + room.w && b.bottom <= room.y + room.h;
  const again = checkCollision(x, y, me, objects, item.id);
  if (inRoom && !again.collides) return { status: "pushed", x, y, others };
  return { status: "blocked", others };
}
