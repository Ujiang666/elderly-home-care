import React from 'react';
import { Trash2, ChevronUp, ChevronDown, Copy, Move, RotateCw, Maximize2, Box, Link2, Cpu } from 'lucide-react';
import { useDesignStore } from '../../store/useDesignStore';
import { useUIStore } from '../../store/useUIStore';
// [本组修改·路线B] fork 自 Home3D（lohith9/Home_View@392bb92）frontend/src/components/layout/PropertiesPanel.jsx。
// 改动：中文界面；去掉价格与材质颜色（后端不保存）；新增“所在房间”、“关联设备”（图元 ↔ 设备）与设备控制区；
//       老人视图只读，只保留设备控制。尺寸 / 位置 / 旋转的编辑方式沿用原面板。
import { useHouseStore } from '../../../bridge/useHouseStore';
import { api } from "../../../api/client";
import { notify } from "../../../bridge/useHouseStore";
import { loadHouse, sendCommand } from '../../../bridge/persistence';
import { bindableDevices, roomAt, roomsOf } from '../../../bridge/geometry';
import DeviceControls from '../../../components/DeviceControls';

const TYPE_TEXT = { wall: '墙体', door: '门', window: '窗', furniture: '家具', device: '设备', room: '房间' };

function Section({ icon: Icon, title, children, accent }) {
  return (
    <div className="prop-section">
      <div className="prop-section-header">
        <div className="prop-section-icon" style={accent ? { background: `${accent}14`, color: accent } : undefined}>
          <Icon size={13} />
        </div>
        <div className="prop-label" style={{ marginBottom: 0 }}>
          {title}
        </div>
      </div>
      {children}
    </div>
  );
}

export default function PropertiesPanel() {
  const {
    objects,
    selectedIds,
    updateObjectWithHistory,
    removeObject,
    removeObjects,
    bringForward,
    sendBackward,
    duplicateSelected,
  } = useDesignStore();
  const readOnly = useUIStore((s) => s.readOnly);
  const types = useHouseStore((s) => s.types);
  const devices = useHouseStore((s) => s.devices);
  const command = useHouseStore((s) => s.command);

  const selectedObjects = objects.filter((obj) => selectedIds.includes(obj.id));

  if (selectedObjects.length === 0) {
    return (
      <div className="properties-panel" style={{ background: 'var(--panel-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.82rem', lineHeight: 1.7 }}>
          <div className="empty-state-icon" style={{ margin: '0 auto 16px' }}>
            <Box size={22} />
          </div>
          <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>{readOnly ? '点选一个设备' : '没有选中图元'}</div>
          <div style={{ fontSize: '0.74rem', maxWidth: 240, whiteSpace: 'pre-line' }}>
            {readOnly
              ? '在 2D 平面图或 3D 视图中点一下灯、空调、窗帘，就能在这里控制它。'
              : 'Delete　删除\nR　旋转 15°\nShift+R　旋转 90°\nCtrl+Z　撤销\nCtrl+S　保存'}
          </div>
        </div>
      </div>
    );
  }

  if (selectedObjects.length > 1) {
    return (
      <div className="properties-panel animate-fade-in" style={{ background: 'var(--panel-bg)' }}>
        <h3 className="panel-title" style={{ marginBottom: '1.25rem' }}>
          已选中 {selectedObjects.length} 个图元
        </h3>
        {!readOnly && (
          <div style={{ display: 'flex', gap: '8px', marginTop: '1rem' }}>
            <button className="btn btn-primary" style={{ flex: 1, borderRadius: 'var(--radius-md)' }} onClick={duplicateSelected}>
              <Copy size={14} /> 复制
            </button>
            <button className="btn btn-danger" style={{ flex: 1, borderRadius: 'var(--radius-md)' }} onClick={() => removeObjects(selectedIds)}>
              <Trash2 size={14} /> 删除
            </button>
          </div>
        )}
      </div>
    );
  }

  const selectedObj = selectedObjects[0];
  if (selectedObj.type === 'room') {
    const removeRoom = async () => {
      const state = useHouseStore.getState();
      if (state.dirty || state.saving || !selectedObj.locked) return notify('请先保存布局，再删除房间', 'error');
      if (!window.confirm(`删除「${selectedObj.name}」及其墙体和门窗？`)) return;
      try {
        await api.deleteRoom(selectedObj.roomId ?? selectedObj.id);
        if (await loadHouse()) notify('房间已删除');
      } catch (e) { notify(e.message || '删除失败', 'error'); }
    };
    return <div className="properties-panel room-properties"><h3>{selectedObj.name}</h3>
      {!readOnly && <button className="btn btn-danger" onClick={removeRoom}>删除房间</button>}
    </div>;
  }
  const isWall = selectedObj.type === 'wall';
  const isDevice = selectedObj.type === 'device';
  const isOpening = selectedObj.type === 'door' || selectedObj.type === 'window';
  const type = selectedObj.typeId ? types.find((t) => t.typeId === selectedObj.typeId) : undefined;
  const rooms = roomsOf(objects);
  const room = isWall ? undefined : roomAt(rooms, selectedObj.x || 0, selectedObj.y || 0);
  const device = selectedObj.deviceId ? devices.find((d) => d.deviceId === String(selectedObj.deviceId)) : undefined;

  const handleNumberChange = (field, value) => {
    updateObjectWithHistory(selectedObj.id, {
      [field]: Number.isFinite(Number(value)) ? Number(value) : 0,
    });
  };

  const options = isDevice ? bindableDevices(objects, devices, selectedObj, room?.id) : [];
  const currentBound = device && !options.some((d) => d.deviceId === device.deviceId) ? [device] : [];

  return (
    <div className="properties-panel animate-fade-in" style={{ background: 'var(--panel-bg)' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingBottom: '1rem',
          borderBottom: '1px solid var(--border-subtle)',
          marginBottom: '0.25rem',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h3 className="panel-title" style={{ margin: 0 }}>
            {selectedObj.name || TYPE_TEXT[selectedObj.type] || selectedObj.type}
          </h3>
          <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: 500, marginTop: '2px', display: 'block' }}>
            {TYPE_TEXT[selectedObj.type] || selectedObj.type}
            {type ? ` · ${type.name}` : ''}
            {room ? ` · ${room.name}` : isWall ? '' : ' · 不在任何房间内'}
            {/^\d+$/.test(selectedObj.id) ? '' : ' · 未保存'}
          </span>
        </div>
        {!readOnly && (
          <div style={{ display: 'flex', gap: '2px' }}>
            <button className="btn-icon tooltip-container" data-tooltip={isDevice ? "请先新增模拟设备" : "复制"} disabled={isDevice} onClick={duplicateSelected}>
              <Copy size={14} />
            </button>
            <button className="btn-icon tooltip-container" data-tooltip="上移一层" onClick={() => bringForward(selectedObj.id)}>
              <ChevronUp size={14} />
            </button>
            <button className="btn-icon tooltip-container" data-tooltip="下移一层" onClick={() => sendBackward(selectedObj.id)}>
              <ChevronDown size={14} />
            </button>
            <button className="btn-icon" data-testid="delete-selected" style={{ color: 'var(--danger)' }} onClick={() => removeObject(selectedObj.id)}>
              <Trash2 size={14} />
            </button>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0' }}>
        {!readOnly && !isWall && (
          <Section icon={Box} title="名称">
            <input
              className="prop-input"
              maxLength={100}
              value={selectedObj.name || ''}
              onChange={(event) => useDesignStore.getState().updateObject(selectedObj.id, { name: event.target.value })}
            />
          </Section>
        )}

        {/* [本组修改] 图元 ↔ 设备 关联 + 设备控制 */}
        {isDevice && (
          <Section icon={Cpu} title={readOnly ? '设备控制' : '关联设备与控制'} accent="#F59E0B">
            {!readOnly && (
              <div style={{ marginBottom: 10 }}>
                <label className="prop-sub-label">关联设备（同房间、同类型、未被其他图元关联）</label>
                <select
                  className="prop-input"
                  data-testid="device-binding"
                  value={selectedObj.deviceId ? String(selectedObj.deviceId) : ''}
                  onChange={(event) => updateObjectWithHistory(selectedObj.id, { deviceId: event.target.value })}
                >
                  {!selectedObj.deviceId && <option value="" disabled>请选择模拟设备</option>}
                  {[...currentBound, ...options].map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      #{d.deviceId} {d.name}
                      {d.online ? '' : '（离线）'}
                      {d.roomId !== room?.id ? '（不在本房间，保存会被拒绝）' : ''}
                    </option>
                  ))}
                </select>
                {!room && <div style={{ fontSize: '0.7rem', color: '#F59E0B', marginTop: 4 }}>图元不在任何房间内，无法关联设备</div>}
              </div>
            )}
            <div className="ehc">
              <DeviceControls deviceId={selectedObj.deviceId ? String(selectedObj.deviceId) : null} type={type} device={device} command={command} onCommand={sendCommand} />
            </div>
          </Section>
        )}

        {!readOnly && !isWall && (
          <Section icon={Maximize2} title="尺寸（cm）">
            <div className="prop-grid-3">
              <div>
                <label className="prop-sub-label">宽</label>
                <input type="number" className="prop-input" value={Math.round(selectedObj.width || 0)} onChange={(event) => handleNumberChange('width', event.target.value)} />
              </div>
              <div>
                <label className="prop-sub-label">深</label>
                <input type="number" className="prop-input" value={Math.round(selectedObj.height || 0)} onChange={(event) => handleNumberChange('height', event.target.value)} />
              </div>
              <div>
                <label className="prop-sub-label">高</label>
                <input
                  type="number"
                  className="prop-input"
                  value={Math.round(selectedObj.depth || 0)}
                  readOnly={!isOpening}
                  title={isOpening ? '门窗高度保存在布局 JSON 里' : '家具 / 设备的 3D 高度按类型给定，不保存到后端'}
                  onChange={(event) => isOpening && handleNumberChange('depth', event.target.value)}
                />
              </div>
            </div>
            {isOpening && (
              <div style={{ marginTop: 8 }}>
                <label className="prop-sub-label">离地高度（cm）</label>
                <input type="number" className="prop-input" value={Math.round(selectedObj.elevation || 0)} onChange={(event) => handleNumberChange('elevation', event.target.value)} />
              </div>
            )}
          </Section>
        )}

        {!readOnly && isOpening && selectedObj.attachedTo && (
          <Section icon={Link2} title="约束" accent="#10B981">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: 'rgba(16, 185, 129, 0.06)',
                border: '1px solid rgba(16, 185, 129, 0.15)',
                borderRadius: 'var(--radius-sm)',
                padding: '8px 10px',
              }}
            >
              <span style={{ fontSize: '0.74rem', fontWeight: 600, color: '#10B981' }}>已吸附到墙体（移动墙体时跟随）</span>
              <button
                className="btn-icon"
                style={{ padding: '4px', color: 'var(--text-secondary)', fontSize: '0.7rem' }}
                onClick={() => updateObjectWithHistory(selectedObj.id, { attachedTo: null })}
                title="解除吸附"
              >
                ×
              </button>
            </div>
          </Section>
        )}

        {!readOnly && (
          <Section icon={Move} title={isWall ? '墙体（cm）' : '位置（中心点，整屋坐标 cm）'}>
            <div className="prop-grid-3">
              {isWall ? (
                <>
                  <div>
                    <label className="prop-sub-label">起点 X</label>
                    <input type="number" className="prop-input" value={Math.round(selectedObj.start?.[0] || 0)} readOnly />
                  </div>
                  <div>
                    <label className="prop-sub-label">起点 Y</label>
                    <input type="number" className="prop-input" value={Math.round(selectedObj.start?.[1] || 0)} readOnly />
                  </div>
                  <div>
                    <label className="prop-sub-label">长度</label>
                    <input
                      type="number"
                      className="prop-input"
                      value={selectedObj.start && selectedObj.end ? Math.round(Math.hypot(selectedObj.end[0] - selectedObj.start[0], selectedObj.end[1] - selectedObj.start[1])) : 0}
                      readOnly
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="prop-sub-label">X</label>
                    <input type="number" className="prop-input" value={Math.round(selectedObj.x || 0)} onChange={(event) => handleNumberChange('x', event.target.value)} />
                  </div>
                  <div>
                    <label className="prop-sub-label">Y</label>
                    <input type="number" className="prop-input" value={Math.round(selectedObj.y || 0)} onChange={(event) => handleNumberChange('y', event.target.value)} />
                  </div>
                  <div>
                    <label className="prop-sub-label">离地</label>
                    <input type="number" className="prop-input" value={Math.round(selectedObj.elevation || 0)} readOnly />
                  </div>
                </>
              )}
            </div>
          </Section>
        )}

        {!readOnly && !isWall && (
          <Section icon={RotateCw} title="旋转（步长 15°）">
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <input
                type="range"
                min="0"
                max="345"
                step="15"
                className="prop-slider"
                value={(((selectedObj.rotation || 0) % 360) + 360) % 360}
                onChange={(event) => handleNumberChange('rotation', event.target.value)}
                style={{ flex: 1 }}
              />
              <div
                style={{
                  minWidth: '48px',
                  textAlign: 'center',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: 'var(--primary-light)',
                  background: 'rgba(124,58,237,0.08)',
                  padding: '4px 8px',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                {(((selectedObj.rotation || 0) % 360) + 360) % 360}°
              </div>
            </div>
          </Section>
        )}

        {readOnly && !isDevice && (
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.7, paddingTop: 12 }}>这是{TYPE_TEXT[selectedObj.type] || '图元'}，没有可控制的设备。老人视图不能修改平面图。</div>
        )}
      </div>
    </div>
  );
}
