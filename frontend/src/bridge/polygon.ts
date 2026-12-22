import { ShapeUtils, Vector2 } from 'three';
type P=[number,number];
type Box={x:number;y:number;w:number;h:number;polygon?:P[]};
function ring({x,y,w,h,polygon}:Box):P[]{
  return polygon ? polygon.map(([a,b])=>[x+a,y+b]) : [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
}
const cross=(a:P,b:P,p:P)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
const edges=(ps:P[])=>ps.map((a,i)=>[a,ps[(i+1)%ps.length]] as [P,P]);
function on(a:P,b:P,p:P){
  return Math.abs(cross(a,b,p))<1e-6 && p.every((v,i)=>(v-a[i])*(v-b[i])<=1e-6);
}
export function contains(r:Box,x:number,y:number,boundary=true){
  let yes=false;
  for(const [a,b] of edges(ring(r))){
    if(on(a,b,[x,y]))return boundary;
    if((a[1]>y)!==(b[1]>y) && cross(a,b,[x,y])/(b[1]-a[1])>0)yes=!yes;
  }
  return yes;
}
function crosses(a:P,b:P,c:P,d:P){
  return cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0;
}
export function fits(r:Box,a:P,b:P){
  if(!contains(r,...a)||!contains(r,...b))return false;
  const points=[a,b];
  for(const [c,d] of edges(ring(r))){
    if(crosses(a,b,c,d))return false;
    if(on(a,b,c))points.push(c);
  }
  points.sort((p,q)=>p[0]-q[0]||p[1]-q[1]);
  return points.every(([x,y],i)=>!i||contains(r,(x+points[i-1][0])/2,(y+points[i-1][1])/2));
}
export function itemFits(r:Box,f:Box & {rotation:number}){
  const t=f.rotation*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
  const ps=ring({...f,x:-f.w/2,y:-f.h/2}).map(([x,y]):P=>[f.x+x*c-y*s,f.y+y*c+x*s]);
  return edges(ps).every(([a,b])=>fits(r,a,b));
}
function triangles(r:Box){
  const ps=ring(r);
  return ShapeUtils.triangulateShape(ps.map(([x,y])=>new Vector2(x,y)),[]).map(ids=>ids.map(i=>ps[i]));
}
export function overlaps(r:Box,s:Box){
  if(r.x>=s.x+s.w||s.x>=r.x+r.w||r.y>=s.y+s.h||s.y>=r.y+r.h)return false;
  if(!r.polygon&&!s.polygon)return true;
  return triangles(r).some(a=>triangles(s).some(b=>[...edges(a),...edges(b)].every(([u,v])=>{
    const project=(p:P)=>cross(u,v,p),x=a.map(project),y=b.map(project);
    return Math.max(...x)>Math.min(...y)&&Math.max(...y)>Math.min(...x);
  })));
}
export function outline(ps:P[]):Box{
  const xs=ps.map(p=>p[0]),ys=ps.map(p=>p[1]),x=Math.min(...xs),y=Math.min(...ys);
  const sides=edges(ps);
  if(ps.length<3||ps.length>100||!sides.reduce((sum,[a,b])=>sum+cross([0,0],a,b),0))
    throw Error('请用 3 至 100 个顶点围出房间');
  sides.forEach(([a,b],i)=>{
    for(const [j,[c,d]] of sides.entries()){
      if(j===i)continue;
      if(crosses(a,b,c,d)|| (c!==a&&c!==b&&on(a,b,c)))throw Error('墙体不能交叉或折返');
    }
  });
  return {x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y,polygon:ps.map(([a,b])=>[a-x,b-y])};
}
