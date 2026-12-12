// Home3D 引擎使用的对象结构（本组根据其源码整理，用于类型检查）
export interface EngineWall {
  id: string;
  type: "wall";
  start: [number, number];
  end: [number, number];
  thickness?: number;
}
export interface EngineItem {
  id: string;
  type: string; // furniture / door / window
  /** 中心点 */
  x: number;
  y: number;
  width: number;
  height: number;
}
export type EngineObject = EngineWall | EngineItem;

/** 吸附引导线：v/h 为竖线/横线（pos 为坐标），attach 为门窗贴墙连线 */
export type Guide = { type: "v" | "h"; pos: number } | { type: "attach"; x1: number; y1: number; x2: number; y2: number; wallId: string };
