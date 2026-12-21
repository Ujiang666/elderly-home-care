import { MoreHorizontal } from "lucide-react";
import { Fragment, useState } from "react";
import { deviceVisual } from "../bridge/deviceVisual";
import { api } from "../api/client";
import { loadHouse } from "../bridge/persistence";
import { notify, useHouseStore } from "../bridge/useHouseStore";
import { CATEGORIES, sketchDataUrl } from "../data/catalog";
import type { Device, FurnitureItem, FurnitureType, Layout, RoomSample } from "../types";

export interface ListFilter {
  q: string;
  roomId: string;
  cat: string;
}

interface Props {
  layout: Layout;
  types: FurnitureType[];
  devices: Device[];
  samples: RoomSample[];
  selectedId: string | null;
  filter: ListFilter;
  readOnly: boolean;
  onFilter: (f: ListFilter) => void;
  onSelect: (id: string | null) => void;
  onDelete: (id: string) => void;
}

export function filterItems(layout: Layout, types: FurnitureType[], f: ListFilter): FurnitureItem[] {
  const q = f.q.trim().toLowerCase();
  return layout.furniture
    .filter((item) => {
      const t = types.find((x) => x.typeId === item.typeId);
      const text = `${item.name ?? ""} ${t?.name ?? ""} ${t?.category ?? ""} ${item.typeId}`.toLowerCase();
      return (q === "" || text.includes(q)) && (f.roomId === "all" || item.roomId === f.roomId) && (f.cat === "全部" || t?.category === f.cat);
    })
    .sort((a, b) => a.roomId.localeCompare(b.roomId) || (a.name ?? "").localeCompare(b.name ?? "", "zh"));
}

export default function ItemList(p: Props) {
  const [chosenType, setChosenType] = useState("");
  const [selectedDevice, chooseDevice] = useState("");
  const [editing,edit]=useState<"name"|"room"|null>(null);
  const [placement,setPlacement]=useState("全部物品");
  function close(){chooseDevice("");edit(null);}
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = useHouseStore(s => s.dirty || s.saving);
  const typeOf = (id: string) => p.types.find((t) => t.typeId === id);
  const roomOf = (id: string) => p.layout.rooms.find((r) => r.id === id);
  const placed=new Set(p.layout.furniture.map(f=>f.deviceId));
  const unplaced=p.devices.filter(d=>!placed.has(d.deviceId)).map(d=>({
    id:"unplaced-"+d.deviceId,deviceId:d.deviceId,roomId:d.roomId,name:d.name,
    typeId:p.types.find(t=>t.deviceType===d.typeId)?.typeId ?? d.typeId
  }));
  type Row = FurnitureItem | typeof unplaced[number];
  const rows: Row[] = placement==="未布放" ? [] : filterItems(p.layout,p.types,p.filter);
  if(placement!=="已布放") {
    const {roomId,cat,q}=p.filter;
    for(const d of unplaced){
      const t=typeOf(d.typeId);
      if((roomId==="all"||d.roomId===roomId)&&(cat==="全部"||cat===t?.category)
        && [d.name,t?.name,t?.category,d.typeId].join(" ").toLowerCase().includes(q.trim().toLowerCase())) rows.push(d);
    }
  }
  const set = (patch: Partial<ListFilter>) => {close();p.onFilter({ ...p.filter, ...patch });};
  async function change(d:Device,mode:"name"|"room"|"delete",value="",isPlaced=false){
    if(busy||dirty)return;
    if(mode==="delete"&&!confirm("永久删除「"+d.name+"」？设备、布放位置、采样、历史状态及指令记录都将被删除，无法撤销。"))return;
    if(mode==="room"&&value!==d.roomId&&isPlaced&&!confirm("更换房间后需在新房间重新布放，确定继续？"))return;
    setBusy(true);
    try{
      if(mode==="delete")await api.deleteDevice(d.deviceId);
      else await api.updateDevice(d.deviceId,mode==="name"?value.trim():d.name,Number(mode==="room"?value:d.roomId));
      close();
      if(await loadHouse())notify(mode==="delete"?"设备已删除":"设备已更新");
    }catch(error){notify(error instanceof Error?error.message:"操作失败","error");}
    finally{setBusy(false);}
  }

  return (
    <div className="panel-body item-panel">
      {!adding && <div className="inventory-head">
        {!p.readOnly && <button className="primary" onClick={()=>{close();setAdding(true)}} disabled={busy}>新增物品 / 设备</button>}
        <span className="muted-s">共 {rows.length} 件</span>
      </div>}
      {adding && <form className="filters item-create" onSubmit={async e => {
        e.preventDefault();
        if (busy || dirty) return;
        const fields = new FormData(e.currentTarget);
        const type = typeOf(String(fields.get("type")));
        if (!type) return;
        setBusy(true);
        try {
          if (type.deviceType) await api.createDevice(Number(fields.get("room")), type.deviceType, String(fields.get("name")).trim());
          else await api.createItem({name:String(fields.get("name")).trim(), type:type.typeId, roomId:Number(fields.get("room")), x:Number(fields.get("x")), y:Number(fields.get("y")), createDevice:!!type.deviceType});
          setAdding(false);setPlacement("全部物品");
          p.onFilter({q:"", roomId:"all", cat:"全部"});
          if (await loadHouse()) notify(type.deviceType ? "设备已新增，请从设备库拖入所选房间" : "物品已保存");
        } catch (error) { notify(error instanceof Error ? error.message : "新增失败", "error"); }
        finally { setBusy(false); }
      }}>
        <strong className="full-row">新增物品 / 设备</strong>
        <label className="full-row">名称<input name="name" required placeholder="输入物品名称" /></label>
        <label>类型<select name="type" value={chosenType || p.types[0]?.typeId || ""} onChange={e => setChosenType(e.target.value)}>{p.types.map(t => <option key={t.typeId} value={t.typeId}>{t.name}</option>)}</select></label>
        <label>房间<select name="room" required>{p.layout.rooms.filter(r => /^\d+$/.test(r.id)).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        {!typeOf(chosenType || p.types[0]?.typeId)?.deviceType && ["x","y"].map(axis => <label key={axis}>距房间{axis === "x" ? "左侧" : "上侧"}（cm）<input name={axis} type="number" min="0" step="1" defaultValue="0" required /></label>)}
        {dirty && <span className="full-row">请先保存当前布局</span>}
        <div className="item-actions full-row"><button type="button" disabled={busy} onClick={() => setAdding(false)}>取消</button><button type="submit" className="primary" disabled={busy || dirty}>{busy ? "正在保存…" : "确认新增"}</button></div>
      </form>}
      <div className="filters">
        <input placeholder="搜索名称 / 类别" value={p.filter.q} onChange={(e) => set({ q: e.target.value })} />
        <select value={p.filter.roomId} onChange={(e) => set({ roomId: e.target.value })}>
          <option value="all">全部房间</option>
          {p.layout.rooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <select value={p.filter.cat} onChange={(e) => set({ cat: e.target.value })}>
          <option value="全部">全部类别</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select aria-label="布放状态" value={placement} onChange={e=>{close();setPlacement(e.target.value)}}>
          {["全部物品","已布放","未布放"].map(label=><option key={label}>{label}</option>)}
        </select>
      </div>

      <table className="list">
        <thead>
          <tr>
            <th>名称</th>
            <th>类别</th>
            <th>房间</th>
            <th title="物品左上角距房间左侧、上侧的距离，单位为厘米">房内位置</th>
            <th>设备</th>
            {!p.readOnly && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => {
            const room = roomOf(f.roomId);
            const t = typeOf(f.typeId);
            const d = f.deviceId ? p.devices.find((x) => x.deviceId === f.deviceId) : undefined;
            const status = d && deviceVisual(d.typeId, d, p.samples.find(s => s.roomId === d.roomId));
            const onMap="x" in f;
            const expanded=d && d.deviceId===selectedDevice;
            return (
              <Fragment key={f.id}>
              <tr className={p.selectedId===f.id || expanded ? "sel":""} onClick={()=>{if(onMap)p.onSelect(f.id);else if(d&&!p.readOnly){edit(null);chooseDevice(expanded?"":d.deviceId)}}} title={onMap?"点击在平面图上定位":"尚未放入户型"}>
                <td>
                  <img className="thumb" src={t?.sketch || sketchDataUrl(f.typeId, t?.category ?? "家具")} alt="" width={18} height={18} />
                  {f.name ?? t?.name}
                  {onMap && !/^\d+$/.test(f.id) && <span className="new-tag">未保存</span>}
                </td>
                <td>{t?.category}</td>
                <td>{roomOf(f.roomId)?.name ?? f.roomId}</td>
                <td>
                  {!onMap ? <small className="muted-s">未布放</small> : room ? <small>左 {Math.round(f.x - f.w / 2 - room.x)} cm<br/>上 {Math.round(f.y - f.h / 2 - room.y)} cm</small> : "—"}
                </td>
                <td>{d && status ? (
                  <span className="item-device-state" tabIndex={0} aria-describedby={`device-state-${f.id}`} data-online={d.online}>
                    {d.online ? "在线" : "离线"}
                    <span role="tooltip" id={`device-state-${f.id}`}>{status.label}</span>
                  </span>
                ) : f.deviceId ? `#${f.deviceId}` : "—"}</td>
                {!p.readOnly && (
                  <td>
                    {d ? <button className="link device-more" aria-label={d.name+"更多操作"} title="更多操作" aria-expanded={!!expanded}
                      disabled={busy} onClick={e=>{e.stopPropagation();edit(null);chooseDevice(expanded?"":d.deviceId)}}>
                      <MoreHorizontal size={18}/></button> :
                      <button className="link danger" onClick={e=>{e.stopPropagation();p.onDelete(f.id)}}>{f.deviceId?"移出":"删除"}</button>}
                  </td>
                )}
              </tr>
              {d && expanded && !p.readOnly && <tr><td colSpan={6} className="inventory-tools">
                {editing ? <form onSubmit={e=>{
                  e.preventDefault();
                  void change(d,editing,String(new FormData(e.currentTarget).get("value")),onMap);
                }}>
                  {editing==="name"?<input name="value" aria-label="设备名称" defaultValue={d.name} maxLength={100} required autoFocus/>:
                    <select name="value" aria-label="所属房间" defaultValue={d.roomId}>{p.layout.rooms.filter(r=>/^\d+$/.test(r.id)).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>}
                  <button className="link" disabled={busy} type="button" onClick={()=>edit(null)}>取消</button>
                  <button className="primary" disabled={dirty||busy}>保存</button>
                </form> : <div>
                  <button disabled={dirty||busy} onClick={()=>edit("name")}>修改名称</button>
                  <button disabled={dirty||busy} onClick={()=>edit("room")}>更换房间</button>
                  {onMap && <button disabled={busy} onClick={()=>{close();p.onDelete(f.id)}}>移出户型</button>}
                  <button className="danger" disabled={dirty||busy} onClick={()=>void change(d,"delete")}>永久删除</button>
                </div>}
                {dirty && <small>请先保存布局，再修改或永久删除设备</small>}
              </td></tr>}
              </Fragment>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} className="empty">
                {p.layout.furniture.length === 0 && !p.devices.length ? "还没有物品：从左侧家具库拖一个到平面图上" : "没有匹配的物品"}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
