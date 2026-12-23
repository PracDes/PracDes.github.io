import { sheet, nativeHoleRow, asManualHole } from './np-drilling.js';
import { JPY_END, metres, decodeCncFigure, resolveCncRaw, setCncAnchor } from './cnc-record.js';

const joinRows=(rows,closed)=>[...rows.map(r=>r.join('\\')),...(closed?[JPY_END]:[])].join('\\');
const val=(v,def=0)=>v===undefined || v===null || v==='' ? def : Number(String(v).replace(',','.'));
const count=v=>Number.isSafeInteger(v) && v>=0 ? Math.max(v,1) : NaN;
const cutter=s=>/^\d+(?:[.,]\d+)?$/.test(String(s)) && val(s)>0;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
export function cncFigures(part) {
  const axes=sheet(part);
  const figs=(part.data.jpyFigures ?? []).map((s,i)=>decodeCncFigure(resolveCncRaw(s,axes[0].length,axes[1].length),i));
  for(const h of part.data.drilling?.manual ?? [])figs.push(decodeCncFigure(nativeHoleRow(axes,h),h.id));
  return figs;
}
export function cncAdd(part,args={}) {
  const [a,b]=sheet(part), w=a.length,h=b.length,type=val(args.type,NaN);
  const x=val(args.x,type===0?a.size/2:0),y=val(args.y,type===0?b.size/2:0),z=val(args.depth);
  const tool=String(args.tool ?? 5).replace('.',',');
  const [d1,d2,d3,d4,d5]=[val(args.d1,type===0?100:type<6?4:0),val(args.d2),val(args.d3,type===6?4:0),val(args.d4),val(args.d5)];
  if(!Number.isInteger(type)||type<0||type>9||![x,y,z,d1,d2,d3,d4,d5].every(Number.isFinite)||!cutter(tool))return null;
  const raw=part.data.jpyFigures??[], last=raw.length?decodeCncFigure(raw.at(-1),raw.length-1):null;
  if(last && !last.closed && !last.supported)return null;
  const out=[...raw], row=(x,y,kind)=>[metres(x),metres(y),metres(z),kind,tool,'0','0','0',args.pocket && ['-','O'].includes(kind)?'1':'0','0'];
  const push=(list,closed=true)=>out.push(joinRows(list,closed));
  // Complete a preceding freehand path before adding a separate closed figure.
  if(type!==9 && last && !last.closed)out[out.length-1]+='\\'+JPY_END;
  if(type===0) {
    if(d1<=0)return null;
    const steps=400, rows=[];
    for(let i=0;i<steps;i++){
      const n=d2*Math.PI/180+i*2*Math.PI/steps;
      rows.push(row(clamp(x+d1/2*Math.cos(n),0,w),clamp(y+d1/2*Math.sin(n),0,h),'O'));
    }
    push([...rows,rows[0]]);
  } else if(type<=5) {
    if(d1<=0)return null;
    const side=['','','TL','TR','TB','TT'][type], kind=(side?side+'_':'')+metres(d1);
    const step=type===1?d4:d3, repeat=step>1;
    const nx=repeat?count(type===1||type>=4?d2:1):1, ny=repeat?count(type===1?d3:type<=3?d2:1):1;
    if(!Number.isFinite(nx*ny)||nx*ny>10000)return null;
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++)push([row((side==='TR'?w-x:x)+i*step,(side==='TB'?h-y:y)+j*step,kind)]);
  } else if(type===6) {
    const n=d5>1?count(d4):1, code=Math.round(d3*10);
    if(!Number.isFinite(n)||n>10000||code<=0||code>999||(!x&&!y&&!d1&&!d2))return null;
    const kind='PZ'+String(code).padStart(3,'0'), horizontal=Math.abs(d1-x)>=Math.abs(d2-y);
    for(let i=0;i<n;i++) {
      const dx=horizontal?0:i*d5,dy=horizontal?i*d5:0;
      push([row(x+dx,y+dy,kind),row(d1+dx,d2+dy,kind)]);
    }
  } else if(type===7 || type===8) {
    const pts=[[x,x],[x,h-x],[w-x,h-x],[w-x,x],[x,x]].map(([u,v])=>row(u,v,'U'));
    if(type===7)push(pts); else for(let i=0;i<4;i++)push(pts.slice(i,i+2));
  } else {
    const margin=z>0?0.1:0, pt=row(clamp(x,margin,w-margin),clamp(y,margin,h-margin),'-');
    if(last && !last.closed) {
      if(last.points.some(p=>p.kind!=='-'))return null;
      out[out.length-1]+='\\'+pt.join('\\');
    } else push([pt],false);
  }
  part.data.jpyFigures=out;
  const index=out.length-1, point=decodeCncFigure(out[index],index).points.length-1;
  return {index,point};
}

export function cncChange(part,sel,action,args={}) {
  const figs=part.data.jpyFigures??[];
  if(action==='end') {
    if(!figs.length)return false;
    const last=decodeCncFigure(figs.at(-1),figs.length-1);
    if(!last.supported || last.closed)return false;
    figs[figs.length-1]+='\\'+JPY_END;return true;
  }
  if(!sel)return false;
  const f=cncFigures(part).find(f=>f.index===sel.index);
  if(!f?.supported || !Number.isInteger(sel.point) || !f.points[sel.point])return false;
  const [a,b]=sheet(part), rows=f.points.map(p=>[...p.row]);
  if(action==='anchor'){
    if(!['TL','TR','BL','BR'].includes(args.anchor))return false;
    setCncAnchor(rows[sel.point],args.anchor,a.length,b.length);
  } else if(action==='deleteFigure')rows.length=0;
  else if(action==='deletePoint')rows.splice(sel.point,1);
  else if(['movePoint','moveFigure','moveTail','changePoint','changeFigure'].includes(action)) {
    const move=action.startsWith('move'),all=action.endsWith('Figure'),dx=val(args.dx),dy=val(args.dy);
    // Unit16.Dvig_JPY_Kriv(True) starts at the selected coordinate, then runs to the separator.
    // Scope the search to this figure; a coincident point on another operation is not its owner.
    const ref=f.points[sel.point],tail=action==='moveTail'?f.points.findIndex(p=>p.x===ref.x && p.y===ref.y):-1;
    if(move && ![dx,dy].every(Number.isFinite))return false;
    if(!move && (['x','y','depth'].some(k=>args[k]!==undefined && !Number.isFinite(val(args[k]))) || (args.tool!==undefined && !cutter(args.tool))))return false;
    rows.forEach((r,i)=>{
      if(!all && (tail>=0?i<tail:i!==sel.point))return;
      const p=f.points[i];
      if(move||args.x!==undefined)r[0]=metres(move?p.x+dx:val(args.x));
      if(move||args.y!==undefined)r[1]=metres(move?p.y+dy:val(args.y));
      if((move||args.x!==undefined||args.y!==undefined) && r[5]!=='0')setCncAnchor(r,r[5],a.length,b.length);
      if(!move && args.depth!==undefined)r[2]=metres(val(args.depth));
      if(!move && args.tool!==undefined)r[4]=String(args.tool).replace('.',',');
      if(!move && args.pocket!==undefined && ['-','O'].includes(p.kind))r[8]=args.pocket?'1':'0';
    });
  } else return false;
  return writeCncFigure(part,f,rows,sel);
}

function writeCncFigure(part,f,rows,sel) {
  const figs=part.data.jpyFigures??[],virtual=typeof f.index==='string';
  const fresh=rows.length?joinRows(rows,f.closed):null;
  if(fresh===f.raw)return false;
  if(virtual) {
    const converted=fresh && asManualHole(part,fresh);
    if(converted) {
      const current=part.data.drilling.manual.findIndex(h=>h.id===f.index);
      part.data.drilling.manual[current]={...part.data.drilling.manual[current],...converted,id:f.index};
      return true;
    }
    part.data.drilling.manual=part.data.drilling.manual.filter(h=>h.id!==f.index);
    if(fresh) {
      const at=figs.length && !decodeCncFigure(figs.at(-1)).closed?figs.length-1:figs.length;
      (part.data.jpyFigures??=[]).splice(at,0,fresh);
      sel.index=at;
    }
  } else if(fresh)figs[f.index]=fresh; else figs.splice(f.index,1);
  return true;
}

// Unit16's Ctrl set edits depth across the selected contours, or the diameter
// of the selected drill points. It does NOT apply X/Y or cutter edits as a group.
// Plan every change against stable ids before a manual-hole promotion can move
// the last unfinished contour. Return its new index and all promoted hole ids.
export function cncChangePoints(part,selections,action,args={}) {
  if(!['depth','diameter'].includes(action) || !Array.isArray(selections) || !selections.length)return false;
  const v=val(args[action],NaN),formatted=metres(v);
  if(!Number.isFinite(v) || !/^-?\d+,\d{8}$/.test(formatted) || (action==='diameter' && !cutter(formatted)))return false;
  const byIndex=new Map(cncFigures(part).map(f=>[f.index,f])), groups=new Map();
  for(const s of selections){
    const f=byIndex.get(s?.index);
    if(!f?.supported || !Number.isInteger(s.point) || !f.points[s.point])return false;
    if(!groups.has(f))groups.set(f,new Set());
    groups.get(f).add(s.point);
  }
  const changes=[];
  for(const [f,chosen] of groups){
    let changed=false;
    const rows=f.points.map((p,i)=>{
      const r=[...p.row];
      if(action==='depth' && val(r[2])!==val(formatted)){r[2]=formatted;changed=true;}
      if(action==='diameter' && chosen.has(i) && (p.type==='bore'||p.type==='edge')){
        const prefix=p.type==='edge'?p.kind.slice(0,3):'';
        if(val(p.kind.slice(prefix.length))!==val(formatted)){r[3]=prefix+formatted;changed=true;}
      }
      return r;
    });
    if(changed)changes.push({f,rows});
  }
  if(!changes.length)return false;
  const raw=part.data.jpyFigures??[], last=raw.length-1,open=last>=0&&!decodeCncFigure(raw[last]).closed;
  const remap=new Map();
  // Native indexes are still stable until the first manual promotion.
  for(const {f,rows} of changes.filter(({f})=>typeof f.index==='number'))writeCncFigure(part,f,rows,{index:f.index});
  for(const {f,rows} of changes.filter(({f})=>typeof f.index==='string')){
    const ref={index:f.index};writeCncFigure(part,f,rows,ref);
    if(ref.index!==f.index)remap.set(f.index,ref.index);
  }
  if(open && remap.size)remap.set(last,last+remap.size);
  return remap;
}
