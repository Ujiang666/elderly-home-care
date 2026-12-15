import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { useDesignStore } from '../../store/useDesignStore';
import { useUIStore } from '../../store/useUIStore';
import { resolveConstraints, resolveWallEndpoint, constrainAngle } from '../../engine/constraintEngine';
import { checkCollision } from '../../engine/collisionEngine';
import { propagateWallMove, shouldDetach } from '../../engine/dependencyEngine';
// [本组修改·路线B] 以下为本项目桥接模块：房间规则、设备实时状态、设备示意图
import { useHouseStore, notify } from '../../../bridge/useHouseStore';
import { deviceVisual, TONE_STYLE } from '../../../bridge/deviceVisual';
import { checkRoomRect, wallFitsRoom } from '../../../bridge/geometry';
import { categoryOf, sketchDataUrl } from '../../../data/catalog';

// [本组修改] 1 单位 = 1 cm。按需求规格：主网格 0.5 m，按住 Alt 切换 10 cm；设备类图元（贴墙/吸顶）用 10 cm 网格。
const GRID = 50;
const FINE_GRID = 10;
const DEVICE_GRID = 10;
const HANDLE_SIZE = 8;
const ROTATION_HANDLE_OFFSET = 30;
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.15; // for button clicks

const snap = (value, grid = GRID) => Math.round(value / grid) * grid;
const gridFor = (event, objType) => {
  if (objType === 'device') return event?.altKey ? 1 : DEVICE_GRID;
  return event?.altKey ? FINE_GRID : GRID;
};

export default function Canvas2D() {
  const {
    objects,
    addObject,
    selectObject,
    toggleSelect,
    selectMultiple,
    updateObject,
    selectedIds,
    clearSelection,
    _pushHistory,
  } = useDesignStore();
  const {
    pan,
    setPan,
    zoom,
    setZoom,
    isDrawingWall,
    snapGuides,
    setSnapGuides,
    isMeasuring,
    measurePoints,
    setMeasurePoints,
    dragItem,
    readOnly,
    isDrawingRoom,
    showDeviceLayer,
    fitRequest,
  } = useUIStore();
  // [本组修改] 设备实际状态与房间采样（服务端为准，只读）
  const devices = useHouseStore((s) => s.devices);
  const samples = useHouseStore((s) => s.samples);
  const types = useHouseStore((s) => s.types);

  // [本组修改] 房间不参与吸附 / 碰撞；墙端点只吸附墙；只有落地家具参与碰撞（设备贴墙或吸顶，本就与家具重叠）
  const engineObjects = useMemo(() => objects.filter((o) => o.type !== 'room'), [objects]);
  const wallObjects = useMemo(() => objects.filter((o) => o.type === 'wall'), [objects]);
  const obstacles = useMemo(() => objects.filter((o) => o.type === 'wall' || o.type === 'furniture'), [objects]);

  const containerRef = useRef(null);
  const [isPanning, setIsPanning] = useState(false);
  const [draggingObjId, setDraggingObjId] = useState(null);
  const [drawingWallStart, setDrawingWallStart] = useState(null);
  const [currentMousePos, setCurrentMousePos] = useState(null);
  const [resizing, setResizing] = useState(null);
  const [resizeStart, setResizeStart] = useState(null);
  const [rotating, setRotating] = useState(null);
  const [rotateCenter, setRotateCenter] = useState(null);
  const [selectionBox, setSelectionBox] = useState(null);
  const [measureStart, setMeasureStart] = useState(null);
  const [measureEnd, setMeasureEnd] = useState(null);
  const [hoveredObjId, setHoveredObjId] = useState(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [roomDraw, setRoomDraw] = useState(null); // [本组修改] 画房间时的矩形 {x1,y1,x2,y2}
  const localGuidesRef = useRef([]);

  const isPanningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0 });
  const draggingObjIdRef = useRef(null);
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const drawingWallStartRef = useRef(null);
  const currentMousePosRef = useRef(null);
  const dragStartRef = useRef(null);
  const dragSelectionOriginsRef = useRef({});
  const wallDragOriginRef = useRef(null);
  const activePointerIdRef = useRef(null);
  const spaceHeldRef = useRef(false);

  const capturePointer = useCallback((event) => {
    if (!containerRef.current || event.pointerId == null) return;
    activePointerIdRef.current = event.pointerId;
    if (!containerRef.current.hasPointerCapture(event.pointerId)) {
      containerRef.current.setPointerCapture(event.pointerId);
    }
  }, []);

  const releasePointer = useCallback((pointerId = activePointerIdRef.current) => {
    if (!containerRef.current || pointerId == null) return;
    if (containerRef.current.hasPointerCapture(pointerId)) {
      containerRef.current.releasePointerCapture(pointerId);
    }
    if (activePointerIdRef.current === pointerId) {
      activePointerIdRef.current = null;
    }
  }, []);

  const resetTransientInteraction = useCallback(() => {
    setIsPanning(false);
    isPanningRef.current = false;
    setDrawingWallStart(null);
    drawingWallStartRef.current = null;
    setCurrentMousePos(null);
    currentMousePosRef.current = null;
    setDraggingObjId(null);
    draggingObjIdRef.current = null;
    setRotating(null);
    setRotateCenter(null);
    setResizing(null);
    setResizeStart(null);
    setMeasureStart(null);
    setMeasureEnd(null);
    setSelectionBox(null);
    setRoomDraw(null);
    setSnapGuides([]);
    dragStartRef.current = null;
    dragOffsetRef.current = { x: 0, y: 0 };
    panStartRef.current = { x: 0, y: 0 };
    dragSelectionOriginsRef.current = {};
    wallDragOriginRef.current = null;
    releasePointer();
  }, [releasePointer, setSnapGuides]);

  const getCanvasCoords = useCallback(
    (clientX, clientY) => {
      const rect = containerRef.current.getBoundingClientRect();
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom],
  );

  /**
   * smartSnap — wraps the constraint engine for drag operations.
   * Uses a local ref for guides during drag (perf: avoids store churn)
   * and flushes to the UI store so other components can read guides.
   */
  const smartSnap = useCallback(
    (x, y, excludeId, objectType = 'furniture', grid = GRID) => {
      const result = resolveConstraints(x, y, {
        excludeId,
        objectType,
        objects: engineObjects,
        gridSize: grid,
      });

      // Convert constraint-engine guides to the format the renderer expects
      const guides = result.guides
        .filter((g) => g.type === 'v' || g.type === 'h')
        .map((g) => ({ type: g.type, pos: g.pos }));

      // [本组修改] 引擎对家具只吸附 1 单位；没有对齐引导线的轴按本项目网格吸附
      let rx = result.x;
      let ry = result.y;
      if (!result.attachment && objectType !== 'wall') {
        if (!guides.some((g) => g.type === 'v')) rx = snap(x, grid);
        if (!guides.some((g) => g.type === 'h')) ry = snap(y, grid);
      }

      localGuidesRef.current = guides;
      setSnapGuides(guides);
      return { x: rx, y: ry, attachment: result.attachment };
    },
    [engineObjects, setSnapGuides],
  );

  useEffect(() => {
    if (!isDrawingWall && drawingWallStartRef.current) {
      setDrawingWallStart(null);
      drawingWallStartRef.current = null;
      setCurrentMousePos(null);
      currentMousePosRef.current = null;
      setSnapGuides([]);
    }
    if (!isMeasuring && measureStart) {
      setMeasureStart(null);
      setMeasureEnd(null);
    }
  }, [isDrawingWall, isMeasuring, measureStart, setSnapGuides]);

  const handleBackgroundPointerDown = (event) => {
    if (dragItem) return;

    const coords = getCanvasCoords(event.clientX, event.clientY);
    // Pan via: middle mouse, right mouse, Meta+drag, or Space+drag
    // [本组修改] Alt 留给“10 cm 细网格”，不再用于平移
    const shouldPan = event.button === 1 || event.button === 2 || event.metaKey || spaceHeldRef.current;
    if (shouldPan) {
      event.preventDefault();
      capturePointer(event);
      setIsPanning(true);
      isPanningRef.current = true;
      const nextPanStart = { x: event.clientX - pan.x, y: event.clientY - pan.y };
      panStartRef.current = nextPanStart;
      return;
    }

    if (event.button !== 0) return;

    // [本组修改] 老人视图只读：点空白处只取消选中
    if (readOnly) {
      clearSelection();
      return;
    }

    // [本组修改] 画房间：按下记录起点（网格吸附），拖动出矩形，松手后命名
    if (isDrawingRoom) {
      capturePointer(event);
      const g = gridFor(event, 'room');
      const p = { x: snap(coords.x, g), y: snap(coords.y, g) };
      setRoomDraw({ x1: p.x, y1: p.y, x2: p.x, y2: p.y });
      clearSelection();
      return;
    }

    if (isMeasuring) {
      capturePointer(event);
      const snappedPoint = { x: snap(coords.x), y: snap(coords.y) };
      if (!measureStart) {
        setMeasureStart(snappedPoint);
        setMeasureEnd(snappedPoint);
      } else {
        setMeasureEnd(snappedPoint);
        setMeasurePoints([measureStart, snappedPoint]);
        setMeasureStart(null);
        setMeasureEnd(null);
      }
      return;
    }

    if (isDrawingWall) {
      capturePointer(event);
      // Use constraint engine for wall endpoints (corner-snap + grid)
      const wallEndpoint = resolveWallEndpoint(coords.x, coords.y, wallObjects, null, gridFor(event, 'wall'));
      const nextPoint = [wallEndpoint.x, wallEndpoint.y];
      if (wallEndpoint.guides.length > 0) {
        setSnapGuides(wallEndpoint.guides.map((g) => ({ type: g.type, pos: g.pos })));
      }
      const existingStart = drawingWallStartRef.current;

      if (existingStart) {
        const [x1, y1] = existingStart;
        const [x2, y2] = nextPoint;
        if (Math.hypot(x2 - x1, y2 - y1) > 5) {
          // [本组修改] 后端按房间保存墙体：两端必须在同一个房间内
          if (!wallFitsRoom(objects, existingStart, nextPoint)) {
            notify('墙体两端都要在同一个房间内，跨房间请分段画', 'error');
            drawingWallStartRef.current = null;
            currentMousePosRef.current = null;
            setDrawingWallStart(null);
            setCurrentMousePos(null);
            setSnapGuides([]);
            return;
          }
          addObject({
            type: 'wall',
            name: 'Wall',
            start: existingStart,
            end: nextPoint,
            thickness: 12,
          });
          notify(`已添加墙体 ${Math.round(Math.hypot(x2 - x1, y2 - y1))} cm`);
          drawingWallStartRef.current = null;
          currentMousePosRef.current = null;
          setDrawingWallStart(null);
          setCurrentMousePos(null);
          setSnapGuides([]);
          clearSelection();
          return;
        }
      }

      const start = nextPoint;
      drawingWallStartRef.current = start;
      currentMousePosRef.current = start;
      setDrawingWallStart(start);
      setCurrentMousePos(start);
      clearSelection();
      return;
    }

    capturePointer(event);
    setSelectionBox({
      x1: coords.x,
      y1: coords.y,
      x2: coords.x,
      y2: coords.y,
      additive: event.shiftKey,
    });
  };

  const handlePointerMove = useCallback(
    (event) => {
      if (dragItem) return;
      if (activePointerIdRef.current != null && event.pointerId != null && event.pointerId !== activePointerIdRef.current) return;
      const coords = getCanvasCoords(event.clientX, event.clientY);

      if (isMeasuring && measureStart) {
        setMeasureEnd({ x: snap(coords.x), y: snap(coords.y) });
        return;
      }

      if (roomDraw) {
        const g = gridFor(event, 'room');
        setRoomDraw((current) => (current ? { ...current, x2: snap(coords.x, g), y2: snap(coords.y, g) } : null));
        return;
      }

      const activeDraggingObjId = draggingObjIdRef.current;

      if (activeDraggingObjId) {
        // Determine the object type for constraint-aware snapping
        const draggedObj = objects.find((o) => o.id === activeDraggingObjId);
        const objType = draggedObj?.type || 'furniture';

        const wallOrigin = wallDragOriginRef.current;
        if (wallOrigin) {
          const rawX = coords.x - dragOffsetRef.current.x;
          const rawY = coords.y - dragOffsetRef.current.y;
          const snapped = smartSnap(rawX, rawY, activeDraggingObjId, 'wall', gridFor(event, 'wall'));
          const deltaX = snapped.x - wallOrigin.midX;
          const deltaY = snapped.y - wallOrigin.midY;

          // Build old/new wall state for dependency propagation
          const oldWall = { start: wallOrigin.start, end: wallOrigin.end };
          const newWall = {
            start: [wallOrigin.start[0] + deltaX, wallOrigin.start[1] + deltaY],
            end: [wallOrigin.end[0] + deltaX, wallOrigin.end[1] + deltaY],
          };

          updateObject(activeDraggingObjId, {
            start: newWall.start,
            end: newWall.end,
          });

          // Parametric: propagate move to attached children (doors, windows)
          const childUpdates = propagateWallMove(activeDraggingObjId, oldWall, newWall, objects);
          for (const cu of childUpdates) {
            updateObject(cu.id, cu.updates);
          }

          return;
        }

        const snappedLead = smartSnap(
          coords.x - dragOffsetRef.current.x,
          coords.y - dragOffsetRef.current.y,
          activeDraggingObjId,
          objType,
          gridFor(event, objType),
        );
        const leadOrigin = dragStartRef.current || snappedLead;
        const deltaX = snappedLead.x - leadOrigin.x;
        const deltaY = snappedLead.y - leadOrigin.y;

        if (selectedIds.length > 1 && selectedIds.includes(activeDraggingObjId)) {
          for (const id of selectedIds) {
            const origin = dragSelectionOriginsRef.current[id];
            if (!origin) continue;
            updateObject(id, {
              x: origin.x + deltaX,
              y: origin.y + deltaY,
            });
          }
        } else {
          // Apply collision detection for non-wall objects
          let finalX = snappedLead.x;
          let finalY = snappedLead.y;

          // [本组修改] 只有落地家具做碰撞避让，障碍物只算墙和其他落地家具
          if (draggedObj && objType === 'furniture') {
            const collision = checkCollision(snappedLead.x, snappedLead.y, draggedObj, obstacles, activeDraggingObjId);
            if (collision.collides) {
              finalX = collision.x;
              finalY = collision.y;
            }
          }

          const update = { x: finalX, y: finalY };

          // For door/window: wall-attach or detach logic
          if (snappedLead.attachment) {
            update.attachedTo = snappedLead.attachment.wallId;
            // [本组修改] 门窗吸附到墙上时转成与墙平行
            const wall = objects.find((o) => o.id === snappedLead.attachment.wallId);
            if (wall) {
              const deg = (Math.atan2(wall.end[1] - wall.start[1], wall.end[0] - wall.start[0]) * 180) / Math.PI;
              update.rotation = ((Math.round(deg / 15) * 15) % 180 + 180) % 180;
            }
          } else if (draggedObj?.attachedTo) {
            // Check if we should detach (dragged too far from parent wall)
            const testObj = { ...draggedObj, x: finalX, y: finalY };
            if (shouldDetach(testObj, objects)) {
              update.attachedTo = null;
            }
          }

          updateObject(activeDraggingObjId, update);
        }

        return;
      }

      if (rotating) {
        const angle = Math.atan2(coords.y - rotateCenter.y, coords.x - rotateCenter.x) * (180 / Math.PI) + 90;
        updateObject(rotating, { rotation: constrainAngle(angle) });
        return;
      }

      if (resizing) {
        const { objId, corner, origX, origY, origW, origH } = resizing;
        const dx = coords.x - resizeStart.x;
        const dy = coords.y - resizeStart.y;

        let newWidth = origW;
        let newHeight = origH;
        let newX = origX;
        let newY = origY;

        // [本组修改] 改尺寸按 10 cm 取整
        if (corner.includes('r')) newWidth = snap(Math.max(FINE_GRID, origW + dx), FINE_GRID);
        if (corner.includes('l')) {
          newWidth = snap(Math.max(FINE_GRID, origW - dx), FINE_GRID);
          newX = origX + (origW - newWidth) / 2;
        }
        if (corner.includes('b')) newHeight = snap(Math.max(FINE_GRID, origH + dy), FINE_GRID);
        if (corner.includes('t')) {
          newHeight = snap(Math.max(FINE_GRID, origH - dy), FINE_GRID);
          newY = origY + (origH - newHeight) / 2;
        }

        updateObject(objId, {
          width: newWidth,
          height: newHeight,
          x: newX,
          y: newY,
        });
        return;
      }

      const wallStart = drawingWallStartRef.current;
      if (wallStart) {
        // Use constraint engine for corner-snap preview while drawing
        const wallEndpoint = resolveWallEndpoint(coords.x, coords.y, wallObjects, null, gridFor(event, 'wall'));
        let nextX = wallEndpoint.x;
        let nextY = wallEndpoint.y;

        if (event.shiftKey) {
          const deltaX = Math.abs(nextX - wallStart[0]);
          const deltaY = Math.abs(nextY - wallStart[1]);
          if (deltaX > deltaY) nextY = wallStart[1];
          else nextX = wallStart[0];
        }

        // Show corner-snap guides during preview
        if (wallEndpoint.guides.length > 0) {
          setSnapGuides(wallEndpoint.guides.map((g) => ({ type: g.type, pos: g.pos })));
        } else {
          setSnapGuides([]);
        }

        currentMousePosRef.current = [nextX, nextY];
        setCurrentMousePos([nextX, nextY]);
        return;
      }

      if (isPanningRef.current) {
        setPan({ x: event.clientX - panStartRef.current.x, y: event.clientY - panStartRef.current.y });
        return;
      }

      if (selectionBox) {
        setSelectionBox((current) => (current ? { ...current, x2: coords.x, y2: coords.y } : null));
      }
    },
    [
      dragItem,
      getCanvasCoords,
      isMeasuring,
      measureStart,
      roomDraw,
      obstacles,
      wallObjects,
      smartSnap,
      selectedIds,
      updateObject,
      rotating,
      rotateCenter,
      resizing,
      resizeStart,
      selectionBox,
      setPan,
      objects,
      setSnapGuides,
    ],
  );

  const handlePointerUp = useCallback(
    (event) => {
      if (dragItem) return;
      if (activePointerIdRef.current != null && event.pointerId != null && event.pointerId !== activePointerIdRef.current) return;

      // Wall drawing is click-based (click-start → click-end), NOT drag-based.
      // Do NOT commit wall on pointerUp — let handleBackgroundPointerDown handle it.
      // Just keep the preview alive while the user moves toward the second click.
      if (drawingWallStartRef.current) {
        releasePointer(event.pointerId);
        return;
      }

      // [本组修改] 画房间：松手后校验矩形，合法则弹出命名对话框（App 里创建房间与四面外墙）
      if (roomDraw) {
        const rect = {
          x: Math.min(roomDraw.x1, roomDraw.x2),
          y: Math.min(roomDraw.y1, roomDraw.y2),
          w: Math.abs(roomDraw.x2 - roomDraw.x1),
          h: Math.abs(roomDraw.y2 - roomDraw.y1),
        };
        setRoomDraw(null);
        releasePointer(event.pointerId);
        if (rect.w < 5 && rect.h < 5) return;
        const problem = checkRoomRect(objects, rect);
        if (problem) notify(problem, 'error');
        else useHouseStore.getState().set({ roomDraft: rect });
        return;
      }

      if (draggingObjIdRef.current) {
        setDraggingObjId(null);
        draggingObjIdRef.current = null;
        dragStartRef.current = null;
        dragOffsetRef.current = { x: 0, y: 0 };
        dragSelectionOriginsRef.current = {};
        wallDragOriginRef.current = null;
        setSnapGuides([]);
        releasePointer(event.pointerId);
        return;
      }

      if (rotating) {
        setRotating(null);
        setRotateCenter(null);
        releasePointer(event.pointerId);
        return;
      }

      if (resizing) {
        setResizing(null);
        setResizeStart(null);
        releasePointer(event.pointerId);
        return;
      }

      if (isPanningRef.current) {
        setIsPanning(false);
        isPanningRef.current = false;
        releasePointer(event.pointerId);
        return;
      }

      if (selectionBox) {
        const x1 = Math.min(selectionBox.x1, selectionBox.x2);
        const y1 = Math.min(selectionBox.y1, selectionBox.y2);
        const x2 = Math.max(selectionBox.x1, selectionBox.x2);
        const y2 = Math.max(selectionBox.y1, selectionBox.y2);
        const width = x2 - x1;
        const height = y2 - y1;

        if (width < 5 && height < 5) {
          if (!selectionBox.additive) clearSelection();
        } else {
          const ids = objects
            .filter((obj) => {
              if (obj.type === 'room') return false;
              if (obj.type === 'wall') {
                const midX = (obj.start[0] + obj.end[0]) / 2;
                const midY = (obj.start[1] + obj.end[1]) / 2;
                return midX >= x1 && midX <= x2 && midY >= y1 && midY <= y2;
              }

              const objX = obj.x || 0;
              const objY = obj.y || 0;
              return objX >= x1 && objX <= x2 && objY >= y1 && objY <= y2;
            })
            .map((obj) => obj.id);

          if (selectionBox.additive) {
            selectMultiple(Array.from(new Set([...selectedIds, ...ids])));
          } else {
            selectMultiple(ids);
          }
        }

        setSelectionBox(null);
        releasePointer(event.pointerId);
      }

      releasePointer(event.pointerId);
    },
    [
      dragItem,
      roomDraw,
      setSnapGuides,
      releasePointer,
      rotating,
      resizing,
      selectionBox,
      clearSelection,
      objects,
      selectMultiple,
      selectedIds,
    ],
  );

  const hasActiveInteraction = Boolean(
    isPanning ||
      draggingObjId ||
      drawingWallStart ||
      resizing ||
      rotating ||
      selectionBox ||
      roomDraw ||
      measureStart,
  );

  React.useEffect(() => {
    if (dragItem || !hasActiveInteraction) return undefined;

    const handleWindowMove = (event) => handlePointerMove(event);
    const handleWindowUp = (event) => handlePointerUp(event);

    window.addEventListener('mousemove', handleWindowMove);
    window.addEventListener('mouseup', handleWindowUp);

    return () => {
      window.removeEventListener('mousemove', handleWindowMove);
      window.removeEventListener('mouseup', handleWindowUp);
    };
  }, [dragItem, hasActiveInteraction, handlePointerMove, handlePointerUp]);

  /**
   * Cursor-centered zoom with trackpad normalization.
   * Supports both discrete mouse wheel and continuous trackpad gestures.
   * Uses the Figma formula: zoom toward cursor position.
   */
  const handleWheel = useCallback(
    (event) => {
      event.preventDefault();
      if (!containerRef.current) return;

      // If ctrlKey/metaKey is held, perform ZOOM
      if (event.ctrlKey || event.metaKey) {
        const rect = containerRef.current.getBoundingClientRect();
        const mouseX = event.clientX - rect.left;
        const mouseY = event.clientY - rect.top;

        // Trackpad pinch-zoom sends ctrlKey + deltaY; normalize for smooth feel
        const isTrackpad = Math.abs(event.deltaY) < 50;
        const sensitivity = isTrackpad ? 0.008 : 0.0025;
        const delta = -event.deltaY * sensitivity;
        const factor = Math.pow(2, delta);

        const nextZoom = Math.min(Math.max(MIN_ZOOM, zoom * factor), MAX_ZOOM);
        if (nextZoom === zoom) return;

        // Pan correction: keep the world point under cursor stable
        const scale = nextZoom / zoom;
        const nextPanX = mouseX - (mouseX - pan.x) * scale;
        const nextPanY = mouseY - (mouseY - pan.y) * scale;

        setZoom(nextZoom);
        setPan({ x: nextPanX, y: nextPanY });
      } else {
        // If no modifier is held, perform PAN (Figma default for scroll wheels / trackpad)
        // Shift + Wheel already translates to deltaX in modern browsers/trackpads
        setPan({
          x: pan.x - event.deltaX,
          y: pan.y - event.deltaY,
        });
      }
    },
    [zoom, pan, setZoom, setPan],
  );

  /**
   * Zoom in/out by a fixed step, centered on the canvas viewport center.
   * Used by toolbar buttons and keyboard shortcuts.
   */
  const nightMode = useUIStore(s => s.nightMode);
  const zoomByStep = useCallback(
    (direction) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;

      const factor = direction > 0 ? (1 + ZOOM_STEP) : (1 / (1 + ZOOM_STEP));
      const nextZoom = Math.min(Math.max(MIN_ZOOM, zoom * factor), MAX_ZOOM);
      if (nextZoom === zoom) return;

      const scale = nextZoom / zoom;
      const nextPanX = centerX - (centerX - pan.x) * scale;
      const nextPanY = centerY - (centerY - pan.y) * scale;
      setZoom(nextZoom);
      setPan({ x: nextPanX, y: nextPanY });
    },
    [zoom, pan, setZoom, setPan],
  );

  /**
   * Reset view: zoom=1, pan=0 with smooth transition.
   */
  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [setZoom, setPan]);

  /**
   * Fit all objects into the viewport with padding.
   */
  const fitToView = useCallback(() => {
    if (!containerRef.current || objects.length === 0) {
      resetView();
      return;
    }

    const rect = containerRef.current.getBoundingClientRect();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (const obj of objects) {
      if (obj.type === 'wall') {
        minX = Math.min(minX, obj.start[0], obj.end[0]);
        minY = Math.min(minY, obj.start[1], obj.end[1]);
        maxX = Math.max(maxX, obj.start[0], obj.end[0]);
        maxY = Math.max(maxY, obj.start[1], obj.end[1]);
      } else {
        const x = obj.x || 0;
        const y = obj.y || 0;
        const w = obj.width || 100;
        const h = obj.height || 100;
        minX = Math.min(minX, x - w / 2);
        minY = Math.min(minY, y - h / 2);
        maxX = Math.max(maxX, x + w / 2);
        maxY = Math.max(maxY, y + h / 2);
      }
    }

    const contentW = maxX - minX;
    const contentH = maxY - minY;
    if (contentW <= 0 || contentH <= 0) { resetView(); return; }

    const padding = 80;
    const scaleX = (rect.width - padding * 2) / contentW;
    const scaleY = (rect.height - padding * 2) / contentH;
    const fitZoom = Math.min(Math.max(MIN_ZOOM, Math.min(scaleX, scaleY)), MAX_ZOOM);

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const fitPanX = rect.width / 2 - centerX * fitZoom;
    const fitPanY = rect.height / 2 - centerY * fitZoom;

    setZoom(fitZoom);
    setPan({ x: fitPanX, y: fitPanY });
  }, [objects, setZoom, setPan, resetView]);

  // [本组修改] 加载完成后自动适配视图
  const fitRef = useRef(fitToView);
  fitRef.current = fitToView;
  useEffect(() => {
    if (!fitRequest) return undefined;
    const t = window.setTimeout(() => fitRef.current(), 30);
    return () => window.clearTimeout(t);
  }, [fitRequest]);

  const handleObjectPointerDown = (event, obj) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    if (obj.type === 'room' || obj.locked) return;

    // [本组修改] 老人视图：只能选中（用于设备控制），不能拖动
    if (readOnly) {
      selectObject(obj.id);
      return;
    }

    if (isMeasuring) {
      capturePointer(event);
      if (event.shiftKey) toggleSelect(obj.id);
      else selectObject(obj.id);
      return;
    }

    if (event.shiftKey) {
      toggleSelect(obj.id);
      return;
    }

    const nextSelection = selectedIds.includes(obj.id) ? selectedIds : [obj.id];

    if (!selectedIds.includes(obj.id)) selectObject(obj.id);

    _pushHistory();
    capturePointer(event);

    const coords = getCanvasCoords(event.clientX, event.clientY);

    // Wall drag: track the midpoint and original start/end
    if (obj.type === 'wall') {
      const midX = (obj.start[0] + obj.end[0]) / 2;
      const midY = (obj.start[1] + obj.end[1]) / 2;
      const nextOffset = {
        x: coords.x - midX,
        y: coords.y - midY,
      };
      dragOffsetRef.current = nextOffset;
      setDraggingObjId(obj.id);
      draggingObjIdRef.current = obj.id;
      wallDragOriginRef.current = {
        midX,
        midY,
        start: [...obj.start],
        end: [...obj.end],
      };
      return;
    }

    const nextOffset = {
      x: coords.x - (obj.x || 0),
      y: coords.y - (obj.y || 0),
    };
    dragOffsetRef.current = nextOffset;
    setDraggingObjId(obj.id);
    draggingObjIdRef.current = obj.id;
    dragStartRef.current = { x: obj.x || 0, y: obj.y || 0 };

    const origins = {};
    for (const id of nextSelection) {
      const selectedObj = objects.find((entry) => entry.id === id);
      if (!selectedObj || selectedObj.type === 'wall') continue;
      origins[id] = { x: selectedObj.x || 0, y: selectedObj.y || 0 };
    }
    dragSelectionOriginsRef.current = origins;
  };

  const handleResizeDown = (event, obj, corner) => {
    event.stopPropagation();
    capturePointer(event);
    _pushHistory();
    setResizing({
      objId: obj.id,
      corner,
      origW: obj.width || 100,
      origH: obj.height || 100,
      origX: obj.x || 0,
      origY: obj.y || 0,
    });
    setResizeStart(getCanvasCoords(event.clientX, event.clientY));
  };

  const handleRotateDown = (event, obj) => {
    event.stopPropagation();
    capturePointer(event);
    _pushHistory();
    setRotating(obj.id);
    setRotateCenter({ x: obj.x || 0, y: obj.y || 0 });
  };

  // [本组修改] 房间单独画在最底层；其余图元按 zIndex 排序
  const roomObjects = useMemo(() => objects.filter((o) => o.type === 'room'), [objects]);
  const sortedObjects = useMemo(
    () => objects.filter((o) => o.type !== 'room').sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)),
    [objects],
  );
  const deviceById = useMemo(() => new Map(devices.map((d) => [d.deviceId, d])), [devices]);
  const typeById = useMemo(() => new Map(types.map((t) => [t.typeId, t])), [types]);
  const sampleAt = (x, y) => {
    const room = roomObjects.find((r) => Math.abs(x - r.x) <= r.width / 2 && Math.abs(y - r.y) <= r.height / 2);
    return room ? samples.find((smp) => smp.roomId === (room.roomId ?? room.id)) : undefined;
  };
  // [本组修改] 文字按缩放反向放大，缩小查看整屋时也看得清
  const labelScale = Math.min(3, Math.max(0.7, 1 / zoom));
  const blockPointer = isDrawingWall || isDrawingRoom;

  const measurementUnit = useUIStore((state) => state.measurementUnit);
  const zoomPercent = Math.round(zoom * 100);
  const formatDistance = useCallback(
    (length) => {
      const meters = length / 100;
      return measurementUnit === 'imperial'
        ? `${(meters * 3.281).toFixed(2)}ft`
        : `${meters.toFixed(2)}m`;
    },
    [measurementUnit],
  );

  // Spacebar hold for panning + keyboard zoom shortcuts
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === ' ' && !e.repeat && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        spaceHeldRef.current = true;
        setSpaceHeld(true);
      }
      // Ctrl/Cmd + = / + to zoom in
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        zoomByStep(1);
      }
      // Ctrl/Cmd + - to zoom out
      if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        zoomByStep(-1);
      }
      // Ctrl/Cmd + 0 to reset view
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        resetView();
      }
      // Ctrl/Cmd + 1 to fit to view
      if ((e.ctrlKey || e.metaKey) && e.key === '1') {
        e.preventDefault();
        fitToView();
      }
    };
    const onKeyUp = (e) => {
      if (e.key === ' ') {
        spaceHeldRef.current = false;
        setSpaceHeld(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [zoomByStep, resetView, fitToView]);

  // Passive-false wheel listener for smooth zoom (React onWheel can't preventDefault)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [handleWheel]);

  let cursor = 'default';
  if (dragItem) cursor = 'copy';
  else if (isPanning) cursor = 'grabbing';
  else if (spaceHeld) cursor = 'grab';
  else if (isDrawingWall || isDrawingRoom || isMeasuring) cursor = 'crosshair';
  else if (resizing) cursor = 'nwse-resize';
  else if (rotating) cursor = 'grab';

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 w-full h-full overflow-hidden select-none"
      data-testid="canvas-2d"
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={resetTransientInteraction}
      onPointerLeave={() => setHoveredObjId(null)}
      onContextMenu={(event) => event.preventDefault()}
      style={{ cursor, touchAction: 'none', background: nightMode ? '#050816' : '#24344a' }}
    >
      {/* ── Context hint ── */}
      <div
        style={{
          position: 'absolute',
          right: '14px',
          top: '14px',
          zIndex: 30,
          padding: '8px 10px',
          borderRadius: '10px',
          background: isDrawingWall || isDrawingRoom ? 'rgba(124, 58, 237, 0.16)' : 'rgba(11, 15, 26, 0.66)',
          border: isDrawingWall || isDrawingRoom ? '1px solid rgba(124, 58, 237, 0.35)' : '1px solid rgba(148, 163, 184, 0.12)',
          color: 'var(--text-primary)',
          backdropFilter: 'blur(10px)',
          boxShadow: 'var(--shadow-sm)',
          fontSize: '0.74rem',
          fontWeight: 600,
        }}
      >
        {readOnly
          ? '点选设备即可控制 · 滚轮平移 · Ctrl+滚轮缩放'
          : isDrawingRoom
            ? '按下并拖动画出房间矩形（0.5 m 网格，按住 Alt 为 10 cm）'
            : isDrawingWall
              ? '点击起点，再点击终点放置墙体（端点 15 cm 内自动吸附，Shift 水平/垂直）'
              : spaceHeld
                ? '⎵ 拖动平移'
                : '滚轮平移 · Ctrl+滚轮缩放 · 空格+拖动平移 · 拖动时按住 Alt 用 10 cm 细网格'}
      </div>

      <div className="floor-scale"><span style={{width: 50 * zoom}} />0.5 m</div>
      {/* ── Zoom Controls Overlay ── */}
      <div className="canvas-zoom-controls" data-testid="zoom-controls"
        onPointerDown={event => event.stopPropagation()}
        onPointerUp={event => event.stopPropagation()}>
        <button
          className="zoom-ctrl-btn"
          data-testid="zoom-in-btn"
          onClick={() => zoomByStep(1)}
          title="放大（Ctrl +）"
        >
          <ZoomIn size={15} strokeWidth={2} />
        </button>

        <button
          className="zoom-ctrl-percent"
          onClick={resetView}
          title="恢复 100%（Ctrl 0）"
        >
          {zoomPercent}%
        </button>

        <button
          className="zoom-ctrl-btn"
          data-testid="zoom-out-btn"
          onClick={() => zoomByStep(-1)}
          title="缩小（Ctrl −）"
        >
          <ZoomOut size={15} strokeWidth={2} />
        </button>

        <div className="zoom-ctrl-divider" />



        <button
          className="zoom-ctrl-btn"
          data-testid="reset-view-btn"
          onClick={resetView}
          title="重置视图（Ctrl 0）"
        >
          <RotateCcw size={14} strokeWidth={2} />
        </button>
      </div>

      {objects.length === 0 && !isDrawingWall && !isDrawingRoom && !dragItem && !readOnly && (
        <div
          className="animate-fade-in"
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            zIndex: 25,
            textAlign: 'center',
            pointerEvents: 'none',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '16px',
          }}
        >
          <div
            style={{
              width: '64px',
              height: '64px',
              borderRadius: '20px',
              background: 'linear-gradient(135deg, rgba(124, 58, 237, 0.12), rgba(99, 102, 241, 0.06))',
              border: '1px solid rgba(124, 58, 237, 0.2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '1.5rem',
              animation: 'pulseGlow 3s ease-in-out infinite',
            }}
          >
            ⌂
          </div>
          <div>
            <div
              style={{
                fontSize: '1.1rem',
                fontWeight: 700,
                color: 'var(--text-primary)',
                letterSpacing: '-0.02em',
                marginBottom: '6px',
              }}
            >
              开始设计
            </div>
            <div
              style={{
                fontSize: '0.78rem',
                color: 'var(--text-secondary)',
                lineHeight: 1.6,
                maxWidth: '280px',
              }}
            >
              先在左侧“结构”里画房间，再把家具和设备拖到房间里
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              gap: '24px',
              marginTop: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              <span style={{ width: '20px', height: '20px', borderRadius: '6px', background: 'rgba(124, 58, 237, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px' }}>1</span>
              画房间 / 墙
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              <span style={{ width: '20px', height: '20px', borderRadius: '6px', background: 'rgba(124, 58, 237, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px' }}>2</span>
              布家具与设备
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              <span style={{ width: '20px', height: '20px', borderRadius: '6px', background: 'rgba(124, 58, 237, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px' }}>3</span>
              保存后看 3D
            </div>
          </div>
        </div>
      )}

      <div
        id="canvas-bg"
        className="w-full h-full absolute"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          transition: isPanning || draggingObjId || resizing || rotating ? 'none' : 'transform 0.12s ease-out',
        }}
      >
        <div
          className="absolute pointer-events-none"
          style={{
            left: '-5000px',
            top: '-5000px',
            width: '10000px',
            height: '10000px',
            backgroundImage: `
              linear-gradient(to right, rgba(148,163,184,0.05) 1px, transparent 1px),
              linear-gradient(to bottom, rgba(148,163,184,0.05) 1px, transparent 1px)
            `,
            backgroundSize: `${GRID}px ${GRID}px`,
          }}
        />
        <div
          className="absolute pointer-events-none"
          style={{
            left: '-5000px',
            top: '-5000px',
            width: '10000px',
            height: '10000px',
            backgroundImage: `
              linear-gradient(to right, rgba(148,163,184,0.08) 1px, transparent 1px),
              linear-gradient(to bottom, rgba(148,163,184,0.08) 1px, transparent 1px)
            `,
            backgroundSize: `${GRID * 5}px ${GRID * 5}px`,
          }}
        />

        {/* [本组修改] 房间：地面色块 + 名称与尺寸，只作底图，不响应鼠标 */}
        {roomObjects.map((room) => {
          const w = room.width || 0;
          const h = room.height || 0;
          const color = room.color || '#38BDF8';
          return (
            <div
              key={room.id}
              className="absolute pointer-events-none"
              data-testid="canvas-room"
              data-room-name={room.name}
              style={{
                left: `${(room.x || 0) - w / 2}px`,
                top: `${(room.y || 0) - h / 2}px`,
                width: `${w}px`,
                height: `${h}px`,
                background: `${color}14`,
                border: `1px dashed ${color}66`,
              }}
            />
          );
        })}

        {snapGuides.map((guide, index) => (
          <div
            key={`${guide.type}-${guide.pos}-${index}`}
            className="absolute pointer-events-none"
            style={
              guide.type === 'v'
                ? { left: `${guide.pos}px`, top: '-5000px', width: '1px', height: '10000px', background: 'rgba(124,58,237,0.45)' }
                : { top: `${guide.pos}px`, left: '-5000px', height: '1px', width: '10000px', background: 'rgba(124,58,237,0.45)' }
            }
          />
        ))}

        <div
          className="absolute rounded-full"
          style={{
            left: '-4px',
            top: '-4px',
            width: '8px',
            height: '8px',
            background: 'var(--primary)',
            boxShadow: '0 0 8px var(--primary-glow)',
          }}
        />

        {sortedObjects.map((obj) => {
          const isSelected = selectedIds.includes(obj.id);

          if (obj.type === 'wall') {
            const [x1, y1] = obj.start;
            const [x2, y2] = obj.end;
            const length = Math.hypot(x2 - x1, y2 - y1);
            const angle = Math.atan2(y2 - y1, x2 - x1) * (180 / Math.PI);

            const isHovered = hoveredObjId === obj.id;

            return (
              <div key={obj.id}>
                <div
                  data-testid="canvas-object-wall"
                  data-object-id={obj.id}
                  data-selected={isSelected ? 'true' : 'false'}
                  onPointerDown={(event) => handleObjectPointerDown(event, obj)}
                  onPointerEnter={() => setHoveredObjId(obj.id)}
                  onPointerLeave={() => setHoveredObjId(null)}
                  className="absolute origin-left cursor-pointer"
                  aria-label={`${obj.name} wall`}
                  style={{
                    left: `${x1}px`,
                    top: `${y1 - (obj.thickness || 10) / 2}px`,
                    width: `${length}px`,
                    height: `${obj.thickness || 10}px`,
                    pointerEvents: blockPointer || readOnly ? 'none' : 'auto',
                    transform: `rotate(${angle}deg)`,
                    background: isSelected ? '#7C3AED' : isHovered ? '#A78BFA' : '#94A3B8',
                    boxShadow: isSelected
                      ? '0 0 16px rgba(124,58,237,0.5)'
                      : isHovered
                        ? '0 0 12px rgba(167,139,250,0.35), 0 2px 6px rgba(0,0,0,0.3)'
                        : '0 1px 4px rgba(0,0,0,0.3)',
                    borderRadius: '2px',
                    transition: 'box-shadow 0.2s ease, background 0.2s ease',
                  }}
                >
                  <div
                    className="absolute pointer-events-none"
                    style={{
                      top: '-18px',
                      left: '50%',
                      transform: 'translateX(-50%)',
                      fontSize: `${9 * labelScale}px`,
                      color: '#64748B',
                      whiteSpace: 'nowrap',
                      fontWeight: 600,
                      letterSpacing: '0.02em',
                    }}
                  >
                    {(length / 100).toFixed(1)}m
                  </div>
                </div>
              </div>
            );
          }

          const width = obj.width || 100;
          const height = obj.height || 100;
          const x = obj.x || 0;
          const y = obj.y || 0;
          const rotation = obj.rotation || 0;
          // [本组修改] 设备图元：读取设备实际状态（离线变灰、灯亮时发光、设备图层显示状态）
          const isDevice = obj.type === 'device';
          const device = obj.deviceId ? deviceById.get(String(obj.deviceId)) : undefined;
          const vis = isDevice ? deviceVisual(obj.deviceType, device, sampleAt(x, y)) : null;
          const itemColor = vis && !vis.online ? '#64748B' : obj.color || '#94A3B8';
          const tone = vis ? TONE_STYLE[vis.tone] : null;
          const sketchType = obj.typeId ? typeById.get(obj.typeId) : undefined;

          const isHovered = hoveredObjId === obj.id;

          return (
            <div key={obj.id}>
              {vis && obj.deviceType === 'LIGHT' && vis.on && (
                <div
                  className="absolute pointer-events-none"
                  data-testid="light-glow"
                  style={{
                    left: `${x}px`,
                    top: `${y}px`,
                    width: `${160 + 220 * vis.level}px`,
                    height: `${160 + 220 * vis.level}px`,
                    transform: 'translate(-50%, -50%)',
                    borderRadius: '50%',
                    background: `radial-gradient(circle, rgba(253, 224, 71, ${0.18 + 0.32 * vis.level}) 0%, rgba(253, 224, 71, 0) 70%)`,
                    zIndex: 0,
                  }}
                />
              )}
              <div
                data-testid={`canvas-object-${obj.subType || obj.type}`}
                data-object-id={obj.id}
                data-object-name={obj.name}
                data-selected={isSelected ? 'true' : 'false'}
                onPointerDown={(event) => handleObjectPointerDown(event, obj)}
                onPointerEnter={() => setHoveredObjId(obj.id)}
                onPointerLeave={() => setHoveredObjId(null)}
                className="absolute cursor-pointer"
                aria-label={`${obj.name} object`}
                style={{
                  left: `${x}px`,
                  top: `${y}px`,
                  width: `${width}px`,
                  height: `${height}px`,
                  pointerEvents: blockPointer ? 'none' : 'auto',
                  transform: `translate(-50%, -50%) rotate(${rotation}deg)${isHovered && !isSelected ? ' scale(1.03)' : ''}`,
                  background: isSelected
                    ? `linear-gradient(135deg, ${itemColor}dd, ${itemColor}99)`
                    : `linear-gradient(135deg, ${itemColor}aa, ${itemColor}66)`,
                  border: isSelected
                    ? '2px solid #7C3AED'
                    : isHovered
                      ? `2px solid ${itemColor}cc`
                      : isDevice && !obj.deviceId
                        ? `1.5px dashed #F59E0B`
                        : `1.5px solid ${itemColor}88`,
                  borderRadius: isDevice ? '10px' : '6px',
                  boxShadow: isSelected
                    ? '0 0 0 1px rgba(124,58,237,0.3), 0 0 20px rgba(124,58,237,0.25), 0 4px 12px rgba(0,0,0,0.3)'
                    : isHovered
                      ? `0 0 0 1px ${itemColor}44, 0 0 16px ${itemColor}22, 0 4px 12px rgba(0,0,0,0.3)`
                      : '0 2px 8px rgba(0,0,0,0.25)',
                  zIndex: (obj.zIndex || 0) + 1,
                  transition: 'box-shadow 0.2s ease, border-color 0.2s ease, transform 0.15s ease',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '2px',
                  overflow: 'hidden',
                }}
              >
                {obj.typeId ? (
                  <img
                    className="pointer-events-none select-none"
                    alt=""
                    draggable={false}
                    src={sketchDataUrl(obj.typeId, categoryOf(obj.deviceType, sketchType?.backendCategory))}
                    style={{
                      width: `${Math.max(12, Math.min(48, Math.min(width, height) * 0.7))}px`,
                      height: `${Math.max(12, Math.min(48, Math.min(width, height) * 0.7))}px`,
                      filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.4)) brightness(1.6)',
                    }}
                  />
                ) : (
                  <span
                    className="pointer-events-none select-none"
                    style={{
                      fontSize: Math.min(width, height) > 60 ? '0.9rem' : '0.65rem',
                      fontWeight: 700,
                      letterSpacing: '0.08em',
                      color: 'white',
                      textShadow: '0 1px 3px rgba(0,0,0,0.5)',
                      lineHeight: 1,
                    }}
                  >
                    {obj.icon || (obj.type === 'door' ? '门' : obj.type === 'window' ? '窗' : '物')}
                  </span>
                )}
                {width > 50 && height > 40 && (
                  <span
                    className="pointer-events-none select-none"
                    style={{
                      fontSize: `${Math.min(8 * labelScale, Math.min(width, height) / 4)}px`,
                      fontWeight: 700,
                      color: 'white',
                      textShadow: '0 1px 3px rgba(0,0,0,0.5)',
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      maxWidth: `${width - 8}px`,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      textAlign: 'center',
                    }}
                  >
                    {obj.name}
                  </span>
                )}
              </div>

              {/* [本组修改] 设备图层：在设备上方叠加实时状态 */}
              {vis && showDeviceLayer && (
                <div
                  className="absolute pointer-events-none"
                  data-testid="device-badge"
                  data-device-id={obj.deviceId || ''}
                  style={{
                    left: `${x}px`,
                    top: `${y - Math.max(width, height) / 2 - 4}px`,
                    transform: 'translate(-50%, -100%)',
                    zIndex: 950,
                    padding: `${2 * labelScale}px ${7 * labelScale}px`,
                    borderRadius: '999px',
                    fontSize: `${10.5 * labelScale}px`,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    background: tone.bg,
                    color: tone.fg,
                    border: `1px solid ${tone.border}`,
                    boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
                  }}
                >
                  {obj.name}：{vis.label}
                </div>
              )}

              {obj.attachedTo && (
                <div
                  className="absolute pointer-events-none"
                  style={{
                    left: `${x + width / 2 - 12}px`,
                    top: `${y + height / 2 - 12}px`,
                    width: '16px',
                    height: '16px',
                    borderRadius: '50%',
                    background: 'rgba(16, 185, 129, 0.9)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '8px',
                    color: 'white',
                    fontWeight: 700,
                    boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
                    zIndex: 900,
                  }}
                  title="已吸附到墙体：移动墙体时会跟着移动">
                  ⛓
                </div>
              )}

              {isSelected && selectedIds.length === 1 && !readOnly && (
                <>
                  {[
                    { corner: 'tl', cx: x - width / 2, cy: y - height / 2 },
                    { corner: 'tr', cx: x + width / 2, cy: y - height / 2 },
                    { corner: 'bl', cx: x - width / 2, cy: y + height / 2 },
                    { corner: 'br', cx: x + width / 2, cy: y + height / 2 },
                  ].map(({ corner, cx, cy }) => (
                    <div
                      key={corner}
                      onPointerDown={(event) => handleResizeDown(event, obj, corner)}
                      className="absolute"
                      style={{
                        left: `${cx - HANDLE_SIZE / 2}px`,
                        top: `${cy - HANDLE_SIZE / 2}px`,
                        width: `${HANDLE_SIZE}px`,
                        height: `${HANDLE_SIZE}px`,
                        pointerEvents: blockPointer ? 'none' : 'auto',
                        borderRadius: '50%',
                        background: 'white',
                        border: '2px solid #7C3AED',
                        cursor: corner === 'tl' || corner === 'br' ? 'nwse-resize' : 'nesw-resize',
                        zIndex: 999,
                        boxShadow: '0 1px 6px rgba(0,0,0,0.3)',
                      }}
                    />
                  ))}
                  <div
                    onPointerDown={(event) => handleRotateDown(event, obj)}
                    className="absolute"
                    style={{
                      left: `${x - 5}px`,
                      top: `${y - height / 2 - ROTATION_HANDLE_OFFSET - 5}px`,
                      width: '10px',
                      height: '10px',
                      pointerEvents: blockPointer ? 'none' : 'auto',
                      borderRadius: '50%',
                      background: '#7C3AED',
                      border: '2px solid white',
                      cursor: 'grab',
                      zIndex: 999,
                      boxShadow: '0 1px 6px rgba(0,0,0,0.3)',
                    }}
                  />
                  <div
                    className="absolute pointer-events-none"
                    style={{
                      left: `${x}px`,
                      top: `${y - height / 2 - ROTATION_HANDLE_OFFSET}px`,
                      width: '1px',
                      height: `${ROTATION_HANDLE_OFFSET}px`,
                      background: '#7C3AED',
                      opacity: 0.4,
                      zIndex: 998,
                    }}
                  />
                </>
              )}
            </div>
          );
        })}

        {/* [本组修改] 房间名称与尺寸：画在家具上层，避免被衣柜等遮住 */}
        {roomObjects.map((room) => (
          <button type="button"
            key={`label-${room.id}`}
            className="absolute" disabled={readOnly || isMeasuring}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              if (blockPointer) useUIStore.getState().cancelActiveTool();
              selectObject(room.id);
              useHouseStore.getState().set({ rightTab: 'inspect' });
            }}
            style={{
              left: `${(room.x || 0) - (room.width || 0) / 2 + 12 * labelScale}px`,
              top: `${(room.y || 0) - (room.height || 0) / 2 + 12 + 4 * labelScale}px`,
              zIndex: 940,
              pointerEvents: readOnly || isMeasuring ? 'none' : 'auto',
              cursor: 'pointer',
              padding: `${1 * labelScale}px ${6 * labelScale}px`,
              borderRadius: `${4 * labelScale}px`,
              background: 'rgba(11, 15, 26, 0.72)',
              fontSize: `${12 * labelScale}px`,
              fontWeight: 700,
              color: room.color || '#38BDF8',
              whiteSpace: 'nowrap',
            }}
          >
            {room.name}
            <span style={{ fontWeight: 500, color: '#94A3B8', marginLeft: `${5 * labelScale}px`, fontSize: `${10 * labelScale}px` }}>
              {((room.width || 0) / 100).toFixed(1)} × {((room.height || 0) / 100).toFixed(1)} m{room.locked ? '' : ' · 未保存'}
            </span>
          </button>
        ))}

        {/* [本组修改] 画房间预览 */}
        {roomDraw && (() => {
          const rx = Math.min(roomDraw.x1, roomDraw.x2);
          const ry = Math.min(roomDraw.y1, roomDraw.y2);
          const rw = Math.abs(roomDraw.x2 - roomDraw.x1);
          const rh = Math.abs(roomDraw.y2 - roomDraw.y1);
          return (
            <div
              className="absolute pointer-events-none"
              style={{
                left: `${rx}px`,
                top: `${ry}px`,
                width: `${rw}px`,
                height: `${rh}px`,
                border: '2px dashed var(--primary-light)',
                background: 'rgba(124,58,237,0.10)',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%)',
                  fontSize: `${12 * labelScale}px`,
                  fontWeight: 700,
                  color: 'white',
                  whiteSpace: 'nowrap',
                  textShadow: '0 1px 3px rgba(0,0,0,0.6)',
                }}
              >
                {(rw / 100).toFixed(1)} m × {(rh / 100).toFixed(1)} m
              </div>
            </div>
          );
        })()}

        {drawingWallStart && currentMousePos && (() => {
          const [x1, y1] = drawingWallStart;
          const [x2, y2] = currentMousePos;
          const length = Math.hypot(x2 - x1, y2 - y1);
          const angle = Math.atan2(y2 - y1, x2 - x1) * (180 / Math.PI);

          return (
            <div
              className="absolute origin-left pointer-events-none"
              style={{
                left: `${x1}px`,
                top: `${y1 - 5}px`,
                width: `${length}px`,
                height: '10px',
                transform: `rotate(${angle}deg)`,
                background: 'rgba(124,58,237,0.4)',
                borderRadius: '2px',
              }}
            >
              <div
                className="absolute pointer-events-none"
                style={{
                  top: '-18px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  fontSize: '9px',
                  color: 'var(--primary-light)',
                  whiteSpace: 'nowrap',
                  fontWeight: 600,
                }}
              >
                {(length / 100).toFixed(1)}m
              </div>
            </div>
          );
        })()}

        {selectionBox && Math.abs(selectionBox.x2 - selectionBox.x1) > 3 && (
          <div
            className="absolute pointer-events-none"
            style={{
              left: `${Math.min(selectionBox.x1, selectionBox.x2)}px`,
              top: `${Math.min(selectionBox.y1, selectionBox.y2)}px`,
              width: `${Math.abs(selectionBox.x2 - selectionBox.x1)}px`,
              height: `${Math.abs(selectionBox.y2 - selectionBox.y1)}px`,
              border: '1px dashed var(--primary)',
              background: 'rgba(124,58,237,0.06)',
              borderRadius: '4px',
            }}
          />
        )}

        {measureStart && measureEnd && (() => {
          const dx = measureEnd.x - measureStart.x;
          const dy = measureEnd.y - measureStart.y;
          const length = Math.hypot(dx, dy);
          const angle = Math.atan2(dy, dx) * (180 / Math.PI);

          return (
            <>
              <div
                className="absolute origin-left pointer-events-none"
                style={{
                  left: `${measureStart.x}px`,
                  top: `${measureStart.y}px`,
                  width: `${length}px`,
                  height: '2px',
                  transform: `rotate(${angle}deg)`,
                  background: '#10B981',
                }}
              />
              <div className="absolute rounded-full pointer-events-none" style={{ left: `${measureStart.x - 4}px`, top: `${measureStart.y - 4}px`, width: '8px', height: '8px', background: '#10B981' }} />
              <div className="absolute rounded-full pointer-events-none" style={{ left: `${measureEnd.x - 4}px`, top: `${measureEnd.y - 4}px`, width: '8px', height: '8px', background: '#10B981' }} />
              <div
                className="absolute pointer-events-none"
                style={{
                  left: `${(measureStart.x + measureEnd.x) / 2}px`,
                  top: `${(measureStart.y + measureEnd.y) / 2 - 20}px`,
                  transform: 'translateX(-50%)',
                  background: 'rgba(16,185,129,0.9)',
                  color: 'white',
                  padding: '3px 10px',
                  borderRadius: '6px',
                  fontSize: '10px',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                {formatDistance(length)}
              </div>
            </>
          );
        })()}

        {measurePoints.length === 2 && (() => {
          const [pointA, pointB] = measurePoints;
          const dx = pointB.x - pointA.x;
          const dy = pointB.y - pointA.y;
          const length = Math.hypot(dx, dy);
          const angle = Math.atan2(dy, dx) * (180 / Math.PI);

          return (
            <>
              <div
                className="absolute origin-left pointer-events-none"
                style={{
                  left: `${pointA.x}px`,
                  top: `${pointA.y}px`,
                  width: `${length}px`,
                  height: '2px',
                  transform: `rotate(${angle}deg)`,
                  background: '#f59e0b',
                }}
              />
              <div
                className="absolute pointer-events-none"
                style={{
                  left: `${(pointA.x + pointB.x) / 2}px`,
                  top: `${(pointA.y + pointB.y) / 2 - 20}px`,
                  transform: 'translateX(-50%)',
                  background: 'rgba(245,158,11,0.9)',
                  color: 'white',
                  padding: '3px 10px',
                  borderRadius: '6px',
                  fontSize: '10px',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                {formatDistance(length)}
              </div>
            </>
          );
        })()}
      </div>
    </div>
  );
}
