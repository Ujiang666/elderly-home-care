import { CATEGORIES, sketchDataUrl } from "../data/catalog";
import type { Device, FurnitureItem, FurnitureType, Layout } from "../types";

export interface ListFilter {
  q: string;
  roomId: string;
  cat: string;
}

interface Props {
  layout: Layout;
  types: FurnitureType[];
  devices: Device[];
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
  const typeOf = (id: string) => p.types.find((t) => t.typeId === id);
  const roomOf = (id: string) => p.layout.rooms.find((r) => r.id === id);
  const rows = filterItems(p.layout, p.types, p.filter);
  const set = (patch: Partial<ListFilter>) => p.onFilter({ ...p.filter, ...patch });

  return (
    <div className="panel-body">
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
        <div className="badge center">共 {rows.length} 件</div>
      </div>

      <table className="list">
        <thead>
          <tr>
            <th>名称</th>
            <th>类别</th>
            <th>房间</th>
            <th>位置(cm)</th>
            <th>设备</th>
            {!p.readOnly && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => {
            const t = typeOf(f.typeId);
            const d = f.deviceId ? p.devices.find((x) => x.deviceId === f.deviceId) : undefined;
            return (
              <tr key={f.id} className={p.selectedId === f.id ? "sel" : ""} onClick={() => p.onSelect(f.id)} title="点击在平面图上定位">
                <td>
                  <img className="thumb" src={sketchDataUrl(f.typeId, t?.category ?? "家具")} alt="" width={18} height={18} />
                  {f.name ?? t?.name}
                  {!/^\d+$/.test(f.id) && <span className="new-tag">未保存</span>}
                </td>
                <td>{t?.category}</td>
                <td>{roomOf(f.roomId)?.name ?? f.roomId}</td>
                <td>
                  {Math.round(f.x)},{Math.round(f.y)}
                </td>
                <td>{d ? <span style={{ color: d.online ? "#15803d" : "#b91c1c" }}>{d.online ? "在线" : "离线"}</span> : f.deviceId ? `#${f.deviceId}` : "—"}</td>
                {!p.readOnly && (
                  <td>
                    <button
                      className="link danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        p.onDelete(f.id);
                      }}
                    >
                      删除
                    </button>
                  </td>
                )}
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} className="empty">
                {p.layout.furniture.length === 0 ? "还没有物品：从左侧家具库拖一个到平面图上" : "没有匹配的物品"}
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="hint">位置为家具中心点在整屋画布中的坐标；导出文件里是房间内左上角坐标（与后端一致）。</p>
    </div>
  );
}
