import { AXIS_SIDES, EPS, OPPOSITE, SIDE_AXIS, faceAxes } from './geom.js';

import { JPY_END as end, metres, decodeCncFigure, resolveCncRaw } from './cnc-record.js';

const mm = text => Number(text.replace(',','.'))*1000;
const round = n => Math.round(n*100000)/100000;
const edges = [['TL','TR'],['TT','TB']];

export function sheet(part) {
  const starts = part.group===1 ? ['f','l','b'] : part.group===2 ? ['f','t','l'] : ['l','t','g'];
  return starts.map(start => {
    const axis = SIDE_AXIS[start], size = part.box.size(axis);
    const offset = s => part.ftex[s] + (part.data.prip?.[s] ?? 0);
    const reflect = n => start===AXIS_SIDES[axis][0] ? n : size-n;
    return {start,axis,size,length:size+offset(start)+offset(OPPOSITE[start]),
      toSheet: n => reflect(n)+offset(start), fromSheet: n => round(reflect(n-offset(start)))};
  });
}

export function nativeHoleRow(axes,h) {
  const [u,v] = faceAxes(h.face), local = {[u]:h.u,[v]:h.v};
  let tip = metres(h.diameter);
  const point = axes.map(({axis,start,length,toSheet},i) => {
    if (axis!==SIDE_AXIS[h.face]) return toSheet(local[axis]);
    if (i===2) return h.through ? 0 : start===h.face ? -h.depth : h.depth;
    const back = start!==h.face;
    tip = edges[i][Number(back)]+'_'+tip;
    return back ? length-h.depth : h.depth;
  });
  return [...point.map(metres),tip,5,0,0,0,0,0,end].join('\\');
}

export function nativeDrilling(part,holes) {
  const axes=sheet(part), figures=(part.data.jpyFigures??[]).map(s=>resolveCncRaw(s,axes[0].length,axes[1].length));
  const manual=(holes ?? []).filter(h=>h.manual && !h.reason).map(h=>nativeHoleRow(axes,h));
  // An unfinished path must remain last; never silently join another operation to it.
  const at=figures.length && !figures.at(-1).endsWith(end)?figures.length-1:figures.length;
  return [...figures.slice(0,at),...manual,...figures.slice(at)].join('\\');
}

function parseHole(axes, row, ordinary=true) {
  if (row.length!==10 || ordinary && row[4]!=='5' || !row.slice(0,3).every(s => s.trim() && Number.isFinite(mm(s))) ||
      ordinary && !row.slice(5).every(s => mm(s)===0)) return null;
  const match = /^(?:(TL|TR|TT|TB)_)?(\d+(?:[.,]\d+)?)$/.exec(row[3]);
  if (!match || !(mm(match[2])>0)) return null;
  const point = row.slice(0,3).map(mm);
  const i = match[1] ? edges.findIndex(pair => pair.includes(match[1])) : 2;
  const {start,size,length} = axes[i];
  const back = i===2 ? point[i]>0 : edges[i][1]===match[1];
  const face = back ? OPPOSITE[start] : start;
  const depth = round(i===2 ? Math.min(size,Math.abs(point[i]) || size) : back ? length-point[i] : point[i]);
  if (depth<=0) return null;
  if(i<2 && (point[2]<=0 || point[2]>=axes[2].length))point[2]=axes[2].length/2;
  const local = Object.fromEntries(axes.map(({axis,fromSheet},k) => [axis,fromSheet(point[k])]));
  const [u,v] = faceAxes(face);
  return {face,u:local[u],v:local[v],diameter:round(mm(match[2])),depth,through:Math.abs(depth-size)<EPS};
}

export function cncHoleRows(part) {
  const ops=[],raw=part.data.jpyFigures;
  if(!raw?.length)return ops;
  const axes=sheet(part);
  for(const [index,s] of raw.entries()){
    if(typeof s!=='string' || s.length>1024)continue;
    const f=decodeCncFigure(resolveCncRaw(s,axes[0].length,axes[1].length),index),p=f.points[0];
    if(!f.supported || f.points.length!==1 || !['edge','bore'].includes(p.type))continue;
    const h=parseHole(axes,p.row,false);
    if(h)ops.push({...h,id:'jpy:'+index,cnc:true,source:'ЧПУ',manual:false});
  }
  return ops;
}

export function asManualHole(part, raw){
  const axes=sheet(part),s=raw.split('\\');
  if(s.length!==20 || s.slice(10).join('\\')!==end)return null;
  const h=parseHole(axes,s.slice(0,10));
  return h && nativeHoleRow(axes,h)===raw?h:null;
}

export function readNativeDrilling(part, text, saved, savedManualCount) {
  const manual = [], figures = [], axes = sheet(part);
  const raw = text==='0' ? '' : text;
  const cells = raw ? raw.split('\\') : [], segments=[];
  let from = 0;
  for (let i=0; i+10<=cells.length; i+=10) {
    if (cells[i]!=='-9999' || cells.slice(i,i+10).join('\\')!==end) continue;
    segments.push(cells.slice(from,i+10));
    from=i+10;
  }
  if(from<cells.length)segments.push(cells.slice(from));
  const mixed=segments.length>1 && segments.some(s=>!asManualHole(part,s.join('\\')));
  const changed=saved!==undefined && saved!==raw, retained=saved===raw && part.data.drilling;
  let remaining=savedManualCount??Infinity;
  const known=new Map();
  if(retained)for(const h of retained.manual ?? []) {
    const key=nativeHoleRow(axes,h);
    known.set(key,(known.get(key)??0)+1);
  }
  // Manual holes follow closed CNC figures. Match from the end, preserving coincident originals.
  for(let i=segments.length-1;i>=0;i--) {
    const s=segments[i], full=s.join('\\');
    if(retained) {
      if(remaining>0 && known.get(full)>0){known.set(full,known.get(full)-1);remaining--;}
      else figures.push(full);
    } else {
      const h=!mixed && asManualHole(part,full);
      if(h)manual.push(h); else figures.push(full);
    }
  }
  figures.reverse(); manual.reverse();
  if(figures.length)part.data.jpyFigures=figures;
  else delete part.data.jpyFigures;
  if (changed || !part.data.drilling && manual.length) {
    const state = part.data.drilling ??= {edits:{}};
    state.manual = manual.map((h,i)=>({...h,id:'m:'+(i+1)}));
    state.next = manual.length+1;
  }
  return {changed,unsupported:figures.filter(raw=>!decodeCncFigure(raw).supported).length};
}
