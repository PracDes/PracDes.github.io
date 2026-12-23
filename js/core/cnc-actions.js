import { cncFigures, cncChange } from './cnc-figures.js';
import { JPY_END, metres, decodeCncFigure, setCncAnchor } from './cnc-record.js';
import { sheet } from './np-drilling.js';

const pack=(rows,end)=>rows.map(r=>r.join('\\')).concat(end?[JPY_END]:[]).join('\\');
const curve=f=>f?.supported&&f.points.every(p=>p.type==='line'||p.type==='groove');

// Form16.Smesh_Freza_DetJPY_Kriv: offset bisectors, keeping ends on their original board edge.
function cutterOffset(points,w,h,tool,side){
  if(points.length<2||!points.every(p=>p.kind==='O'||p.kind==='-')||!(tool>0)||![-1,1].includes(side))return null;
  const dist=(i,j)=>Math.hypot(points[i].x-points[j].x,points[i].y-points[j].y);
  const closed=points.length>2 && dist(0,points.length-1)<=.001, m=points.length-Number(closed);
  const neighbour=(i,delta)=>{for(let n=1;n<m;n++){let j=i+n*delta;if(closed)j=(j%m+m)%m;else if(j<0||j>=m)break;if(dist(i,j)>.001)return j;}return -1;};
  const normal=(a,b)=>{const d=dist(a,b);return [(points[a].y-points[b].y)/d,(points[b].x-points[a].x)/d];};
  let d=side*tool/2;
  if(closed && points.slice(0,m).reduce((a,p,i)=>a+p.x*points[(i+1)%m].y-points[(i+1)%m].x*p.y,0)>0)d=-d;
  const result=[];
  for(let i=0;i<m;i++){
    const p=points[i],j=neighbour(i,-1),k=neighbour(i,1);
    if(j<0&&k<0)return null;
    const a=j<0?normal(i,k):normal(j,i);let b=k<0?a:normal(i,k),dot=1+a[0]*b[0]+a[1]*b[1];
    if(dot<1e-6){dot=2;b=a;}
    let dx=d*(a[0]+b[0])/dot,dy=d*(a[1]+b[1])/dot;
    if(j<0||k<0){
      const n=j<0?k:j,l=dist(i,n),ux=(points[n].x-p.x)/l,uy=(points[n].y-p.y)/l;
      let ex=p.x<=.2||p.x>=w-.2,ey=p.y<=.2||p.y>=h-.2;
      if(ex&&ey){if(Math.abs(ux)>=Math.abs(uy))ey=false;else ex=false;}
      const t=ex&&Math.abs(ux)>1e-6?-dx/ux:ey&&Math.abs(uy)>1e-6?-dy/uy:0;dx+=t*ux;dy+=t*uy;
    }
    result.push([p.x+dx,p.y+dy]);
  }
  if(closed)result.push(result[0]);return result;
}
export function cncCopy(part,selection,all){
  const figs=cncFigures(part);if(all)return figs.length&&figs.every(f=>f.supported)?figs.map(f=>f.raw):null;
  const f=figs.find(f=>f.index===selection?.index);return f?.supported?[pack(f.points.slice(selection.point).map(p=>p.row),false)]:null;
}
export function cncExtra(part,sel,action,args={}){
  const figures=cncFigures(part), all=figures.length>0&&figures.every(f=>f.supported);
  const raw=part.data.jpyFigures??[],f=figures.find(f=>f.index===sel?.index);
  if(action==='paste'){
    const clips=args.clip?.map((s,i)=>decodeCncFigure(s,i));
    if(!clips?.length||!clips.every(f=>f.supported))return false;
    const last=raw.length?decodeCncFigure(raw.at(-1)):null;if(last&&!last.closed&&!last.supported)return false;
    const out=[...raw];if(last&&!last.closed)out[out.length-1]+='\\'+JPY_END;
    for(const [i,c] of clips.entries())out.push(c.raw+(!c.closed&&i<clips.length-1?'\\'+JPY_END:''));
    part.data.jpyFigures=out;return true;
  }
  if(action==='deleteAll'){if(!all)return false;delete part.data.jpyFigures;if(part.data.drilling?.manual)part.data.drilling.manual=[];return true;}
  if(action==='moveAll'){
    if(!all||![args.dx,args.dy].every(Number.isFinite)||(!args.dx&&!args.dy))return false;
    const temp=Object.create(part);temp.data=structuredClone(part.data);
    for(const fig of figures)if(!cncChange(temp,{index:fig.index,point:0},'moveFigure',args))return false;
    part.data=temp.data;return true;
  }
  const [a,b]=sheet(part),w=a.length,h=b.length;
  if(action==='convert'||action==='convertAll'){
    const list=action==='convert'?[f]:figures;if(!list.length||action==='convertAll'&&!all||!args.diameter||args.diameter<=0||![args.diameter,args.depth].every(Number.isFinite))return false;
    const out=[...raw];let changed=false;
    for(const q of list){
      if(!curve(q)||typeof q.index!=='number')continue;
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
      for(const p of q.points){x0=Math.min(x0,p.x);y0=Math.min(y0,p.y);x1=Math.max(x1,p.x);y1=Math.max(y1,p.y);}
      const p=q.points[0];
      out[q.index]=pack([[metres((x0+x1)/2),metres((y0+y1)/2),metres(args.depth),metres(args.diameter),p.tool,'0','0','0','0','0']],true);changed=true;
    }
    if(changed)part.data.jpyFigures=out;return changed;
  }
  if(!f?.supported||!f.points[sel.point])return false;
  const i=sel.point;
  if(action==='removePoints'){
    if(!Number.isSafeInteger(args.count)||args.count<1)return false;
    if(typeof f.index!=='number')return cncChange(part,sel,'deletePoint');
    const rows=f.points.map(p=>p.row);rows.splice(i,args.count);
    if(!rows.length)raw.splice(f.index,1);else raw[f.index]=pack(rows,f.closed);return true;
  }
  if(!curve(f)||typeof f.index!=='number')return false;
  const rows=f.points.map(p=>p.row);
  if(action==='join'){
    const prev=figures.find(q=>q.index===f.index-1);if(i!==0||!curve(prev)||!prev.closed)return false;
    raw.splice(f.index-1,2,pack([...prev.points.map(p=>p.row),...rows],f.closed));return true;
  }
  if(action==='split'||action==='splitReverse'){
    if(i===0||i===rows.length-1)return false;
    const left=action==='split'?rows.slice(0,i):rows.slice(0,i+1);
    const right=action==='split'?rows.slice(i+1):rows.slice(i).reverse();
    raw.splice(f.index,1,pack(left,true),pack(right,f.closed));return true;
  }
  let coords;
  if(action==='rotate'){
    if(!Number.isFinite(args.angle)||args.angle%360===0)return false;const t=args.angle*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
    coords=f.points.map((p,j)=>j<i?[p.x,p.y]:[c*(p.x-w/2)-s*(p.y-h/2)+w/2,s*(p.x-w/2)+c*(p.y-h/2)+h/2]);
  }else if(action==='offset')coords=cutterOffset(f.points,w,h,args.tool,args.side);
  if(!coords||coords.some(q=>!q.every(Number.isFinite)))return false;
  const fresh=pack(rows.map((r,j)=>{const row=[...coords[j].map(metres),...r.slice(2)];setCncAnchor(row,r[5],w,h);return row;}),f.closed);
  if(fresh===f.raw)return false;raw[f.index]=fresh;return true;
}
