import React from 'react';
import { useUIStore } from '../../store/useUIStore';
import { Ruler, RotateCcw, Radio, Moon, Sun } from 'lucide-react';
// [本组修改·路线B] fork 自 Home3D（lohith9/Home_View@392bb92）frontend/src/components/layout/BottomBar.jsx。
// 改动：去掉 Vastu、楼层、英制单位；新增“设备图层”（2D/3D 叠加实时状态）与“夜景”（调暗环境光观察灯光效果）。

export default function BottomBar() {
  const {
    isMeasuring, setIsMeasuring, setMeasurePoints,
    setPan, setZoom, requestFit,
    viewMode, readOnly,
    showDeviceLayer, toggleDeviceLayer,
    nightMode, toggleNightMode,
  } = useUIStore();

  const handleMeasureToggle = () => {
    if (isMeasuring) {
      setMeasurePoints([]);
    }
    setIsMeasuring(!isMeasuring);
  };

  const handleResetView = () => {
    if (viewMode === '2D') requestFit();
    else {
      setPan({ x: 0, y: 0 });
      setZoom(1);
    }
  };

  return (
    <div className="bottom-bar glass">
      <button
        className={`bottom-btn ${showDeviceLayer ? 'active-green' : ''}`}
        onClick={toggleDeviceLayer}
        data-testid="toggle-device-layer"
        title="在平面图 / 3D 上叠加设备实时状态"
      >
        <Radio size={16} /> 设备图层 {showDeviceLayer ? '开' : '关'}
      </button>

      <div className="bottom-divider" />

      <button className={`bottom-btn ${nightMode ? 'active-primary' : ''}`} onClick={toggleNightMode} data-testid="toggle-night" title="3D 视图调暗环境光，便于观察灯光">
        {nightMode ? <Moon size={16} /> : <Sun size={16} />} {nightMode ? '夜景' : '日景'}
      </button>

      {viewMode === '2D' && !readOnly && (
        <>
          <div className="bottom-divider" />
          <button className={`bottom-btn ${isMeasuring ? 'active-primary' : ''}`} onClick={handleMeasureToggle} data-tooltip="测量两点距离">
            <Ruler size={16} /> 测量
          </button>
        </>
      )}

      <div className="bottom-divider" />

      <button className="bottom-btn" onClick={handleResetView}>
        <RotateCcw size={16} /> {viewMode === '2D' ? '适配视图' : '重置视图'}
      </button>
    </div>
  );
}
