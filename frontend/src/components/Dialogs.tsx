import { api, directory, type HomeEntry } from "../api/client";
import { Eye, EyeOff } from "lucide-react";
import { useRef, useState, useEffect } from "react";
import type { ReactNode } from "react";
import type { ImportResult } from "../lib/importExport";
import type { LayoutProblem } from "../api/adapter";
import type { Role, Room } from "../types";

export function Modal(p: { title: string; children: ReactNode; onClose?: () => void; width?: number }) {
  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && p.onClose?.()}>
      <div className="modal" style={{ width: p.width ?? 420 }} role="dialog" aria-label={p.title}>
        <div className="modal-head">
          <b>{p.title}</b>
          {p.onClose && (
            <button className="link" onClick={p.onClose} aria-label="关闭">
              ✕
            </button>
          )}
        </div>
        <div className="modal-body">{p.children}</div>
      </div>
    </div>
  );
}

const DEFAULT_ACCOUNT: Record<Role, string> = { child: "child", elder: "elder" };

export function LoginDialog(p: {
  role: Role;
  mock: boolean;
  error: string | null;
  busy: boolean;
  onRole: (r: Role) => void;
  onSubmit: (username: string, password: string) => void;
  onCancel?: () => void;
}) {
  const [username, setUsername] = useState(DEFAULT_ACCOUNT[p.role]);
  const [password, setPassword] = useState(p.mock ? `${DEFAULT_ACCOUNT[p.role]}-demo` : "");
  const [visible, setVisible] = useState(false);
  const [homes,setHomes]=useState<HomeEntry[]>([]);
  const [slot,setSlot]=useState(Number(sessionStorage.getItem("home.slot")||0));
  const [register,setRegister]=useState(false);
  useEffect(()=>{if(!p.mock) void directory("").then(setHomes).catch(()=>setError("暂时无法读取家庭列表"));},[p.mock]);
  const [joining,joinMode]=useState(false);
  const [code,setCode]=useState("");
  const [joiningBusy,setJoiningBusy]=useState(false);
  const [error,setError]=useState("");
  const switchRole = (r: Role) => {
    setRegister(false);joinMode(false);setError("");setVisible(false);
    p.onRole(r);
    setUsername(slot?(homes.find(h=>h.id===slot&&h.role===r)?homes.find(h=>h.id===slot)?.owner||"":""):DEFAULT_ACCOUNT[r]);
    setPassword(p.mock ? `${DEFAULT_ACCOUNT[r]}-demo` : "");
  };
  return (
    <Modal title="居家温度关怀系统" onClose={p.onCancel}>
      <form
        onSubmit={async(e) => {
          e.preventDefault();
          if ((register || joining) && (!password.trim() || password.length < 8 || new TextEncoder().encode(password).length > 72)) {
            setError("密码至少 8 位，最多 72 字节");
            return;
          }
          if(!p.mock) {
            setJoiningBusy(true);
            setError("");
            try{
              let selected=slot;
              if(register){
                const home:HomeEntry=await directory("",{username:username.trim(),password,role:p.role});
                selected=home.id;
                setHomes([...homes,home]);setSlot(selected);setRegister(false);
              } else if(selected) await directory("/open",{id:selected});
              sessionStorage.setItem("home.slot",String(selected));
            }catch(err){setError((err as Error).message);return;}
            finally{setJoiningBusy(false);}
          }
          if(joining){
            setJoiningBusy(true);
            try{await api.join(username.trim(),password,code.trim(),p.role);joinMode(false);setError("");}
            catch(e){setError((e as Error).message);return;}
            finally{setJoiningBusy(false);}
          }
          p.onSubmit(username.trim(), password);
        }}
      >
        <div className="seg" hidden={joiningBusy}>
          <button type="button" className={p.role === "child" ? "active" : ""} onClick={() => switchRole("child")}>
            家庭管理员
          </button>
          <button type="button" className={p.role === "elder" ? "active" : ""} onClick={() => switchRole("elder")}>
            老人
          </button>
        </div>
        <div className="field">
          {!p.mock && !register && <><label>选择家庭</label>
            <select aria-label="选择家庭" style={{width:"100%",marginBottom:12}} value={slot} disabled={joiningBusy} onChange={e=>{
              const id=Number(e.target.value);setSlot(id);setPassword("");setError("");
              setUsername(joining?"":id?(homes.find(h=>h.id===id&&h.role===p.role)?homes.find(h=>h.id===id)?.owner||"":""):DEFAULT_ACCOUNT[p.role]);
            }}>
              <option value={0}>张阿姨家（演示）</option>
              {homes.map(h=><option key={h.id} value={h.id}>{h.owner} 的家</option>)}
            </select></>}
          {register && <p className="hint">{p.role==="child"?"创建后可先布置户型，再邀请老人加入。":"创建后可邀请家人加入。"}账号使用 3～32 位字母、数字或下划线，密码至少 8 位。</p>}
          {joining && <><label>家庭邀请码</label><input required value={code} onChange={e=>setCode(e.target.value)} placeholder={p.role==="elder"?"请向家庭创建者获取邀请码":"请向老人获取邀请码"}/>
          <p className="hint">新账号会自动注册。重新加入请填写原账号与密码。</p></>}
          <label>账号</label>
          <input value={username} autoComplete="username" onChange={(e) => setUsername(e.target.value)} />
        </div>
        <div className="field">
          <label>密码</label>
          <div className="password-field"><input type={visible ? "text" : "password"} value={password} autoComplete={register||joining?"new-password":"current-password"} onChange={(e) => setPassword(e.target.value)} autoFocus={!p.mock} /><button type="button" className="btn-icon" aria-label={visible ? "隐藏密码" : "显示密码"} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div>
        </div>
        {(error||(!joining&&p.error)) && <div className="error-box">{error||p.error}</div>}
        {!p.mock && !joining && <button type="button" className="link" disabled={joiningBusy||p.busy}
          onClick={()=>{setRegister(!register);setUsername("");setPassword("");setError("");setVisible(false);}}>
          {register?"返回登录":"注册并创建家庭"}</button>}
        {!p.mock && !register && <button type="button" className="link" disabled={joiningBusy||p.busy} onClick={()=>{
          setCode("");joinMode(!joining);setError("");setUsername("");setPassword("");setVisible(false);
        }}>{joining?"返回登录":"用邀请码加入家庭"}</button>}

        <div className="modal-actions">
          <button type="submit" className="primary" disabled={joiningBusy||p.busy || !username || !password}>
            {joiningBusy?"处理中…":register?"创建并登录":joining?"加入并登录":p.busy ? "登录中…" : "登录"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ImportDialog(p: {
  rooms: Room[];
  defaultRoomId: string | null;
  result: ImportResult | null;
  onUnknown: (code: string) => void;
  onPick: (file: File, targetRoomId: string | null) => void;
  onApply: () => void;
  onClose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [target, setTarget] = useState<string>(p.defaultRoomId ?? p.rooms[0]?.id ?? "");
  const r = p.result;
  return (
    <Modal title="导入物品（CSV / JSON）" onClose={p.onClose} width={560}>
      {!r ? (
        <>
          <p className="hint">
            支持本系统导出的文件（含 roomId 列），以及后端单房间导出的 CSV（表头 type,name,x,y,width,height,rotation,deviceId）。
            后者没有房间列，会导入到下面选择的房间。坐标是房间内左上角，单位 cm。
          </p>
          <div className="field">
            <label>没有房间列时导入到</label>
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {p.rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </select>
          </div>
          <div className="modal-actions">
            <button className="primary" onClick={() => fileRef.current?.click()}>
              选择文件…
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.csv,application/json,text/csv"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) p.onPick(f, target || null);
              e.target.value = "";
            }}
          />
        </>
      ) : (
        <>
          <div className="import-summary">
            <div>
              <b>{r.total}</b>
              <span>文件中的条目（{r.format}）</span>
            </div>
            <div className="ok">
              <b>{r.items.length}</b>
              <span>校验通过</span>
            </div>
            <div className={r.errors.length ? "bad" : ""}>
              <b>{r.errors.length}</b>
              <span>出错已跳过</span>
            </div>
          </div>
          {r.errors.length > 0 && (
            <div className="error-list">
              <table className="list">
                <thead>
                  <tr>
                    <th style={{ width: 70 }}>{r.format === "CSV" ? "行号" : "序号"}</th>
                    <th>原因</th>
                  </tr>
                </thead>
                <tbody>
                  {r.errors.map((e, i) => (
                    <tr key={i}>
                      <td>{e.line || "—"}</td>
                      <td>{e.message} {e.unknownType && <button className="link" onClick={() => p.onUnknown(e.unknownType!)}>新增类型</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="hint">点“加入平面图”后，通过校验的物品会作为新物品加到图上，按“保存布局”后写入后端；错误行不会导入。</p>
          <div className="modal-actions">
            <button onClick={p.onClose}>取消</button>
            <button className="primary" disabled={r.items.length === 0} onClick={p.onApply}>
              加入平面图（{r.items.length} 件）
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

export function RoomNameDialog(p: { size: { w: number; h: number }; existing: string[]; onOk: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(`房间${p.existing.length + 1}`);
  const dup = p.existing.includes(name.trim());
  return (
    <Modal title="新建房间" onClose={p.onCancel}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !dup) p.onOk(name.trim());
        }}
      >
        <p className="hint">
          尺寸 {(p.size.w / 100).toFixed(1)} m × {(p.size.h / 100).toFixed(1)} m，会沿轮廓生成外墙。
        </p>
        <div className="field">
          <label>房间名称</label>
          <input value={name} maxLength={100} autoFocus onChange={(e) => setName(e.target.value)} />
        </div>
        {dup && <div className="error-box">已有同名房间（后端要求房间名唯一）</div>}
        <div className="modal-actions">
          <button type="button" onClick={p.onCancel}>
            取消
          </button>
          <button type="submit" className="primary" disabled={!name.trim() || dup}>
            创建
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ProblemsDialog(p: { problems: LayoutProblem[]; onClose: () => void; onLocate: (target: string) => void }) {
  return (
    <Modal title={`无法保存：${p.problems.length} 处问题`} onClose={p.onClose} width={520}>
      <p className="hint">按需求规格 UC-F3，家具超出房间轮廓、坐标为负或超出画布时拒绝保存。请调整后再保存。</p>
      <ul className="problems">
        {p.problems.map((x, i) => (
          <li key={i} onClick={() => p.onLocate(x.target)}>
            <b>{x.target}</b>：{x.message}
          </li>
        ))}
      </ul>
      <div className="modal-actions">
        <button className="primary" onClick={p.onClose}>
          知道了
        </button>
      </div>
    </Modal>
  );
}
