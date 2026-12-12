// 类型声明（本组编写）。实现文件 collisionEngine.js 来自 Home3D 原样复制，来源见同目录 README.md。
import type { EngineObject } from "./types";

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function checkCollision(
  x: number,
  y: number,
  movingObj: { type: string; width: number; height: number },
  objects: EngineObject[],
  excludeId: string | null,
): { collides: boolean; x: number; y: number; collidingIds: string[] };

export function isPositionValid(x: number, y: number, movingObj: { type: string; width: number; height: number }, objects: EngineObject[], excludeId: string | null): boolean;

export function getObjectBounds(obj: EngineObject): Bounds;

declare const _default: { checkCollision: typeof checkCollision; isPositionValid: typeof isPositionValid; getObjectBounds: typeof getObjectBounds };
export default _default;
