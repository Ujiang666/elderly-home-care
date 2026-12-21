import React, { useMemo, useState } from 'react';
// [本组修改·路线B] fork 自 Home3D（lohith9/Home_View@392bb92）frontend/src/components/layout/Sidebar.jsx：
// 价格与硬编码目录换成后端类型目录；“Walls”页改为“结构”（画房间 + 画墙）；新增“设备”页显示未布放台数。
import { useUIStore } from '../../store/useUIStore';
import { useDesignStore } from '../../store/useDesignStore';
import { Search, Square, DoorOpen, BedDouble, Cpu, LayoutGrid } from 'lucide-react';
// [本组修改·路线B] 目录来自后端 GET /furniture-types + /device-types（新增类型不用改前端）；门窗沿用 Home3D 目录
import { useHouseStore } from '../../../bridge/useHouseStore';
import { presetFor, OPENING_CATALOG } from '../../../bridge/presets';
import { categoryOf, sketchDataUrl } from '../../../data/catalog';

const categories = [
  { id: 'structure', icon: LayoutGrid, label: '结构：房间与墙' },
  { id: 'doors', icon: DoorOpen, label: '门窗' },
  { id: 'furniture', icon: BedDouble, label: '家具' },
  { id: 'devices', icon: Cpu, label: '设备' },
];

/** 后端家具类型 → 可拖放的目录项（dragItem） */
const typeToItem = (t) => {
  const p = presetFor(t);
  return {
    key: t.typeId,
    name: t.name,
    type: t.deviceType ? 'device' : 'furniture',
    typeId: t.typeId,
    deviceType: t.deviceType,
    subType: p.subType,
    width: t.defaultSize.w,
    height: t.defaultSize.h,
    depth: p.depth,
    elevation: p.elevation,
    color: p.color,
    category: t.category,
    sketch: t.sketch || sketchDataUrl(t.typeId, categoryOf(t.deviceType, t.backendCategory)),
    caps: t.capabilities.map((c) => (c.writable ? c.label : `${c.label}(只读)`)).join(' · '),
  };
};

export default function Sidebar({ onNewType }) {
  const {
    activeTab,
    setActiveTab,
    beginPaletteDrag,
    isDrawingWall,
    toggleWallDrawing,
    isDrawingRoom,
    toggleRoomDrawing,
    setIsMeasuring,
  } = useUIStore();
  const objects = useDesignStore((s) => s.objects);
  const types = useHouseStore((s) => s.types);
  const devices = useHouseStore((s) => s.devices);
  const [searchQuery, setSearchQuery] = useState('');

  const catalogItems = useMemo(
    () => ({
      doors: OPENING_CATALOG.map((o) => ({ ...o, subType: o.type, icon: o.type === 'door' ? '门' : '窗' })),
      furniture: types.filter((t) => !t.deviceType).map(typeToItem),
      devices: types.filter((t) => t.deviceType).map(typeToItem),
    }),
    [types],
  );
  // 每类设备还有几台没有布放到平面图上
  const freeCount = (deviceType) => {
    const linked = new Set(objects.filter((o) => o.deviceId).map((o) => String(o.deviceId)));
    return devices.filter((d) => d.typeId === deviceType && !linked.has(d.deviceId)).length;
  };

  const handleMouseDown = (event, item) => {
    event.preventDefault();
    if (item.type === "device" && !freeCount(item.deviceType)) return;
    beginPaletteDrag({ ...item, offsetX: event.clientX, offsetY: event.clientY });
  };

  const query = searchQuery.trim().toLowerCase();
  const currentItems = query
    ? Object.values(catalogItems).flat().filter(item =>
        [item.name, item.typeId, item.category].some(text => text?.toLowerCase().includes(query)))
    : catalogItems[activeTab] || [];
  const visibleTools = [
                {
                  key: 'room',
                  active: isDrawingRoom,
                  icon: LayoutGrid,
                  title: isDrawingRoom ? '正在画房间' : '画房间',
                  hint: isDrawingRoom ? '在画布上按下并拖出矩形；再点这里退出' : '拖出矩形，自动生成四面外墙；房间名称不能重复',
                  onClick: toggleRoomDrawing,
                  testId: 'room-tool-toggle',
                },
                {
                  key: 'wall',
                  active: isDrawingWall,
                  icon: Square,
                  title: isDrawingWall ? '正在画墙' : '画墙',
                  hint: isDrawingWall ? '房间外连续点击各顶点，回到起点闭合' : '房间内画隔墙，空白处围成新房间',
                  onClick: toggleWallDrawing,
                  testId: 'wall-tool-toggle',
                },
              ].filter(tool => query ? tool.title.includes(query) : activeTab === "structure");

  return (
    <div className="sidebar">
      <div
        style={{
          padding: '16px 16px 12px',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div
          style={{
            fontSize: '0.7rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.1em',
            color: 'var(--text-muted)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '16px',
          }}
        >
          家具库 · 拖到房间内
          <button className="btn btn-primary" style={{ fontSize: 12, padding: "5px 12px", borderRadius: "var(--radius-full)" }} onClick={onNewType}>新增类型</button>
        </div>

        <div style={{ position: 'relative' }}>
          <Search
            style={{
              position: 'absolute',
              left: '10px',
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-muted)',
            }}
            size={14}
          />
          <input
            type="text"
            placeholder="搜索房间、墙、家具或设备"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            style={{
              width: '100%',
              background: 'var(--bg-color)',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-sm)',
              padding: '9px 10px 9px 32px',
              fontSize: '0.78rem',
              color: 'var(--text-primary)',
              outline: 'none',
              fontFamily: 'inherit',
              transition: 'all 0.2s ease',
              fontWeight: 500,
            }}
            onFocus={(event) => {
              event.target.style.borderColor = 'var(--primary)';
              event.target.style.boxShadow = '0 0 0 3px rgba(124,58,237,0.1)';
            }}
            onBlur={(event) => {
              event.target.style.borderColor = 'var(--border-color)';
              event.target.style.boxShadow = 'none';
            }}
          />
        </div>
      </div>

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        <div
          style={{
            width: '52px',
            borderRight: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            padding: '8px 0',
            gap: '2px',
            background: 'var(--bg-color)',
          }}
        >
          {categories.map((category) => {
            const Icon = category.icon;
            const isActive = activeTab === category.id;

            return (
              <button
                key={category.id}
                data-testid={`sidebar-category-${category.id}`}
                onClick={() => {
                  setActiveTab(category.id);
                  setSearchQuery('');
                }}
                className="tooltip-container"
                data-tooltip={category.label}
                style={{
                  cursor: 'pointer',
                  border: 'none',
                  padding: '10px',
                  borderRadius: 'var(--radius-sm)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: isActive ? 'rgba(124, 58, 237, 0.12)' : 'transparent',
                  color: isActive ? 'var(--primary-light)' : 'var(--text-muted)',
                  transition: 'all 0.2s ease',
                  position: 'relative',
                }}
              >
                {isActive && (
                  <div
                    style={{
                      position: 'absolute',
                      left: '0',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      width: '3px',
                      height: '16px',
                      borderRadius: '0 3px 3px 0',
                      background: 'var(--primary-gradient)',
                    }}
                  />
                )}
                <Icon size={17} strokeWidth={isActive ? 2.2 : 1.8} />
              </button>
            );
          })}
        </div>

        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          {visibleTools.length > 0 && (
            <>
              {visibleTools.map((tool) => {
                const Icon = tool.icon;
                return (
                  <div
                    key={tool.key}
                    className="drag-item select-none"
                    data-testid={tool.testId}
                    onClick={() => {
                      tool.onClick();
                      setIsMeasuring(false);
                    }}
                    style={{
                      cursor: 'pointer',
                      borderColor: tool.active ? 'rgba(124, 58, 237, 0.3)' : undefined,
                      background: tool.active ? 'rgba(124,58,237,0.08)' : undefined,
                      boxShadow: tool.active ? '0 0 0 1px rgba(124,58,237,0.2), 0 4px 12px rgba(124,58,237,0.1)' : undefined,
                    }}
                  >
                    <div
                      style={{
                        width: '100%',
                        height: '48px',
                        background: tool.active ? 'rgba(124,58,237,0.06)' : 'var(--bg-color)',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-subtle)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Icon size={22} style={{ color: tool.active ? 'var(--primary-light)' : 'var(--text-muted)' }} />
                    </div>
                    <span style={{ fontSize: '0.8rem', fontWeight: 600, color: tool.active ? 'var(--primary-light)' : 'var(--text-primary)' }}>{tool.title}</span>
                    <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', textAlign: 'center', lineHeight: 1.4 }}>{tool.hint}</span>
                  </div>
                );
              })}
              <div style={{ fontSize: '0.68rem', color: 'var(--text-secondary)', lineHeight: 1.6, padding: '4px 2px' }}>
                墙端吸附距离　15 cm
              </div>
            </>
          )}

          {currentItems.map((item, index) => (
            <div
              key={item.key}
              className="drag-item select-none animate-fade-in"
              data-testid={`catalog-item-${String(item.typeId || item.key).toLowerCase()}`}
              title={item.caps ? `能力：${item.caps}` : undefined}
              aria-disabled={item.type === "device" && !freeCount(item.deviceType)}
              style={{ cursor: item.type === "device" && !freeCount(item.deviceType) ? "not-allowed" : "grab", animationDelay: `${index * 30}ms`, flexDirection: 'row', alignItems: 'center', gap: '10px', padding: '8px 10px' }}
              onMouseDown={(event) => {
                event.stopPropagation();
                handleMouseDown(event, item);
              }}
            >
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  flex: 'none',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: `linear-gradient(135deg, ${item.color}10, ${item.color}26)`,
                  pointerEvents: 'none',
                }}
              >
                {item.sketch ? (
                  <img src={item.sketch} alt="" width={30} height={30} draggable={false} style={{ filter: 'brightness(1.7)' }} />
                ) : (
                  <span style={{ fontSize: '0.85rem', fontWeight: 700 }}>{item.icon}</span>
                )}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, pointerEvents: 'none', alignItems: 'flex-start' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                  {item.name}

                </span>
                <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)' }}>
                  {item.width}×{item.height} cm{item.depth ? ` · 高 ${item.depth} cm` : ''}
                </span>
                {item.type === 'device' && (
                  <span style={{ fontSize: '0.66rem', color: freeCount(item.deviceType) > 0 ? '#34D399' : '#F59E0B' }}>
                    {freeCount(item.deviceType) > 0 ? `还有 ${freeCount(item.deviceType)} 台未布放，落到房间里自动关联` : '已全部布放，请先在物品清单新增设备'}
                  </span>
                )}
              </div>
            </div>
          ))}

          {currentItems.length === 0 && visibleTools.length === 0 && (
            <div
              style={{
                textAlign: 'center',
                color: 'var(--text-muted)',
                fontSize: '0.78rem',
                marginTop: '3rem',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <div className="empty-state-icon">
                <Search size={20} />
              </div>
              {searchQuery ? '没有匹配的类型' : '后端还没有这类类型'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
