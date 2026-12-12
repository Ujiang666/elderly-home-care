import { sketchDataUrl } from "../data/catalog";
import type { FurnitureType } from "../types";

interface Props {
  types: FurnitureType[];
  categories: readonly string[];
  activeCat: string;
  onCategory: (c: string) => void;
  onPick: (typeId: string) => void;
  pendingType: string | null;
  disabled: boolean;
}

function capabilitySummary(t: FurnitureType): string {
  if (t.capabilities.length === 0) return "纯家具";
  return t.capabilities.map((c) => (c.writable ? c.label : `${c.label}(只读)`)).join(" · ");
}

export default function FurnitureLibrary(p: Props) {
  const list = p.types.filter((t) => p.activeCat === "全部" || t.category === p.activeCat);
  const count = (c: string) => p.types.filter((t) => t.category === c).length;

  return (
    <aside className="panel library">
      <div className="panel-head">
        <span>家具库</span>
        <span className="badge">{p.types.length} 种</span>
      </div>
      <div className="panel-body">
        <div className="cats">
          {["全部", ...p.categories].map((c) => (
            <button key={c} className={p.activeCat === c ? "active" : ""} onClick={() => p.onCategory(c)}>
              {c}
              {c !== "全部" && <small> {count(c)}</small>}
            </button>
          ))}
        </div>

        {list.map((t) => (
          <button
            key={t.typeId}
            className={`type-card ${p.pendingType === t.typeId ? "active" : ""}`}
            disabled={p.disabled}
            draggable={!p.disabled}
            onDragStart={(e) => {
              e.dataTransfer.setData("text/x-furniture-type", t.typeId);
              e.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => p.onPick(t.typeId)}
            title={`${t.typeId} · 默认尺寸 ${t.defaultSize.w}×${t.defaultSize.h} cm\n能力：${capabilitySummary(t)}`}
          >
            <img className="sketch" src={sketchDataUrl(t.typeId, t.category)} alt={`${t.name}示意图`} width={40} height={40} draggable={false} />
            <span>
              <b>{t.name}</b>
              <small>
                {t.category} · {t.defaultSize.w}×{t.defaultSize.h} cm
              </small>
              <small className="caps">{capabilitySummary(t)}</small>
            </span>
          </button>
        ))}
        {list.length === 0 && <div className="empty">该分类暂无类型（后端注册后会自动出现）</div>}

        <p className="hint" style={{ marginTop: 12 }}>
          把类型拖到平面图上，或点一下类型再到图上点击。
          <br />
          属性控件由后端能力配置生成，新增设备类型不用改前端代码。
        </p>
      </div>
    </aside>
  );
}
