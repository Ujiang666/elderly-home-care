// 类型声明（本组编写）。实现文件 constraintEngine.js 来自 Home3D 原样复制，来源见同目录 README.md。
import type { EngineObject, Guide } from "./types";

export function resolveConstraints(
  rawX: number,
  rawY: number,
  options?: { excludeId?: string | null; objectType?: string; objects?: EngineObject[]; gridSize?: number },
): { x: number; y: number; guides: Guide[]; attachment: { wallId: string; t: number; type: string } | null };

export function resolveWallEndpoint(
  rawX: number,
  rawY: number,
  objects: EngineObject[],
  excludeId: string | null,
  gridSize?: number,
): { x: number; y: number; guides: Guide[]; connectedTo: { wallId: string } | null };

export function constrainAngle(degrees: number, step?: number): number;

declare const _default: { resolveConstraints: typeof resolveConstraints; resolveWallEndpoint: typeof resolveWallEndpoint; constrainAngle: typeof constrainAngle };
export default _default;
