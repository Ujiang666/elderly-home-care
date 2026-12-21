import {contains} from '../../../bridge/polygon';
import {useOutline} from '../../../bridge/useOutline';
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Grid, Line, OrbitControls } from '@react-three/drei';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import * as THREE from 'three';
import { useDesignStore } from '../../store/useDesignStore';
import { useUIStore } from '../../store/useUIStore';
// [本组修改·路线B] 设备实时状态 → 3D 效果
import { checkRoomRect, wallFitsRoom } from '../../../bridge/geometry';
import { propagateWallMove } from '../../engine/dependencyEngine';
import { resolveWallEndpoint } from '../../engine/constraintEngine';
import { useHouseStore, notify } from '../../../bridge/useHouseStore';
import { deviceVisual, TONE_STYLE } from '../../../bridge/deviceVisual';
import { WALL_HEIGHT } from '../../../bridge/presets';

// 1 单位 = 1 cm，3D 中 1 = 1 m
const SCALE = 100;
const OFFLINE_COLOR = '#475569';

function Sofa3D({ w, d, h, color }) {
  const seatHeight = 0.4;
  const backHeight = h / SCALE - seatHeight;

  return (
    <group>
      <mesh position={[0, seatHeight / 2, 0]} castShadow>
        <boxGeometry args={[w / SCALE, seatHeight, d / SCALE]} />
        <meshStandardMaterial color={color} roughness={0.6} />
      </mesh>
      <mesh position={[0, seatHeight + backHeight / 2, -(d / SCALE) / 2 + 0.08]} castShadow>
        <boxGeometry args={[w / SCALE, backHeight, 0.15]} />
        <meshStandardMaterial color={color} roughness={0.6} />
      </mesh>
    </group>
  );
}

function Bed3D({ w, d }) {
  return (
    <group>
      <mesh position={[0, 0.15, 0]} castShadow>
        <boxGeometry args={[w / SCALE, 0.3, d / SCALE]} />
        <meshStandardMaterial color="#78350F" roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.35, 0]} castShadow>
        <boxGeometry args={[w / SCALE - 0.05, 0.2, d / SCALE - 0.05]} />
        <meshStandardMaterial color="#F5F5F4" roughness={0.4} />
      </mesh>
    </group>
  );
}

function Table3D({ w, d, h, color }) {
  const tableHeight = h / SCALE;
  const legSize = 0.06;

  return (
    <group>
      <mesh position={[0, tableHeight, 0]} castShadow>
        <boxGeometry args={[w / SCALE, 0.05, d / SCALE]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
      {[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz], index) => (
        <mesh key={index} position={[sx * (w / SCALE / 2 - legSize), tableHeight / 2, sz * (d / SCALE / 2 - legSize)]} castShadow>
          <boxGeometry args={[legSize, tableHeight, legSize]} />
          <meshStandardMaterial color={color} roughness={0.7} />
        </mesh>
      ))}
    </group>
  );
}

function Chair3D({ w, d, color }) {
  const seatHeight = 0.45;
  const legSize = 0.04;

  return (
    <group>
      <mesh position={[0, seatHeight, 0]} castShadow>
        <boxGeometry args={[w / SCALE, 0.05, d / SCALE]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
      {[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz], index) => (
        <mesh key={index} position={[sx * (w / SCALE / 2 - legSize), seatHeight / 2, sz * (d / SCALE / 2 - legSize)]} castShadow>
          <boxGeometry args={[legSize, seatHeight, legSize]} />
          <meshStandardMaterial color={color} roughness={0.7} />
        </mesh>
      ))}
    </group>
  );
}

function BoxObj3D({ w, d, h, color }) {
  return (
    <mesh position={[0, (h / SCALE) / 2, 0]} castShadow>
      <boxGeometry args={[w / SCALE, h / SCALE, d / SCALE]} />
      <meshStandardMaterial color={color} roughness={0.5} metalness={0.05} />
    </mesh>
  );
}

function Door3D({ w, h, color }) {
  return (
    <mesh position={[0, (h / SCALE) / 2, 0]} castShadow>
      <boxGeometry args={[w / SCALE, h / SCALE, 0.06]} />
      <meshStandardMaterial color={color} roughness={0.7} />
    </mesh>
  );
}

function Window3D({ w, h }) {
  return (
    <mesh position={[0, (h / SCALE) / 2, 0]}>
      <boxGeometry args={[w / SCALE, h / SCALE, 0.04]} />
      <meshStandardMaterial color="#BAE6FD" transparent opacity={0.4} roughness={0.1} metalness={0.3} />
    </mesh>
  );
}

function Bathtub3D({ w, d, h }) {
  return (
    <mesh position={[0, (h / SCALE) / 2, 0]} castShadow>
      <boxGeometry args={[w / SCALE, h / SCALE, d / SCALE]} />
      <meshStandardMaterial color="#E5E7EB" roughness={0.3} metalness={0.1} />
    </mesh>
  );
}

function Toilet3D({ w, d }) {
  return (
    <group scale={[w/SCALE, 0.75, d/SCALE]}>
      <mesh position={[0,0.5,-0.37]} castShadow>
        <boxGeometry args={[0.96,1,0.26]} />
        <meshStandardMaterial color="#e4ebf2" roughness={0.25}/>
      </mesh>
      <mesh position={[0,0.24,0.1]} scale={[1,1,0.78]} castShadow>
        <cylinderGeometry args={[0.49,0.29,0.48,32]}/>
        <meshStandardMaterial color="#f8fafc"/>
      </mesh>
      <mesh position={[0,0.488,0.1]} rotation={[-Math.PI/2,0,0]} scale={[1,0.78,1]}>
        <circleGeometry args={[0.37,32]}/>
        <meshStandardMaterial color="#91abba"/>
      </mesh>
      <mesh position={[0,0.51,0.1]} rotation={[-Math.PI/2,0,0]} scale={[1,0.78,0.45]}>
        <torusGeometry args={[0.41,0.085,12,36]}/>
        <meshStandardMaterial color="#ffffff"/>
      </mesh>
    </group>
  );
}

// ───────────── [本组修改] 设备 3D 模型：外观随设备实际状态变化 ─────────────

/** 地面光斑贴图（运行时用 canvas 画径向渐变，不需要下载文件） */
let poolTexture = null;
function getPoolTexture() {
  if (poolTexture) return poolTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255, 220, 150, 1)');
  grad.addColorStop(0.45, 'rgba(255, 210, 130, 0.45)');
  grad.addColorStop(1, 'rgba(255, 200, 120, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  poolTexture = new THREE.CanvasTexture(c);
  return poolTexture;
}

/** 灯亮时地面上的光斑：半径与透明度随亮度变化 */
function LightPool({ height, level }) {
  const r = 1.2 + 1.6 * level;
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -height + 0.012, 0]}>
      <planeGeometry args={[r * 2, r * 2]} />
      <meshBasicMaterial map={getPoolTexture()} transparent opacity={0.25 + 0.55 * level} depthWrite={false} blending={THREE.AdditiveBlending} />
    </mesh>
  );
}

/** 吸顶灯 / 台灯：亮度 → 自发光强度 + 点光源强度 */
function Light3D({ w, vis, tableLamp, mountHeight }) {
  const r = Math.max(0.08, w / SCALE / 2);
  const on = vis.on;
  const level = vis.level;
  const shellColor = vis.online ? '#F8FAFC' : OFFLINE_COLOR;
  const emissive = on ? vis.color : '#000000';
  const emissiveIntensity = on ? 0.6 + 2.6 * level : 0;
  if (tableLamp) {
    return (
      <group>
        <mesh position={[0, 0.02, 0]} castShadow>
          <cylinderGeometry args={[r * 0.7, r * 0.8, 0.04, 20]} />
          <meshStandardMaterial color="#334155" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.012, 0.012, 0.36, 8]} />
          <meshStandardMaterial color="#64748B" />
        </mesh>
        <mesh position={[0, 0.45, 0]} castShadow>
          <cylinderGeometry args={[r * 0.55, r, 0.18, 24, 1, true]} />
          <meshStandardMaterial color={shellColor} emissive={emissive} emissiveIntensity={emissiveIntensity} side={THREE.DoubleSide} transparent opacity={0.92} />
        </mesh>
        {on && <pointLight position={[0, 0.42, 0]} intensity={1.2 + 5 * level} distance={4} decay={1.3} color={vis.color} />}
        {on && <LightPool height={mountHeight} level={level * 0.6} />}
      </group>
    );
  }
  return (
    <group>
      <mesh position={[0, 0.07, 0]}>
        <cylinderGeometry args={[r, r, 0.03, 32]} />
        <meshStandardMaterial color={shellColor} roughness={0.4} />
      </mesh>
      <mesh position={[0, 0.045, 0]} rotation={[Math.PI, 0, 0]}>
        <sphereGeometry args={[r * 0.92, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color={shellColor} emissive={emissive} emissiveIntensity={emissiveIntensity} roughness={0.2} />
      </mesh>
      {on && (
        <>
          <mesh position={[0, 0.0, 0]}>
            <sphereGeometry args={[r * 2.4, 24, 16]} />
            <meshBasicMaterial color={vis.color} transparent opacity={0.08 + 0.14 * level} depthWrite={false} blending={THREE.AdditiveBlending} />
          </mesh>
          <pointLight position={[0, -0.15, 0]} intensity={2 + 10 * level} distance={8} decay={1.2} color={vis.color} />
          <LightPool height={mountHeight} level={level} />
        </>
      )}
    </group>
  );
}

/** 窗帘的一片布：宽度随开合度变化，收得越拢褶皱越深（直接改几何顶点） */
function CurtainPanel({ width, height, bunch, color }) {
  const geometry = useMemo(() => {
    const w = Math.max(width, 0.03);
    const g = new THREE.PlaneGeometry(w, height, 64, 1);
    const pos = g.attributes.position;
    const folds = Math.max(3, Math.round(w * 9));
    const amp = 0.012 + 0.05 * bunch;
    for (let i = 0; i < pos.count; i += 1) {
      const u = pos.getX(i) / w + 0.5;
      pos.setZ(i, Math.sin(u * folds * Math.PI * 2) * amp);
    }
    g.computeVertexNormals();
    return g;
  }, [width, height, bunch]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} castShadow>
      <meshStandardMaterial color={color} side={THREE.DoubleSide} roughness={0.85} />
    </mesh>
  );
}

/** 窗帘：开合度 0% 全关，100% 全开（两片布收到两侧，至少留 15%） */
function Curtain3D({ w, h, vis }) {
  const W = w / SCALE;
  const H = h / SCALE;
  const open = vis.online ? vis.level : 0;
  const panelW = (W / 2) * (1 - 0.85 * open);
  const color = vis.online ? '#7DD3FC' : OFFLINE_COLOR;
  return (
    <group>
      <mesh position={[0, H + 0.03, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.015, 0.015, W + 0.1, 8]} />
        <meshStandardMaterial color="#94A3B8" metalness={0.6} roughness={0.3} />
      </mesh>
      <group position={[-W / 2 + panelW / 2, H / 2, 0]}>
        <CurtainPanel width={panelW} height={H} bunch={open} color={color} />
      </group>
      <group position={[W / 2 - panelW / 2, H / 2, 0]}>
        <CurtainPanel width={panelW} height={H} bunch={open} color={color} />
      </group>
    </group>
  );
}

/** 挂机空调：开机时出风口按模式着色并有气流 */
function AC3D({ w, d, vis }) {
  const W = w / SCALE;
  const D = Math.min(0.25, d / SCALE);
  const H = 0.3;
  const flow = useRef();
  useFrame(({ clock }) => {
    if (flow.current) flow.current.material.opacity = 0.12 + 0.1 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 3));
  });
  const body = vis.online ? '#F1F5F9' : OFFLINE_COLOR;
  return (
    <group>
      <mesh position={[0, H / 2, 0]} castShadow>
        <boxGeometry args={[W, H, D]} />
        <meshStandardMaterial color={body} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.06, D / 2 + 0.002]}>
        <boxGeometry args={[W * 0.86, 0.035, 0.01]} />
        <meshStandardMaterial
          color={vis.on ? vis.color : '#334155'}
          emissive={vis.on ? vis.color : '#000000'}
          emissiveIntensity={vis.on ? 1.4 : 0}
        />
      </mesh>
      {vis.on && (
        <mesh ref={flow} position={[0, -0.32, D / 2 + 0.3]} rotation={[-Math.PI / 3.2, 0, 0]}>
          <planeGeometry args={[W * 0.9, 0.8]} />
          <meshBasicMaterial color={vis.color} transparent opacity={0.18} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

/** 温湿度传感器：在线绿灯，离线红灯 */
function Sensor3D({ w, vis }) {
  const s = Math.max(0.06, w / SCALE);
  return (
    <group>
      <mesh position={[0, s * 0.6, 0]} castShadow>
        <boxGeometry args={[s, s * 1.2, 0.03]} />
        <meshStandardMaterial color={vis.online ? '#EDE9FE' : OFFLINE_COLOR} roughness={0.4} />
      </mesh>
      <mesh position={[0, s * 1.0, 0.02]}>
        <sphereGeometry args={[0.012, 12, 12]} />
        <meshStandardMaterial color={vis.online ? '#22C55E' : '#EF4444'} emissive={vis.online ? '#22C55E' : '#EF4444'} emissiveIntensity={1.5} />
      </mesh>
    </group>
  );
}

/** 房间地面 + 名称/温湿度标签 */
function RoomFloor({ room }) {
  const w = (room.width || 0) / SCALE;
  const d = (room.height || 0) / SCALE;
  const shape=useMemo(()=>room.polygon && new THREE.Shape(room.polygon.map(([x,y])=>new THREE.Vector2(x/SCALE-w/2,d/2-y/SCALE))),[room.polygon,w,d]);
  const cx = (room.x || 0) / SCALE;
  const cz = (room.y || 0) / SCALE;
  return (
    <group position={[cx, 0, cz]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]} receiveShadow>
        {shape ? <shapeGeometry args={[shape]}/> : <planeGeometry args={[w, d]} />}
        <meshStandardMaterial color={room.color || '#38BDF8'} transparent opacity={0.16} roughness={0.9} />
      </mesh>
    </group>
  );
}

/** 加载后把相机对准整屋中心 */
function CameraRig({ bounds, zoomAction, setZoomPercent }) {
  const fitRequest = useUIStore((state) => state.fitRequest);
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls);
  useEffect(() => {
    if (!controls) return;
    // 默认相机在 (10,10,10)，观察点在 (3,0,3)。
    const defaultOffset = new THREE.Vector3(7, 10, 7);
    const baseDistance = defaultOffset.length();
    const syncPercent = () => setZoomPercent(Math.round(100 * baseDistance / camera.position.distanceTo(controls.target)));
    zoomAction.current = (factor) => {
      if (factor === 1) {
        controls.target.set(3, 0, 3);
        camera.position.copy(controls.target).add(defaultOffset);
      } else {
        const offset = camera.position.clone().sub(controls.target);
        offset.setLength(THREE.MathUtils.clamp(offset.length() / factor, controls.minDistance, controls.maxDistance));
        camera.position.copy(controls.target).add(offset);
      }
      controls.update();
      syncPercent();
    };
    syncPercent();
    controls.addEventListener('change', syncPercent);
    return () => {
      controls.removeEventListener('change', syncPercent);
      zoomAction.current = null;
    };
  }, [controls, camera, zoomAction, setZoomPercent]);
  const key = bounds ? `${bounds.cx.toFixed(1)}|${bounds.cz.toFixed(1)}|${bounds.span.toFixed(1)}` : '';
  useEffect(() => {
    if (!bounds) return;
    camera.position.set(bounds.cx + bounds.span * 0.15, bounds.span * 1.05, bounds.cz + bounds.span * 0.62);
    if (controls) {
      controls.target.set(bounds.cx, 0, bounds.cz);
      controls.update();
    } else {
      camera.lookAt(bounds.cx, 0, bounds.cz);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, controls, fitRequest]);
  return null;
}

function DraggableObject({ obj, isSelected, onClick, onGrabStart, onDragStart, onDrag, onDragEnd, readOnly, vis }) {
  const { camera, gl } = useThree();
  const [isDragging, setIsDragging] = useState(false);
  const floorPlane = useRef(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0));
  const raycaster = useRef(new THREE.Raycaster());
  const dragOffset = useRef(new THREE.Vector3());
  const dragHistoryStarted = useRef(false);

  const wallGrab = useRef(null);
  const isWall = obj.type === 'wall';
  const width = obj.width || 100;
  const height = obj.height || 100;
  const depth = obj.depth || 80;
  const x = (obj.x || 0) / SCALE;
  const z = (obj.y || 0) / SCALE;
  const color = obj.color || '#94A3B8';
  // [本组修改] 离地高度（吸顶灯、挂机空调、窗台）；台灯（名称含“床头/台灯”）放在地面家具高度
  const tableLamp = obj.subType === 'light' && /床头|台灯|落地/.test(obj.name || '');
  const elevation = obj.elevation ?? 0;

  const fixedHeight = { toilet: 75, bed: 50, light: tableLamp ? 60 : 10, ac: 30, sensor: 12 }[obj.subType];
  const verticalScale = fixedHeight ? depth / fixedHeight : 1;
  const getModel = () => {
    switch (obj.subType) {
      case 'sofa':
        return <Sofa3D w={width} d={height} h={depth} color={color} />;
      case 'bed':
        return <Bed3D w={width} d={height} />;
      case 'table':
        return <Table3D w={width} d={height} h={depth} color={color} />;
      case 'chair':
        return <Chair3D w={width} d={height} color={color} />;
      case 'door':
        return <Door3D w={width} h={depth} color={color} />;
      case 'window':
        return <Window3D w={width} h={depth} />;
      case 'bathtub':
        return <Bathtub3D w={width} d={height} h={depth} />;
      case 'toilet':
        return <Toilet3D w={width} d={height} />;
      // [本组修改] 设备模型
      case 'light':
        return <Light3D w={width} vis={vis} tableLamp={tableLamp} mountHeight={elevation / SCALE / verticalScale} />;
      case 'curtain':
        return <Curtain3D w={width} h={depth} vis={vis} />;
      case 'ac':
        return <AC3D w={width} d={height} vis={vis} />;
      case 'sensor':
        return <Sensor3D w={width} vis={vis} />;
      default:
        return <BoxObj3D w={width} d={height} h={depth} color={color} />;
    }
  };

  const getNormalizedPointer = (event) => {
    const rect = gl.domElement.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((event.clientY - rect.top) / rect.height) * 2 + 1,
    };
  };

  const handlePointerDown = (event) => {
    event.stopPropagation();
    if (event.button !== 0 || (isWall && readOnly)) return;
    onClick(obj.id);
    if (readOnly) return; // [本组修改] 老人视图只能点选


    const pointer = getNormalizedPointer(event);
    const intersection = new THREE.Vector3();
    raycaster.current.setFromCamera(pointer, camera);
    floorPlane.current.constant = isWall ? -event.point.y : 0;
    if (!raycaster.current.ray.intersectPlane(floorPlane.current, intersection)) return;
    onGrabStart();
    if (isWall) wallGrab.current = { start: obj.start, end: obj.end, point: intersection.clone(), dx: 0, dy: 0 };
    dragOffset.current.set(intersection.x - x, 0, intersection.z - z);

    dragHistoryStarted.current = false;
    setIsDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event) => {
    if (!isDragging) return;

    const pointer = getNormalizedPointer(event);
    const intersection = new THREE.Vector3();
    raycaster.current.setFromCamera(pointer, camera);
    if (!raycaster.current.ray.intersectPlane(floorPlane.current, intersection)) return;
    if (isWall) {
      const grab = wallGrab.current;
      if (!grab) return;
      const grid = event.altKey ? 10 : 50;
      const dx = Math.round((intersection.x - grab.point.x) * SCALE / grid) * grid;
      const dy = Math.round((intersection.z - grab.point.z) * SCALE / grid) * grid;
      if (dx === grab.dx && dy === grab.dy) return;
      const move = ([x, y]) => [x + dx, y + dy];
      const next = { start: move(grab.start), end: move(grab.end) };
      const objects = useDesignStore.getState().objects;
      if (!wallFitsRoom(objects, next.start, next.end)) return;
      const current = objects.find(o => o.id === obj.id);
      if (!current) return;
      if (!dragHistoryStarted.current) onDragStart();
      dragHistoryStarted.current = true;
      const children = propagateWallMove(obj.id, current, next, objects);
      onDrag(obj.id, next);
      for (const child of children) onDrag(child.id, child.updates);
      grab.dx = dx;
      grab.dy = dy;
      return;
    }

    if (!dragHistoryStarted.current) {
      onDragStart();
      dragHistoryStarted.current = true;
    }

    const nextX = Math.round(((intersection.x - dragOffset.current.x) * SCALE) / 10) * 10;
    const nextY = Math.round(((intersection.z - dragOffset.current.z) * SCALE) / 10) * 10;
    onDrag(obj.id, { x: nextX, y: nextY });
  };

  const handlePointerUp = (event) => {
    if (!isDragging) return;
    setIsDragging(false);
    dragHistoryStarted.current = false;
    onDragEnd();
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  if (obj.type === 'wall') {
    const [x1, y1] = obj.start;
    const [x2, y2] = obj.end;
    const length = Math.hypot(x2 - x1, y2 - y1) / SCALE;
    const angle = -Math.atan2(y2 - y1, x2 - x1);
    const midX = (x1 + x2) / 2 / SCALE;
    const midZ = (y1 + y2) / 2 / SCALE;

    return (
      <mesh position={[midX, WALL_HEIGHT / SCALE / 2, midZ]} rotation={[0, angle, 0]} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp}
        onClick={(event) => { event.stopPropagation(); if (!readOnly) onClick(obj.id); }} castShadow receiveShadow>
        <boxGeometry args={[length, WALL_HEIGHT / SCALE, (obj.thickness || 12) / SCALE]} />
        <meshStandardMaterial color={isSelected ? '#7C3AED' : '#E2E8F0'} roughness={0.9} />
      </mesh>
    );
  }

  return (
    <group
      position={[x, elevation / SCALE, z]}
      rotation={[0, -(obj.rotation || 0) * Math.PI / 180, 0]}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onClick={(event) => {
        // [本组修改] 点选物体后阻止点击继续穿透到地面，否则松手时会清空选中状态。
        event.stopPropagation();
        onClick(obj.id);
      }}
    >
      <group scale={[1, verticalScale, 1]}>{getModel()}</group>
      {isSelected && (
        <mesh position={[0, (depth / SCALE) / 2, 0]}>
          <boxGeometry args={[width / SCALE + 0.06, depth / SCALE + 0.06, height / SCALE + 0.06]} />
          <meshBasicMaterial color="#7C3AED" wireframe transparent opacity={0.35} />
        </mesh>
      )}
    </group>
  );
}

/**
 * [本组修改] 设备图层标签：标签是 3D 画布外的普通 DOM（见 Canvas3D），这里每帧把 3D 坐标投影到屏幕上更新位置。
 * 没有用 drei 的 <Html>：它为每个标签单独建一个 React 根，切换 2D/3D 时 React 19 会报“同步卸载根”的警告。
 */
function LabelProjector({ labelsRef, elementsRef }) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    for (const label of labelsRef.current) {
      const el = elementsRef.current.get(label.id);
      if (!el) continue;
      v.set(label.pos[0], label.pos[1], label.pos[2]).project(camera);
      const visible = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
      el.style.visibility = visible ? 'visible' : 'hidden';
      el.style.transform = `translate(${(v.x * 0.5 + 0.5) * size.width}px, ${(-v.y * 0.5 + 0.5) * size.height}px) translate(-50%, -50%)`;
    }
  });
  return null;
}

function SceneContent({ zoomAction, setZoomPercent, objects, selectedIds, selectObject, clearSelection, updateObject, startDragHistory, viewMode, labelsRef, elementsRef }) {
  const [isDragging, setIsDragging] = useState(false);
  // [本组修改] 设备状态、设备图层、夜景、只读
  const devices = useHouseStore((s) => s.devices);
  const samples = useHouseStore((s) => s.samples);
  const { readOnly, showDeviceLayer, nightMode } = useUIStore();
  const deviceById = useMemo(() => new Map(devices.map((d) => [d.deviceId, d])), [devices]);
  const rooms = useMemo(() => objects.filter((o) => o.type === 'room'), [objects]);
  const roomAt = (o) => rooms.find((r) => contains({x:r.x-r.width/2,y:r.y-r.height/2,w:r.width,h:r.height,polygon:r.polygon},o.x,o.y));
  const bounds = useMemo(() => {
    if (rooms.length === 0) return null;
    const minX = Math.min(...rooms.map((r) => r.x - r.width / 2));
    const maxX = Math.max(...rooms.map((r) => r.x + r.width / 2));
    const minZ = Math.min(...rooms.map((r) => r.y - r.height / 2));
    const maxZ = Math.max(...rooms.map((r) => r.y + r.height / 2));
    return { cx: (minX + maxX) / 2 / SCALE, cz: (minZ + maxZ) / 2 / SCALE, span: Math.max(6, (maxX - minX) / SCALE, (maxZ - minZ) / SCALE) };
  }, [rooms]);

  return (
    <>
      <CameraRig bounds={bounds} zoomAction={zoomAction} setZoomPercent={setZoomPercent} />
      {/* [本组修改] 去掉原来的 <Environment preset="city" />：它要从境外 CDN 下载 HDR 贴图，网络不通时 3D 视图会一直空白；改用纯灯光 */}
      <ambientLight intensity={nightMode ? 0.05 : 0.55} />
      <hemisphereLight args={['#b1e1ff', '#4b3b2a', nightMode ? 0.04 : 0.45]} />
      <directionalLight
        position={[10, 15, 10]}
        intensity={nightMode ? 0.08 : 1.5}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-far={50}
        shadow-camera-left={-20}
        shadow-camera-right={20}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
      />
      <directionalLight position={[-5, 8, -5]} intensity={nightMode ? 0.03 : 0.3} />

      {rooms.map((room) => (
        <RoomFloor key={room.id} room={room} />
      ))}
      <LabelProjector labelsRef={labelsRef} elementsRef={elementsRef} />

      <Suspense fallback={null}>
        {objects
          .filter((obj) => obj.type !== 'room')
          .map((obj) => (
            <DraggableObject
              key={obj.id}
              obj={obj}
              isSelected={selectedIds.includes(obj.id)}
              onClick={selectObject}
              onGrabStart={() => setIsDragging(true)}
              onDragStart={() => {
                startDragHistory();
              }}
              onDrag={updateObject}
              onDragEnd={() => setIsDragging(false)}
              readOnly={readOnly}
              vis={
                obj.type === 'device'
                  ? deviceVisual(obj.deviceType, obj.deviceId ? deviceById.get(String(obj.deviceId)) : undefined, samples.find((smp) => smp.roomId === (roomAt(obj)?.roomId ?? roomAt(obj)?.id)))
                  : null
              }
            />
          ))}
      </Suspense>

      {/* Ground Plane (Massive to feel infinite) */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.01, 0]}
        receiveShadow
        onClick={(e) => {
          if (viewMode === '3D') {
            e.stopPropagation();
            clearSelection();
          }
        }}
      >
        <planeGeometry args={[1000, 1000]} />
        <meshStandardMaterial color={nightMode ? '#1E293B' : '#F1F5F9'} roughness={0.95} />
      </mesh>

      <Grid
        infiniteGrid
        fadeDistance={150}
        fadeStrength={1.5}
        sectionColor={nightMode ? '#334155' : '#CBD5E1'}
        cellColor={nightMode ? '#1E293B' : '#E2E8F0'}
        sectionSize={1}
        cellSize={0.2}
        position={[0, 0.001, 0]}
      />

      <ContactShadows position={[bounds ? bounds.cx : 0, 0.01, bounds ? bounds.cz : 0]} opacity={0.3} scale={bounds ? bounds.span * 2 : 60} blur={2.5} far={10} />

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={2}
        maxDistance={60}
        minPolarAngle={0.1}
        maxPolarAngle={Math.PI / 2 - 0.05}
        target={[3, 0, 3]}
        enabled={!isDragging}
      />
    </>
  );
}

function FloorDropProjection({ projectDrop, scaleBar }) {
  const { camera, gl } = useThree();
  useFrame(() => {
    const bar = scaleBar.current;
    if (!bar || !projectDrop.current) return;
    const rect = gl.domElement.getBoundingClientRect();
    const y = rect.bottom - 35;
    const a = projectDrop.current(rect.left + 18, y);
    const b = projectDrop.current(rect.left + 118, y);
    if (a && b) {
      const distance = Math.hypot(a.x-b.x, a.y-b.y);
      if (distance > 0) bar.style.width = `${5000 / distance}px`;
    }
  });
  useEffect(() => {
    const raycaster = new THREE.Raycaster();
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    projectDrop.current = (clientX, clientY) => {
      const rect = gl.domElement.getBoundingClientRect();
      const pointer = new THREE.Vector2(
        2 * (clientX - rect.left) / rect.width - 1,
        1 - 2 * (clientY - rect.top) / rect.height,
      );
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.ray.intersectPlane(floor, new THREE.Vector3());
      return hit && { x: hit.x * SCALE, y: hit.z * SCALE };
    };
    return () => { projectDrop.current = null; };
  }, [camera, gl, projectDrop]);
  return null;
}

export default function Canvas3D({ projectDrop }) {
  const scaleBar = useRef(null);
  const zoomAction = useRef(null);
  const [zoomPercent, setZoomPercent] = useState(100);
  const { viewMode, nightMode, showDeviceLayer } = useUIStore();
  const { objects, selectedIds, selectObject, clearSelection, updateObject, _pushHistory } = useDesignStore();
  const { readOnly, isDrawingRoom, isDrawingWall, isMeasuring, measurePoints, setMeasurePoints } = useUIStore();
  const tool = readOnly ? null : isDrawingRoom ? 'room' : isDrawingWall ? 'wall' : isMeasuring ? 'measure' : null;
  const outline=useOutline(tool==='wall',objects);
  const [draft, setDraft] = useState(null);
  useEffect(() => { setDraft(null); }, [tool]);
  const floorPoint = (event) => {
    const hit = projectDrop.current?.(event.clientX, event.clientY);
    if (!hit) return null;
    const grid = event.altKey ? 10 : 50;
    if (tool === 'wall') {
      const p = resolveWallEndpoint(hit.x, hit.y, objects.filter(o => o.type === 'wall'), null, grid);
      return [p.x, p.y];
    }
    return [Math.round(hit.x / grid) * grid, Math.round(hit.y / grid) * grid];
  };
  const startDrawing = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    const end = floorPoint(event);
    if (!end) return;
    clearSelection();
    if (tool === 'measure') {
      if (draft) {
        setMeasurePoints([draft.start, end].map(([x, y]) => ({ x, y })));
        setDraft(null);
      } else {
        setMeasurePoints([]);
        setDraft({ start: end, end });
      }
      return;
    }
    if(tool==='wall' && !draft && outline.advance(end))return;
    if (tool === 'wall' && draft) {
      if (Math.hypot(end[0] - draft.start[0], end[1] - draft.start[1]) <= 5) return;
      if (wallFitsRoom(objects, draft.start, end)) {
        useDesignStore.getState().addObject({ type: 'wall', name: '墙体', start: draft.start, end, thickness: 12 });
      } else notify('墙体两端都要在同一个房间内', 'error');
      setDraft(null);
      return;
    }
    if (tool === 'room') event.currentTarget.setPointerCapture(event.pointerId);
    setDraft({ start: end, end });
  };
  const finishRoom = (event) => {
    if (!event.isPrimary || tool !== 'room' || !draft) return;
    const end = floorPoint(event);
    setDraft(null);
    if (!end) return;
    const [x, y] = draft.start;
    const rect = { x: Math.min(x, end[0]), y: Math.min(y, end[1]), w: Math.abs(end[0]-x), h: Math.abs(end[1]-y) };
    if (!rect.w && !rect.h) return;
    const problem = checkRoomRect(objects, rect);
    if (problem) notify(problem, 'error');
    else useHouseStore.getState().set({ roomDraft: rect });
  };
  let preview = outline.points.map(([x,y])=>[x/SCALE,0.04,y/SCALE]);
  if(preview.length===1)preview.push([preview[0][0],0.18,preview[0][2]]);
  if (tool && draft) {
    const { start, end } = draft;
    const corners = tool === 'room' ? [start, [end[0], start[1]], end, [start[0], end[1]], start] : [start, end];
    preview = corners.map(([x, y]) => [x / SCALE, 0.04, y / SCALE]);
  }
  if (tool === 'measure' && !draft) {
    preview = measurePoints.map(({ x, y }) => [x / SCALE, 0.04, y / SCALE]);
  }
  // [本组修改] 设备图层标签数据（设备名 + 实际状态、房间名 + 温湿度）
  const devices = useHouseStore((s) => s.devices);
  const samples = useHouseStore((s) => s.samples);
  const labels = useMemo(() => {
    if (!showDeviceLayer) return [];
    const rooms = objects.filter((o) => o.type === 'room');
    const roomOf = (o) => rooms.find((r) => contains({x:r.x-r.width/2,y:r.y-r.height/2,w:r.width,h:r.height,polygon:r.polygon},o.x,o.y));
    const list = rooms.map((r) => {
      const smp = samples.find((x) => x.roomId === (r.roomId ?? r.id));
      return {
        id: `room-${r.id}`,
        kind: 'room',
        pos: [r.x / SCALE, 0.05, r.y / SCALE],
        text: r.name,
        extra: smp?.temperature !== undefined ? `${smp.temperature.toFixed(1)}℃ · ${Math.round(smp.humidity ?? 0)}%` : '',
      };
    });
    for (const o of objects) {
      if (o.type !== 'device') continue;
      const device = o.deviceId ? devices.find((d) => d.deviceId === String(o.deviceId)) : undefined;
      const vis = deviceVisual(o.deviceType, device, samples.find((x) => x.roomId === (roomOf(o)?.roomId ?? roomOf(o)?.id)));
      const top = ((o.elevation ?? 0) + (o.depth ?? 0)) / SCALE + 0.18;

      list.push({ id: `dev-${o.id}`, kind: 'device', pos: [(o.x || 0) / SCALE, top, (o.y || 0) / SCALE], text: `${o.name}：${vis.label}`, tone: TONE_STYLE[vis.tone], deviceId: o.deviceId || '' });
    }
    return list;
  }, [objects, devices, samples, showDeviceLayer]);
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const elementsRef = useRef(new Map());

  return (
    <div className="absolute inset-0 w-full h-full" data-testid="canvas-3d">
      <Canvas shadows camera={{ position: [10, 10, 10], fov: 45 }}>
        <FloorDropProjection projectDrop={projectDrop} scaleBar={scaleBar} />
        {preview.length > 0 && <Line points={preview} color="#a78bfa" lineWidth={3} depthTest={false} renderOrder={1000} />}
        <color attach="background" args={[nightMode ? '#03050A' : '#0B0F1A']} />
        <fog attach="fog" args={[nightMode ? '#03050A' : '#0B0F1A', 40, 90]} />
        <SceneContent
          zoomAction={zoomAction}
          setZoomPercent={setZoomPercent}
          objects={objects}
          selectedIds={selectedIds}
          selectObject={selectObject}
          clearSelection={clearSelection}
          updateObject={updateObject}
          startDragHistory={_pushHistory}
          viewMode={viewMode}
          labelsRef={labelsRef}
          elementsRef={elementsRef}
        />
      </Canvas>
      <div className="floor-scale"><span ref={scaleBar} />0.5 m</div>
      <div className="canvas-zoom-controls" data-testid="zoom-controls">
        <button className="zoom-ctrl-btn" title="放大" onClick={() => zoomAction.current?.(1.15)}><ZoomIn size={15} /></button>
        <button className="zoom-ctrl-percent" title="恢复 100%" onClick={() => zoomAction.current?.(1)}>{zoomPercent}%</button>
        <button className="zoom-ctrl-btn" title="缩小" onClick={() => zoomAction.current?.(1 / 1.15)}><ZoomOut size={15} /></button>
        <div className="zoom-ctrl-divider" />
        <button className="zoom-ctrl-btn" title="重置视图" onClick={() => zoomAction.current?.(1)}><RotateCcw size={14} /></button>
      </div>
      {tool && <div className="absolute inset-0" style={{ cursor: 'crosshair', touchAction: 'none', zIndex: 2 }}
        onPointerDown={startDrawing} onPointerUp={finishRoom} onPointerCancel={() => setDraft(null)}
        onPointerMove={event => {
          if (!event.isPrimary || !draft) return;
          const end = floorPoint(event);
          if (end) setDraft({ ...draft, end });
        }}
      />}
      {tool === 'measure' && <div style={{ position: 'absolute', top: 12, left: 12, zIndex: 3, pointerEvents: 'none', background: '#101827', color: 'white', padding: '6px 10px', borderRadius: 8 }}>
        {preview.length === 2
          ? `地面距离 ${Math.hypot(preview[1][0] - preview[0][0], preview[1][2] - preview[0][2]).toFixed(2)} 米`
          : '依次点击地面上的两点测距'}
      </div>}
      <div className="h3d-label-layer">
        {labels.map((label) => (
          <div
            key={label.id}
            ref={(el) => {
              if (el) elementsRef.current.set(label.id, el);
              else elementsRef.current.delete(label.id);
            }}
            className={label.kind === 'room' ? 'h3d-room-label' : 'h3d-badge'}
            data-testid={label.kind === 'room' ? 'room-label-3d' : 'device-badge-3d'}
            data-device-id={label.deviceId}
            style={label.tone ? { background: label.tone.bg, color: label.tone.fg, borderColor: label.tone.border } : undefined}
          >
            {label.text}
            {label.extra && <span> {label.extra}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
