import { useState } from "react";
import { api } from "../api/client";
import type { FurnitureType } from "../types";
import { Modal } from "./Dialogs";

interface Field {
  id: number;
  label: string;
  type: "boolean" | "number" | "enum";
  values: string;
  min: string;
  max: string;
  unit: string;
  writable: boolean;
}

function field(id: number): Field {
  return {id, label: id === 0 ? "开关" : "", type: id === 0 ? "boolean" : "enum",
    values:"", min:"0", max:"100", unit:"", writable:true};
}

export default function TypeDialog(p: {code:string; onClose:()=>void; onCreated:(type:FurnitureType)=>void}) {
  const [device,setDevice] = useState(false);
  const [fields,setFields] = useState([field(0)]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const patch = (id:number, changes:Partial<Field>) =>
    setFields(rows => rows.map(row => row.id === id ? {...row,...changes} : row));
  return <Modal title="新增类型" onClose={busy ? undefined : p.onClose} width={490}>
    <form className="template-form" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      setError("");
      const data = new FormData(e.currentTarget);
      const text = (key:string) => String(data.get(key) ?? "").trim();
      const code = text("code").toUpperCase();
      try {
        const name = text("name");
        if (!name) throw new Error("请填写类型名称");
        const capabilities: Record<string, unknown> = {};
        const labels = new Set<string>();
        if (device) for (const row of fields) {
          const label = row.label.trim();
          if (!label || labels.has(label)) throw new Error("请为每项能力填写不同的名称");
          labels.add(label);
          const key = label === "开关" && row.type === "boolean" ? "power" : "setting" + row.id;
          const descriptor: Record<string,unknown> = {type:row.type,label,writable:row.writable};
          if (row.type === "enum") {
            const values = row.values.split(/[,，、]/).map(v=>v.trim()).filter(Boolean);
            if (!values.length || new Set(values).size !== values.length) throw new Error("请填写互不重复的选项");
            descriptor.values = values;
          } else if (row.type === "number") {
            if (+row.min >= +row.max) throw new Error("最大值应大于最小值");
            Object.assign(descriptor,{min:+row.min,max:+row.max,unit:row.unit.trim()});
          }
          capabilities[key] = descriptor;
        }
        setBusy(true);
        const type = await api.registerTemplate({code,name, category: device ? "设备" : "家具",
          defaultWidth:Number(text("width")),defaultHeight:Number(text("height")),
          modelHeight: Number(text("modelHeight")), elevation: Number(text("elevation")),
          ...(device ? {deviceType:code,capabilities} : {})});
        p.onCreated(type);
      } catch (e) { setError(e instanceof Error ? e.message : "新增失败"); }
      finally { setBusy(false); }
    }}>
      <label>种类<select value={device ? "device" : "furniture"} onChange={e=>setDevice(e.target.value === "device")}>
        <option value="furniture">普通家具</option><option value="device">模拟设备</option>
      </select></label>
      <label>类型名称<input name="name" required maxLength={100} placeholder={device ? "例如：风扇" : "例如：书架"} /></label>
      <label>类型代码（用于导入）<input name="code" required defaultValue={p.code} readOnly={!!p.code} pattern={device ? "[a-zA-Z0-9_]{2,30}" : "[a-zA-Z0-9_]{2,40}"} placeholder="例如：BOOKSHELF" title="至少两位英文字母、数字或下划线"/></label>
      <div className="filters" key={device ? "device" : "furniture"}>
        <label>左右宽（cm）<input name="width" required type="number" min="1" max="10000" defaultValue="50"/></label>
        <label>前后长（cm）<input name="height" required type="number" min="1" max="10000" defaultValue="50"/></label>
        <label>高（cm）<input name="modelHeight" required type="number" min="1" max="10000" defaultValue={device ? 15 : 80}/></label>
        <label>离地高度（cm）<input name="elevation" required type="number" min="0" max="10000" defaultValue={device ? 150 : 0}/></label>
      </div>
      {device && <><strong>设备能力</strong>{fields.map(row=><fieldset key={row.id}>
        <div className="filters">
          <label>能力名称<input required value={row.label} placeholder="例如：风速" onChange={e=>patch(row.id,{label:e.target.value})}/></label>
          <label>控件<select value={row.type} onChange={e=>patch(row.id,{type:e.target.value as Field["type"]})}>
            <option value="boolean">开关</option><option value="enum">选项</option><option value="number">数值</option>
          </select></label>
        </div>
        {row.type === "enum" && <label>选项（逗号分隔）<input required value={row.values} placeholder="低速，中速，高速" onChange={e=>patch(row.id,{values:e.target.value})}/></label>}
        {row.type === "number" && <div className="filters">{(["min","max","unit"] as const).map((key,i)=><label key={key}>{["最小值","最大值","单位"][i]}<input type={key==="unit"?"text":"number"} required={key!=="unit"} value={row[key]} onChange={e=>patch(row.id,{[key]:e.target.value})}/></label>)}</div>}
        <label>权限<select value={row.writable?"write":"read"} onChange={e=>patch(row.id,{writable:e.target.value==="write"})}><option value="write">可控制</option><option value="read">只读</option></select></label>
        {fields.length>1 && <button type="button" className="link" onClick={()=>setFields(fields.filter(f=>f.id!==row.id))}>移除能力</button>}
      </fieldset>)}
      <button type="button" onClick={()=>setFields([...fields,field(Math.max(...fields.map(f=>f.id))+1)])}>添加能力</button></>}
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" disabled={busy} onClick={p.onClose}>取消</button><button className="primary" disabled={busy}>{busy?"正在保存…":"保存类型"}</button></div>
    </form>
  </Modal>;
}
