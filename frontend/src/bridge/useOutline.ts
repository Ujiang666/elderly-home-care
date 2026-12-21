import {useEffect,useState} from 'react';
import {contains,outline} from './polygon';
import {checkRoomRect,roomsOf} from './geometry';
import {notify,useHouseStore} from './useHouseStore';
import type {DesignObject} from './designAdapter';

type Point=[number,number];
export function useOutline(active:boolean,objects:DesignObject[]){
  const [points,setPoints]=useState<Point[]>([]);
  useEffect(()=>{
    setPoints([]);
    const cancel=(e:KeyboardEvent)=>{if(e.key==='Escape')setPoints([])};
    window.addEventListener('keydown',cancel);
    return ()=>window.removeEventListener('keydown',cancel);
  },[active]);
  function advance(p:Point){
    if(!points.length&&roomsOf(objects).some(r=>contains(r,...p)))return false;
    if(points.length&&Math.hypot(p[0]-points[0][0],p[1]-points[0][1])<=15){
      try{
        const roomDraft=outline(points);
        const error=checkRoomRect(objects,roomDraft);
        if(error)throw Error(error);
        useHouseStore.getState().set({roomDraft});
      }catch(e){notify((e as Error).message,'error')}
      setPoints([]);
    }else if(!points.some(q=>p[0]===q[0]&&p[1]===q[1])){
      if(!points.length)notify('继续点击转角，点击起点闭合，Esc 取消');
      setPoints([...points,p]);
    }
    return true;
  }
  return {points,advance};
}
