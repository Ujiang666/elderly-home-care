import FamilyManager, { InviteElder } from "../../../components/FamilyManager";
import React from 'react';
import { useUIStore } from '../../store/useUIStore';
import { useDesignStore } from '../../store/useDesignStore';
import { Undo, Redo, Save, RefreshCw, Download, Upload, UserRound, House } from 'lucide-react';
// [本组修改·路线B] fork 自 Home3D（lohith9/Home_View@392bb92）frontend/src/components/layout/TopBar.jsx。
// 改动：保存 / 打开从 localStorage 改为后端（经 store 的持久化适配器）；去掉价格、币种、AI Suggest；
//       新增刷新、物品清单导入导出、角色切换、保存状态与连接状态徽标。2D / 3D 切换与撤销重做沿用原实现。
import { useHouseStore } from '../../../bridge/useHouseStore';
import { exportItems, reloadHouse, saveHouse, logout } from '../../../bridge/persistence';
import { api } from '../../../api/client';

function Badge({ tone, children }) {
  const colors = {
    ok: ['rgba(16,185,129,0.12)', '#34D399'],
    warn: ['rgba(245,158,11,0.14)', '#FBBF24'],
    info: ['rgba(124,58,237,0.14)', '#C4B5FD'],
  }[tone];
  return (
    <span
      style={{
        fontSize: '0.7rem',
        fontWeight: 700,
        padding: '3px 8px',
        borderRadius: 999,
        background: colors[0],
        color: colors[1],
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

export default function TopBar() {
  const { viewMode, setViewMode } = useUIStore();
  const { undo, redo, past, future } = useDesignStore();
  const session = useHouseStore((s) => s.session);
  const dirty = useHouseStore((s) => s.dirty);
  const saving = useHouseStore((s) => s.saving);
  const preparing = useHouseStore(s=>s.preparing);
  const elder = session?.role === 'elder';

  const canUndo = past.length > 0 && !elder;
  const canRedo = future.length > 0 && !elder;

  const iconBtn = (props) => ({
    className: 'btn-icon tooltip-container',
    style: { opacity: props.disabled ? 0.25 : 1, cursor: props.disabled ? 'not-allowed' : 'pointer' },
  });

  return (
    <div className="topbar glass">
      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', whiteSpace: 'nowrap' }}>
          <div
            style={{
              width: '28px',
              height: '28px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--primary-gradient)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 8px var(--primary-glow)',
            }}
          >
            <House size={15} color="white" />
          </div>
          <span style={{ fontWeight: 800, fontSize: '0.98rem', letterSpacing: '-0.01em', color: 'var(--text-primary)' }}>居家温度关怀系统</span>

        </div>

        <div style={{ width: '1px', height: '20px', background: 'var(--border-color)' }} />

        {elder && !api.isMock() && <FamilyManager/>}
        {!elder && preparing && <InviteElder/>}
        <span style={{whiteSpace:"nowrap", fontSize:"0.8rem"}}><UserRound size={14} style={{display:"inline"}} /> 当前登录：{session?.username ?? "未登录"}</span>
        <button className="btn btn-primary" style={{ borderRadius: "var(--radius-full)", gap: 6, fontSize: '0.76rem', fontWeight: 600 }} onClick={logout} disabled={saving} title="退出登录">
          退出
        </button>
      </div>

      <div className="view-toggle">
        <button className={`view-toggle-btn ${viewMode === '2D' ? 'active' : ''}`} onClick={() => setViewMode('2D')} data-testid="view-toggle-2d">
          2D 平面图
        </button>
        <button className={`view-toggle-btn ${viewMode === '3D' ? 'active' : ''}`} onClick={() => setViewMode('3D')} data-testid="view-toggle-3d">
          3D 视图
        </button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
        {!elder && (
          <>
            <button {...iconBtn({ disabled: !canUndo })} data-tooltip="撤销 Ctrl+Z" onClick={undo} disabled={!canUndo}>
              <Undo size={15} />
            </button>
            <button {...iconBtn({ disabled: !canRedo })} data-tooltip="重做 Ctrl+Y" onClick={redo} disabled={!canRedo}>
              <Redo size={15} />
            </button>
            <div style={{ width: '1px', height: '20px', background: 'var(--border-color)', margin: '0 4px' }} />
            {dirty ? <Badge tone="warn">有未保存修改</Badge> : <Badge tone="ok">已保存</Badge>}
          </>
        )}
        {api.isMock() ? <Badge tone="info">本地模拟数据</Badge> : <Badge tone="ok">联网模式</Badge>}
        <div style={{ width: '1px', height: '20px', background: 'var(--border-color)', margin: '0 4px' }} />

        <button className="btn-icon tooltip-container" data-tooltip="刷新数据" onClick={() => void reloadHouse()} disabled={saving}>
          <RefreshCw size={15} />
        </button>
        {!elder && (
          <>
            <button className="btn-icon tooltip-container" aria-label="导出物品清单" data-tooltip="导出物品清单" popoverTarget="item-export-formats">
              <Download size={15} />
            </button>
            <div popover="auto" id="item-export-formats" className="export-formats">
              <b>选择导出格式</b>
              {['csv', 'json'].map(format => <button key={format} className="btn" onClick={event => {
                event.currentTarget.closest('[popover]').hidePopover();
                exportItems(format);
              }}>{format.toUpperCase()}</button>)}
            </div>
            <button className="btn-icon tooltip-container" data-tooltip="导入物品（CSV / JSON）" onClick={() => useHouseStore.getState().set({ importOpen: true })}>
              <Upload size={15} />
            </button>
            <button
              className="btn btn-primary"
              data-testid="save-project"
              style={{ padding: '7px 16px', fontSize: '0.76rem', marginLeft: '6px', borderRadius: 'var(--radius-full)' }}
              onClick={() => void saveHouse()}
              disabled={saving}
            >
              <Save size={13} /> {saving ? '保存中…' : '保存'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
