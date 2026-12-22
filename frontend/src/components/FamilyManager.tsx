import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { UsersRound, UserRound, RefreshCw, UserRoundPlus, Copy, Check, ShieldCheck } from "lucide-react";
import { api } from "../api/client";
import { Modal } from "./Dialogs";

export default function FamilyManager(){
  const [open,setOpen]=useState(false);
  const [members,setMembers]=useState<Awaited<ReturnType<typeof api.members>>>([]);
  const [code,setCode]=useState("");
  const [copied,setCopied]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    setCopied(false);
    if(!code)return;
    const timer=window.setTimeout(()=>setCode(""),900000);
    return ()=>window.clearTimeout(timer);
  },[code]);
  useEffect(()=>{
    if(!open || busy || !code)return;
    let active=true;
    const timer=window.setInterval(async()=>{
      try{
        const latest=await api.members();
        if(active && latest.some(m=>!members.some(old=>old.username===m.username))){
          setMembers(latest);
          setCode("");
        }
      }catch{ /* A manual refresh remains available. */ }
    },3000);
    return ()=>{active=false;window.clearInterval(timer)};
  },[open,busy,code,members]);
  async function run(action?:()=>Promise<unknown>){
    setBusy(true);
    setError("");
    try{
      await action?.();
      const latest=await api.members();
      if(code && latest.some(m=>!members.some(old=>old.username===m.username)))setCode("");
      setMembers(latest);
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <>
    <button className="btn" onClick={()=>{setOpen(true);setCode("");void run()}}><UsersRound size={16}/>家庭管理</button>
    {open && createPortal(<div className="ehc family-dialog">
      <Modal title="家庭管理" width={480} onClose={()=>{if(!busy){setOpen(false);setCode("")}}}>
        <div className="family-heading">
          <b>家庭成员 <span>{members.length}</span></b>
          <button className="link" title="刷新成员" aria-label="刷新成员" disabled={busy} onClick={()=>void run()}><RefreshCw size={15}/>刷新</button>
        </div>
        {members.map(m=><div className="family-person" key={m.username}>
          <span className="member-icon"><UserRound size={20}/></span>
          <div><b>{m.username}</b><div className={m.granted?"member-state granted":"member-state"}>{m.granted?"已共享明细":"仅共享摘要"}</div></div>
          <button disabled={busy} onClick={()=>{
            if(confirm((m.granted?"确认撤销以下账号的明细权限？":"允许以下账号编辑户型并查看活动明细和历史曲线？")+" "+m.username))
              void run(()=>api.share(!m.granted,m.username));
          }}>{m.granted?"撤销授权":"授权明细"}</button>
          <button className="link danger member-remove" disabled={busy} onClick={()=>{
            if(confirm("移除 "+m.username+"？对方将退出家庭，重新加入需要新的邀请码。"))
              void run(()=>api.removeMember(m.username));
          }}>移除</button>
        </div>)}
        {!members.length&&!error&&<div className="empty">{busy?"正在加载…":"暂无成员，邀请家人加入吧"}</div>}
        <details className="family-help">
          <summary><ShieldCheck size={15}/>权限说明</summary>
          <p>仅共享摘要 · 查看关怀摘要、管理场景</p>
          <p>共享明细 · 还可编辑户型、查看活动记录和历史曲线</p>
        </details>
        {error&&<div role="alert" className="error-box">{error}</div>}
        {code&&<div className="invite-box">
          <div>家庭邀请码 <small>15 分钟内有效 · 限用一次</small></div>
          <div><code>{code}</code>
            <button className="link" onClick={async()=>{
              try{await navigator.clipboard.writeText(code);setCopied(true)}
              catch{setError("请选中邀请码手动复制")}
            }}>{copied?<Check size={16}/>:<Copy size={16}/>}{copied?"已复制":"复制"}</button>
          </div>
        </div>}
        <button className="primary invite-action" disabled={busy} onClick={()=>{
          if(!code||confirm("重新生成后原邀请码将失效，确定继续？"))void run(async()=>setCode((await api.invite()).code))
        }}><UserRoundPlus size={17}/>{code?"重新生成邀请码":"邀请家人"}</button>
      </Modal>
    </div>,document.body)}
  </>;
}

import { useHouseStore } from "../bridge/useHouseStore";

export function InviteElder(){
  const dirty=useHouseStore(s=>s.dirty);
  const [open,show]=useState(false);
  const [code,setCode]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [copied,setCopied]=useState(false);
  useEffect(()=>{
    if(!code)return;
    const timer=setTimeout(()=>{setCode("");setError("邀请码已过期，请重新生成")},900000);
    return ()=>clearTimeout(timer);
  },[code]);
  async function generate(){
    setBusy(true);setError("");setCopied(false);
    try{setCode((await api.inviteElder()).code)}
    catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  return <>
    <button className="btn" onClick={()=>show(true)}><UserRoundPlus size={16}/>邀请老人</button>
    {open && createPortal(<div className="ehc family-dialog">
      <Modal title="邀请老人加入家庭" width={440} onClose={()=>show(false)}>
        <p>老人加入后，你将只能查看摘要。请老人在「家庭管理」中授权后再编辑户型。</p>
        {dirty?<p>请先保存户型，再邀请老人。</p>:<>
          {code && <div className="invite-box">
            <strong>{code}</strong>
            <button className="link" onClick={async()=>{
              try{await navigator.clipboard.writeText(code);setCopied(true)}
              catch{setError("请手动复制邀请码")}
            }}>{copied?"已复制":"复制"}</button>
            <p>15 分钟内有效，仅可使用一次。</p>
          </div>}
          <p>请老人选择「老人」→「用邀请码加入家庭」，选中你的家庭，填写邀请码和自己的账号、密码。</p>
          <button className="primary invite-action" disabled={busy} onClick={generate}>{code?"重新生成邀请码":"生成邀请码"}</button>
        </>}
        {error && <div className="error-box">{error}</div>}
      </Modal>
    </div>,document.body)}
  </>;
}
