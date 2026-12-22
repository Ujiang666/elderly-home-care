import React from 'react';
import TopBar from '../components/layout/TopBar';
import Sidebar from '../components/layout/Sidebar';
import PropertiesPanel from '../components/layout/PropertiesPanel';
import BottomBar from '../components/layout/BottomBar';
import Canvas2D from '../components/canvas/Canvas2D';
// [本组修改] 3D 视图（three.js，体积较大）按需加载：首次切到 3D 时才下载
const Canvas3D = React.lazy(() => import('../components/canvas/Canvas3D'));
import { useUIStore } from '../store/useUIStore';
import { useDesignStore } from '../store/useDesignStore';
import { resolveConstraints, constrainAngle } from '../engine/constraintEngine';
import { checkCollision } from '../engine/collisionEngine';
// [本组修改·路线B] fork 自 Home3D（lohith9/Home_View@392bb92）frontend/src/pages/Editor.jsx。
// 改动：① 从家具库放下时按本项目规则处理：必须落在房间内、落地家具碰撞避让、设备自动关联本房间空闲设备、
//         门窗吸附墙体并转成与墙平行；② 右侧面板可由 App 传入（属性/控制、物品清单、温度关怀三个页签）；
//       ③ 快捷键补充 R / Shift+R 旋转、Ctrl+S 保存；老人视图（readOnly）不显示家具库、不响应编辑快捷键。
import { useHouseStore, notify } from '../../bridge/useHouseStore';
import { itemFits } from "../../bridge/polygon";
import { freeDevice, roomAt, roomsOf } from '../../bridge/geometry';
import { saveHouse } from '../../bridge/persistence';

const GRID = 50;
const FINE_GRID = 10;
const DEVICE_GRID = 10;
const snapTo = (v, g) => Math.round(v / g) * g;

/** 家具库放下一个图元：返回 { obj, message } 或 { error } */
function placeFromPalette(dragItem, x, y, altKey) {
  const objects = useDesignStore.getState().objects;
  const engineObjects = objects.filter((o) => o.type !== 'room');
  const rooms = roomsOf(objects);
  const { offsetX, offsetY, key, sketch, caps, category, ...item } = dragItem;
  void offsetX; void offsetY; void key; void sketch; void caps; void category;

  if (item.type === 'door' || item.type === 'window') {
    const snap = resolveConstraints(x, y, { objectType: item.type, objects: engineObjects, gridSize: FINE_GRID });
    let rotation = 0;
    if (snap.attachment) {
      const wall = objects.find((o) => o.id === snap.attachment.wallId);
      if (wall) rotation = (((constrainAngle((Math.atan2(wall.end[1] - wall.start[1], wall.end[0] - wall.start[0]) * 180) / Math.PI)) % 180) + 180) % 180;
    }
    const px = snap.attachment ? snap.x : snapTo(x, FINE_GRID);
    const py = snap.attachment ? snap.y : snapTo(y, FINE_GRID);
    if (!roomAt(rooms, px, py)) return { error: '门窗要放在房间的墙上（中心点要在某个房间内）' };
    return {
      obj: { ...item, x: px, y: py, rotation, attachedTo: snap.attachment ? snap.attachment.wallId : null },
      message: snap.attachment ? `已放置${item.name}，已吸附到墙体` : `已放置${item.name}（没有吸附到墙，拖到墙上可自动吸附）`,
    };
  }

  const grid = item.type === 'device' ? (altKey ? 1 : DEVICE_GRID) : altKey ? FINE_GRID : GRID;
  const room = roomAt(rooms, x, y);
  if (!room) return { error: '请把家具和设备放在房间范围内' };
  // 落位后整体留在房间内
  const w = item.width || 50;
  const h = item.height || 50;
  let px = Math.min(Math.max(snapTo(x, grid), room.x + w / 2), room.x + room.w - w / 2);
  let py = Math.min(Math.max(snapTo(y, grid), room.y + h / 2), room.y + room.h - h / 2);

  let extra = '';
  if (item.type === 'furniture') {
    // Home3D 碰撞引擎：与墙、其他落地家具重叠时推到最近的空位；推完仍重叠或出了房间则拒绝
    const obstacles = objects.filter((o) => o.type === 'wall' || o.type === 'furniture');
    const hit = checkCollision(px, py, item, obstacles, null);
    if (hit.collides) {
      const again = checkCollision(hit.x, hit.y, item, obstacles, null);
      const inside = hit.x - w / 2 >= room.x && hit.x + w / 2 <= room.x + room.w && hit.y - h / 2 >= room.y && hit.y + h / 2 <= room.y + room.h;
      if (again.collides || !inside) {
        const names = hit.collidingIds.map((id) => objects.find((o) => o.id === id)?.name).filter(Boolean);
        return { error: `此处已有${names.length ? `「${names.slice(0, 3).join('、')}」` : '家具或墙体'}，换个位置再放` };
      }
      px = hit.x;
      py = hit.y;
      extra = '，与其他图元重叠，已自动避让';
    }
  }

  if (room.polygon && !itemFits(room,{x:px,y:py,w,h,rotation:0})) return {error:'物品超出房间轮廓，请调整位置'};
  let deviceId = null;
  if (item.type === 'device') {
    const { devices } = useHouseStore.getState();
    const device = freeDevice(objects, devices, item.deviceType, room.id);
    if (device) {
      deviceId = device.deviceId;
      item.name = device.name;
      extra = `，已关联设备 #${device.deviceId}`;
    } else {
      return { error: `请先在物品清单为${room.name}新增${item.name}` };
    }
  }
  return {
    obj: { ...item, x: px, y: py, rotation: 0, deviceId, attachedTo: null },
    message: `已布放「${item.name}」到${room.name}${extra}`,
  };
}

export default function Editor({ rightPanel, onNewType }) {
  const empty = useDesignStore(s => s.objects.length === 0);
  const { isMeasuring, viewMode, dragItem, clearPaletteDrag, pan, zoom, isDrawingWall, isDrawingRoom, cancelActiveTool, readOnly } = useUIStore();
  const { addObject, undo, redo, removeObjects, selectedIds, duplicateSelected, updateObject } = useDesignStore();
  const projectDrop = React.useRef(null);
  const [mousePos, setMousePos] = React.useState({
    x: dragItem?.offsetX || 0,
    y: dragItem?.offsetY || 0,
  });

  React.useEffect(() => {
    if (!dragItem) return;

    const handleMouseMove = (event) => {
      setMousePos({ x: event.clientX, y: event.clientY });
    };

    const handleMouseUp = (event) => {
      const canvasEl = document.getElementById('canvas-container-inner');
      if (canvasEl) {
        const rect = canvasEl.getBoundingClientRect();
        const isInsideCanvas =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;

        if (isInsideCanvas) {
          const point = viewMode === '3D'
            ? projectDrop.current?.(event.clientX, event.clientY)
            : { x: (event.clientX - rect.left - pan.x) / zoom, y: (event.clientY - rect.top - pan.y) / zoom };
          if (!point) {
            notify('请在可见的房间地面上放置', 'error');
            clearPaletteDrag();
            return;
          }
          const { x, y } = point;
          const result = placeFromPalette(dragItem, x, y, event.altKey);
          if (result.error) {
            notify(result.error, 'error');
          } else {
            addObject(result.obj);
            useHouseStore.getState().set({ rightTab: 'inspect' });
            notify(result.message);
          }
        }
      }

      clearPaletteDrag();
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [dragItem, viewMode, pan, zoom, addObject, clearPaletteDrag]);

  const previewMousePos = dragItem
    ? {
        x: mousePos.x || dragItem.offsetX || 0,
        y: mousePos.y || dragItem.offsetY || 0,
      }
    : mousePos;

  React.useEffect(() => {
    const handler = (event) => {
      const activeElement = document.activeElement;
      const isTypingTarget =
        activeElement?.tagName === 'INPUT' ||
        activeElement?.tagName === 'TEXTAREA' ||
        activeElement?.tagName === 'SELECT' ||
        activeElement?.isContentEditable;

      if (event.key === 'Escape') {
        cancelActiveTool();
        return;
      }
      if (readOnly || isTypingTarget) return;

      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        undo();
      } else if (ctrl && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
      } else if (ctrl && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        duplicateSelected();
      } else if (ctrl && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveHouse();
      } else if (!ctrl && event.key.toLowerCase() === 'r' && selectedIds.length === 1) {
        // R 旋转 15°，Shift+R 旋转 90°（需求规格：旋转步长 15°）
        const obj = useDesignStore.getState().objects.find((o) => o.id === selectedIds[0]);
        if (obj && obj.type !== 'wall' && obj.type !== 'room') {
          const next = ((((obj.rotation || 0) + (event.shiftKey ? 90 : 15)) % 360) + 360) % 360;
          updateObject(obj.id, { rotation: next }, { history: true });
        }
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        const objects = useDesignStore.getState().objects;
        const locked = selectedIds.filter((id) => objects.find((o) => o.id === id)?.locked);
        const removed = removeObjects(selectedIds);
        if (locked.length) notify('请点房间名称，在右侧删除空房间', 'error');
        else if (removed) {
          const devicesRemoved = objects.filter((o) => selectedIds.includes(o.id) && o.deviceId).length;
          notify(devicesRemoved ? `已删除 ${removed} 个图元；设备实例保留，可重新布放` : `已删除 ${removed} 个图元`);
        }
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [undo, redo, selectedIds, removeObjects, duplicateSelected, cancelActiveTool, readOnly, updateObject]);

  return (
    <>
      <div className="app-container">
        <TopBar />

        <div className="main-content">
          {!readOnly && <Sidebar onNewType={onNewType} />}

          <div className="canvas-container relative" id="canvas-container-inner">
            {empty && !isDrawingRoom && !isDrawingWall && !dragItem && !isMeasuring && (
              <div className="empty-home-guide">
                <strong>{readOnly ? '家庭已创建' : '画出第一个房间'}</strong>
                <span>{readOnly ? '在「家庭管理」中邀请家人，授权后由家人布置户型。' : '选择左侧「画房间」，在画布上拖出矩形。'}</span>
              </div>
            )}
            {viewMode === '3D' && (isDrawingWall || isDrawingRoom) && (
              <div
                style={{
                  position: 'absolute',
                  top: '14px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 30,
                  padding: '10px 14px',
                  borderRadius: '999px',
                  background: 'rgba(124, 58, 237, 0.16)',
                  border: '1px solid rgba(124, 58, 237, 0.3)',
                  color: 'white',
                  backdropFilter: 'blur(14px)',
                  boxShadow: 'var(--shadow-md)',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                }}
              >
                {isDrawingRoom ? '在地面按住并拖出房间，松开后命名' : '室内点两端画隔墙，空白处依次点转角并回到起点建房间'}
              </div>
            )}

            {viewMode === '2D' ? (
              <Canvas2D />
            ) : (
              <React.Suspense fallback={<div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--text-secondary)' }}>正在加载 3D 视图…</div>}>
                <Canvas3D projectDrop={projectDrop} />
              </React.Suspense>
            )}

            <BottomBar />
          </div>

          {rightPanel ?? <PropertiesPanel />}
        </div>
      </div>

      {dragItem && (
        <div
          className="ghost-preview"
          style={{
            left: previewMousePos.x,
            top: previewMousePos.y,
            width: `${Math.max(56, (dragItem.width || 100) * 0.45)}px`,
            height: `${Math.max(36, (dragItem.height || 100) * 0.45)}px`,
            background: `${dragItem.color || '#7C3AED'}15`,
            borderColor: `${dragItem.color || '#7C3AED'}88`,
          }}
        >
          {dragItem.sketch ? (
            <img src={dragItem.sketch} alt="" width={22} height={22} style={{ filter: 'brightness(1.7)' }} />
          ) : (
            <span style={{ fontSize: '0.75rem', color: 'white', fontWeight: 700 }}>{dragItem.icon || '物'}</span>
          )}
          <span style={{ fontSize: '10px', color: 'white', fontWeight: 700 }}>{dragItem.name}</span>
        </div>
      )}
    </>
  );
}
