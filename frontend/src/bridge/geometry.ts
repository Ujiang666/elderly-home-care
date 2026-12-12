// Home3D 编辑器里用到的本项目业务规则（纯函数）：房间、墙体归属、设备自动关联。
import { roomsOfWall } from "../api/adapter";
import type { Device } from "../types";
import { roomAt, roomsOf, type DesignObject } from "./designAdapter";

export { roomAt, roomsOf };

/** 画房间的矩形是否合法；不合法返回原因 */
export function checkRoomRect(objects: DesignObject[], r: { x: number; y: number; w: number; h: number }): string | null {
  if (r.w < 100 || r.h < 100) return "房间至少 1 m × 1 m";
  if (r.w > 10000 || r.h > 10000) return "房间边长不能超过 100 m";
  if (r.x < 0 || r.y < 0) return "房间不能超出画布左上边界（坐标不能为负）";
  const overlap = roomsOf(objects).find((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h);
  return overlap ? `与「${overlap.name}」重叠，请贴边画或换个位置` : null;
}

/** 后端按房间保存墙体：墙的两个端点必须落在同一个房间内（含边界） */
export function wallFitsRoom(objects: DesignObject[], start: [number, number], end: [number, number]): boolean {
  const wall = { id: "", x1: start[0], y1: start[1], x2: end[0], y2: end[1], thickness: 12 };
  return roomsOfWall(roomsOf(objects), wall).length > 0;
}

/** 墙的方向角（度），门窗吸附到墙上时转成与墙平行 */
export function wallAngle(wall: DesignObject): number {
  if (!wall.start || !wall.end) return 0;
  const deg = (Math.atan2(wall.end[1] - wall.start[1], wall.end[0] - wall.start[0]) * 180) / Math.PI;
  return ((Math.round(deg / 15) * 15) % 180 + 180) % 180;
}

/** 同房间、同类型、还没有图元的设备（布放设备类图元时自动关联） */
export function freeDevice(objects: DesignObject[], devices: Device[], deviceType: string | undefined, roomId: string | undefined, exceptObjectId?: string): Device | undefined {
  if (!deviceType || !roomId) return undefined;
  const linked = new Set(objects.filter((o) => o.id !== exceptObjectId && o.deviceId).map((o) => o.deviceId));
  return devices.find((d) => d.typeId === deviceType && d.roomId === roomId && !linked.has(d.deviceId));
}

/** 可供某图元选择的设备：同房间同类型，且未被其他图元关联 */
export function bindableDevices(objects: DesignObject[], devices: Device[], obj: DesignObject, roomId: string | undefined): Device[] {
  if (!obj.deviceType || !roomId) return [];
  const linked = new Set(objects.filter((o) => o.id !== obj.id && o.deviceId).map((o) => o.deviceId));
  return devices.filter((d) => d.typeId === obj.deviceType && d.roomId === roomId && !linked.has(d.deviceId));
}
