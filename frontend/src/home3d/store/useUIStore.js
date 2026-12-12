import { create } from 'zustand';

// [本组修改·路线B] fork 自 Home3D（lohith9/Home_View@392bb92）frontend/src/store/useUIStore.js。
// 改动：去掉 Vastu、楼层、英制单位；新增 readOnly（老人视图只读）、画房间工具、设备图层、夜景、fitRequest（加载后自动适配视图）。

export const useUIStore = create((set) => ({
  viewMode: '2D',
  setViewMode: (mode) => set({ viewMode: mode }),

  // 老人视图：只能选中与控制设备，不能编辑平面图
  readOnly: false,
  setReadOnly: (readOnly) =>
    set({ readOnly, isDrawingWall: false, isDrawingRoom: false, isMeasuring: false, dragItem: null }),

  // 设备图层：在 2D / 3D 上叠加设备实时状态
  showDeviceLayer: true,
  toggleDeviceLayer: () => set((state) => ({ showDeviceLayer: !state.showDeviceLayer })),

  // 夜景：调暗环境光，便于观察灯光效果
  nightMode: false,
  toggleNightMode: () => set((state) => ({ nightMode: !state.nightMode })),

  // 递增一次 = 请求 2D 画布“适配视图”（加载完成后使用）
  fitRequest: 0,
  requestFit: () => set((state) => ({ fitRequest: state.fitRequest + 1 })),

  activeTab: 'structure',
  setActiveTab: (tab) => set({ activeTab: tab }),

  pan: { x: 0, y: 0 },
  setPan: (pan) => set({ pan }),

  zoom: 1,
  setZoom: (zoom) => set({ zoom }),

  dragItem: null,
  setDragItem: (item) => set({ dragItem: item }),
  beginPaletteDrag: (item) =>
    set({
      dragItem: item,
      isDrawingWall: false,
      isDrawingRoom: false,
      isMeasuring: false,
      measurePoints: [],
      snapGuides: [],
    }),
  clearPaletteDrag: () => set({ dragItem: null }),

  isDrawingWall: false,
  setIsDrawingWall: (val) =>
    set((state) => ({
      isDrawingWall: val,
      isDrawingRoom: val ? false : state.isDrawingRoom,
      dragItem: val ? null : state.dragItem,
      isMeasuring: val ? false : state.isMeasuring,
      measurePoints: val ? [] : state.measurePoints,
      snapGuides: val ? [] : state.snapGuides,
    })),
  toggleWallDrawing: () =>
    set((state) => ({
      isDrawingWall: !state.isDrawingWall,
      isDrawingRoom: false,
      dragItem: null,
      isMeasuring: false,
      measurePoints: [],
      snapGuides: [],
    })),

  // 画房间（本组新增）：在画布上拖出矩形，松手后命名
  isDrawingRoom: false,
  toggleRoomDrawing: () =>
    set((state) => ({
      isDrawingRoom: !state.isDrawingRoom,
      isDrawingWall: false,
      dragItem: null,
      isMeasuring: false,
      measurePoints: [],
      snapGuides: [],
    })),

  // Measurement tool
  isMeasuring: false,
  setIsMeasuring: (val) =>
    set((state) => ({
      isMeasuring: val,
      isDrawingWall: val ? false : state.isDrawingWall,
      isDrawingRoom: val ? false : state.isDrawingRoom,
      dragItem: val ? null : state.dragItem,
      measurePoints: val ? state.measurePoints : [],
      snapGuides: val ? state.snapGuides : [],
    })),
  measurePoints: [], // [{x,y}, {x,y}]
  setMeasurePoints: (pts) => set({ measurePoints: pts }),

  // Snap guides for visual feedback
  snapGuides: [], // [{type:'v'|'h', pos: number}]
  setSnapGuides: (guides) => set({ snapGuides: guides }),

  // Active interaction mode
  interactionMode: 'select', // 'select' | 'resize' | 'rotate'
  setInteractionMode: (mode) => set({ interactionMode: mode }),

  cancelActiveTool: () =>
    set({
      dragItem: null,
      isDrawingWall: false,
      isDrawingRoom: false,
      isMeasuring: false,
      measurePoints: [],
      snapGuides: [],
      interactionMode: 'select',
    }),
}));
