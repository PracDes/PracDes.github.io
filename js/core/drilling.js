import { cncHoleRows } from './np-drilling.js';
import { AXIS_SIDES, SIDES, SIDE_AXIS, OPPOSITE, EPS, faceAxes } from './geom.js';
import { scheme, frame, groupInstances } from './drilling-scheme.js';
import { resolveMounts, pruneDetachedDrilling } from './drilling-mounts.js';
import { canMove, movePart } from './move.js';
import { KIND, isPanel, isHinge, removePart } from './model.js';
import { drillingSpec as spec } from './drilling-state.js';

const axes = ['x', 'y', 'z'];
export { faceAxes } from './geom.js';
const low = (axis) => AXIS_SIDES[axis][0];
const high = (axis) => AXIS_SIDES[axis][1];
const round = (n) => Math.round(n * 1000) / 1000;

export const canDrill = (part) => !!part && isPanel(part) && part.kod > 0 && !part.casper && !part.excluded;

export function faceSize(part, face) {
  const [u,v] = faceAxes(face);
  return { width: part.box.size(u), height: part.box.size(v) };
}

function component(r, parent, source, fr, center) {
  const root = r.root, mode = r.mode, result = {};
  for (let k=0;k<3;k++) {
    const axis=fr.axes[k], lo=low(axis), hi=high(axis), sign=fr.sign[k];
    const length=parent[hi]-parent[lo];
    let size=Math.max(0, r.size[k]*1000), [left,right]=r.offsets[k];
    left=left === -1 ? null : left*1000; right=right === -1 ? null : right*1000;
    if (root && k===2 && r.placement>-2) {
      const [s0,s1]=AXIS_SIDES[axis];
      if (source.box.size(fr.axes[0])<length && (source.krep[s0]>0 || source.krep[s1]>0)) {
        if (left!==null) left*=2;
        if (right!==null) right*=2;
      }
      if (left!==null && r.minStart!==-1 && length<Math.abs(2*left+32)) left=r.minStart*1000;
      if (right!==null && r.minEnd!==-1 && length<Math.abs(2*right+32)) right=r.minEnd*1000;
    }
    let pos=0;
    if (left!==null && right!==null && mode!==99999 && mode!==0) {
      size=Math.max(0,length-left-right); pos=left;
    } else if (mode===99999 && left!==null && left===right || left===null && right===null) {
      pos=(length-size)/2;
    } else pos=right!==null ? length-size-right : left;
    if (root && k===2) {
      if (center!==null) pos=center-size/2;
      if (r.minStart!==-1) pos=Math.max(r.minStart*1000,pos);
      if (r.minEnd!==-1) pos=Math.min(length-size-r.minEnd*1000,pos);
    }
    result[lo]=sign===1 ? parent[lo]+pos : parent[hi]-pos-size;
    result[hi]=result[lo]+size;
  }
  return result;
}

function recordHole(target, mount, r, volume, fr, key) {
  const {owner,side,support,row} = mount;
  const own=target===owner, bore=own?r.own:r.adjacent;
  if ((!own && r.operation===100) || bore.diameter===-1 || [23,24].includes(r.operation) || [99997,99998,99945].includes(r.mode)) return null;
  const dims=fr.axes.map(a=>round(volume[high(a)]-volume[low(a)]));
  if (dims.some(d=>d<=0)) return null;
  const radialAxes=[0,1,2].filter(i=>Math.abs(dims[(i+1)%3]-dims[(i+2)%3]) < EPS);
  if (!radialAxes.length) return null;
  const box=target.box;
  const intersectsLow = a => volume[low(a)] <= box[low(a)]+EPS && volume[high(a)] > box[low(a)]+EPS;
  const intersectsHigh = a => volume[high(a)] >= box[high(a)]-EPS && volume[low(a)] < box[high(a)]-EPS;
  let i=radialAxes.find(i => intersectsLow(fr.axes[i]) || intersectsHigh(fr.axes[i]));
  const internal = i===undefined;
  if (internal) {
    if (!(bore.diameter>0 && bore.diameter<1 && bore.depth>0 && bore.depth<2) || !own && target!==support ||
        !axes.every(a => volume[low(a)]>=box[low(a)]-EPS && volume[high(a)]<=box[high(a)]+EPS)) return null;
    i = fr.axes.indexOf(own ? owner.thickAxis : fr.axes[0]);
    if (!radialAxes.includes(i)) return null;
  }
  const axis=fr.axes[i], lo=low(axis), hi=high(axis), isLow=intersectsLow(axis), isHigh=intersectsHigh(axis);
  let face = isLow ? lo : hi;
  if (internal) face = own ? (fr.sign[i]>0 ? lo : hi) : OPPOSITE[side];
  else if (isLow && isHigh && axis===fr.axes[0]) face = own ? side : OPPOSITE[side];
  const [u,v]=faceAxes(face);
  const diameter=round(bore.diameter>0 && bore.diameter!==100000 ? bore.diameter*1000 : dims[(i+1)%3]);
  const center=a=>(volume[low(a)]+volume[high(a)])/2-box[low(a)];
  const coords={ [u]:center(u), [v]:center(v) };
  const datum=bore.datum;
  if (datum && datum!==100000 && target.thickAxis!==axis) coords[target.thickAxis]+=datum*1000;
  const span=box.size(axis);
  let depth=Math.min(box[hi],volume[hi])-Math.max(box[lo],volume[lo]);
  if (bore.depth>0 && bore.depth!==100000) depth=bore.depth>=1 && bore.depth<2 ? span/2+(bore.depth-1)*1000 : bore.depth*1000;
  else if ([1,8].includes(r.operation) && axis===target.thickAxis) depth=span;
  const article=r.article || row.art || '';
  const hole={id:key,face,u:round(coords[u]),v:round(coords[v]),diameter,depth:round(Math.min(span,depth)),through:depth>=span-EPS,
    source:row.name ?? String(row.kod),article,manual:false};
  // Unit35: the article is the grouping key even if its printed text is exceptional.
  if (article==='Отверстие') hole.articleLabel=owner.title || owner.name;
  if (article==='Выпил') {
    const h=Math.round(volume.t-volume.b), w=Math.round(SIDE_AXIS[side]==='z'?volume.r-volume.l:volume.f-volume.g);
    hole.articleLabel=h===50 && w===50?'Выпил h70 x 25':'Выпил h'+h+' x '+w;
  }
  if ([u,v].some(a => center(a)<-EPS || center(a)>box.size(a)+EPS)) return null;
  if (own && axis===target.thickAxis && bore.diameter>0 && bore.diameter<1 && (internal || dims[(i+1)%3]===diameter)) {
    const edgeDistance = Math.abs((volume[low(fr.axes[0])]+volume[high(fr.axes[0])])/2-box[side]);
    if (edgeDistance<diameter/2) hole.overhang = {[side]:diameter/2-edgeDistance};
  }
  return hole;
}

function addMounted(groups, db, targets, mount, suspended, original=false, layout=null) {
  const {owner, side, row, reverse} = mount, kod = row.kod, rows = scheme(db,kod);
  function appendHole(target,hole,parent) {
    const edit = !original && target.data.drilling?.edits?.[hole.id];
    if (edit===null) return;
    const [u,v] = faceAxes(hole.face);
    hole.u = round(hole.u + (parent.delta?.[u] ?? 0));
    hole.v = round(hole.v + (parent.delta?.[v] ?? 0));
    hole.ownerId = owner.id;
    hole.movementAxis = isHinge(owner) ? 'y' : parent.fr.axes[2];
    // Unit16.iprisImgMouseMove: an edge mount follows the edge; a face-mounted
    // group may move in both axes of its owner's plane. A hinge remains on its rail.
    hole.movementAxes = !isHinge(owner) && [0,1,2].includes(owner.group)
      ? axes.filter(a=>a!==SIDE_AXIS[side] && a!==owner.thickAxis) : [hole.movementAxis];
    hole.groupKey = parent.groupKey;
    if (edit) {
      parent.group.priority = 2;
      hole.base = spec(hole);
      Object.assign(hole, spec({...hole,...edit,u:round(hole.u+(edit.du||0)),v:round(hole.v+(edit.dv||0))}));
    }
    parent.group.holes.push({target,hole});
  }
  const components = new Map(), roots = rows.filter(r => r.root).length;
  const mirror = reverse && roots===1;
  const shared = mount.mate && roots>1;
  if (shared && reverse) { mount.total = roots; return; }
  if (shared) mount.paired = true;
  for (const r of rows) {
    const instances = [];
    if (r.root) {
      const fr = frame(owner,side,r,suspended);
      if (mirror) fr.sign[2] = -1;
      for (const {idx,center,groupKey} of groupInstances(r,owner,side,kod,fr)) {
        const delta = !original && owner.data.drilling?.groups?.[groupKey];
        const counted = r.placement > -3;
        if (counted) mount.total++;
        if (delta === null) continue;
        const box = component(r,owner.box,owner,fr,center);
        const run = fr.axes[2], shift = delta?.[run] ?? 0;
        const group = {mount, groupKey, counted, holes:[], priority:delta ? 1 : 0};
        if (layout && counted) {
          const half = (box[high(run)]-box[low(run)])/2;
          const clearance = Math.max(r.minStart,r.minEnd)>0 ? half+Math.max(r.minStart,r.minEnd)*1000 : 0;
          layout.push({owner,side,groupKey,run,center:box[low(run)]+half+shift-owner.box[low(run)],
            clearance, grid:r.placement > -2, group});
        }
        if (mount.mate && (Math.abs(owner.box.center(owner.thickAxis)-mount.mate.box.center(owner.thickAxis))>EPS ||
            box[low(run)]+shift < mount.mate.box[low(run)]-EPS || box[high(run)]+shift > mount.mate.box[high(run)]+EPS)) {
          group.reason = 'Не совпадает положение встречных деталей';
        }
        if (delta && (axes.some(a => a !== run && delta[a]) ||
          box[low(run)] + shift < owner.box[low(run)] + Math.max(0,(mirror ? r.minEnd : r.minStart)*1000) - EPS ||
          box[high(run)] + shift > owner.box[high(run)] - Math.max(0,(mirror ? r.minStart : r.minEnd)*1000) + EPS)) {
          group.reason = 'Сдвиг нарушает отступ крепления от края детали';
        }
        groups.push(group);
        instances.push({box,idx,fr,groupKey,group,delta});
      }
    } else for (const parent of components.get(r.parent) ?? []) {
      const volume = component(r,parent.box,owner,parent.fr,null);
      instances.push({...parent,box:volume});
      for (const target of targets) {
        if(target.box.l > volume.r + EPS) break;
        if(target.box.r < volume.l-EPS || target.box.t < volume.b-EPS || target.box.b > volume.t+EPS
          || target.box.f < volume.g-EPS || target.box.g > volume.f+EPS) continue;
        const id=['a',owner.id,side,kod,r.id,parent.idx].join(':');
        const hole = recordHole(target,mount,r,volume,parent.fr,id);
        if (!hole) continue;
        if (shared && target===mount.support && hole.depth*2>=target.thickness-EPS) {
          hole.depth=target.thickness;
          hole.through=true;
        }
        appendHole(target,hole,parent);
        if (shared && target===owner && targets.includes(mount.mate)) {
          const mate = mount.mate, opposite = OPPOSITE[side], normal = SIDE_AXIS[side];
          const reflected = {...volume};
          for (const end of AXIS_SIDES[normal]) reflected[end] = mate.box[opposite]+owner.box[side]-volume[OPPOSITE[end]];
          const other = recordHole(mate,{...mount,owner:mate,side:opposite},r,reflected,parent.fr,id);
          if (!other) { parent.group.reason = OUT_OF_FACE; continue; }
          appendHole(mate,other,parent);
        }
      }
    }
    components.set(r.id,instances);
  }
}

function valid(part,hole) {
  if (!canDrill(part) || !SIDES.includes(hole.face)) return false;
  const {u,v,diameter,depth}=hole, {width,height}=faceSize(part,hole.face);
  return [u,v,diameter,depth].every(Number.isFinite) && diameter>0 && depth>0
    && [u,v].every((coord,i) => {
      const axis=faceAxes(hole.face)[i], size=i ? height : width;
      return coord>=0 && coord<=size && coord+(hole.overhang?.[low(axis)] ?? 0)>=diameter/2-EPS
        && coord+diameter/2<=size+(hole.overhang?.[high(axis)] ?? 0)+EPS;
    })
    && depth<=part.box.size(SIDE_AXIS[hole.face])+EPS;
}

function normalize(part, h) {
  if (!SIDES.includes(h.face)) return null;
  const normalized=spec(h);
  const span = round(part.box.size(SIDE_AXIS[h.face]));
  if (!normalized.through && normalized.depth > span + EPS) return null;
  if (normalized.through || Math.abs(normalized.depth-span)<=EPS) {
    normalized.depth=span; normalized.through=true;
  }
  return valid(part,{...normalized,overhang:h.overhang}) ? normalized : null;
}

const OUT_OF_FACE='Отверстие не помещается на грани текущего размера';
const DUPLICATE='Отверстие совпадает с другой операцией на этой детали';
function sameBore(part,a,b) {
  return (a.face===b.face || OPPOSITE[a.face]===b.face && a.depth+b.depth>=part.box.size(SIDE_AXIS[a.face])-EPS)
    && Math.abs(a.u-b.u)<EPS && Math.abs(a.v-b.v)<EPS && Math.abs(a.diameter-b.diameter)<EPS;
}

export function drillingPlan(db, product, {includeConflicts=false, layout=null}={}) {
  const holes = new Map(), groups = [], mounts = resolveMounts(db, product);
  const targets = [...product.realParts()].filter(canDrill).sort((a,b)=>a.box.l-b.box.l);
  for (const target of targets) {
    holes.set(target.id,[]);
    for(const hole of cncHoleRows(target))groups.push({priority:3,holes:[{target,hole}]});
    for (const h of target.data.drilling?.manual ?? []) {
      groups.push({priority:3,holes:[{target,hole:{...h,manual:true,source:'Вручную'}}]});
    }
  }
  for (const mount of mounts) {
    const {owner} = mount;
    if (owner.excluded && !owner.data.fitting && owner.kind!==KIND.GUIDE || owner.casper && !owner.parent) continue;
    addMounted(groups, db, targets, mount, product.podvesnoi, false, layout);
  }
  for (const group of groups.sort((a,b) => a.priority-b.priority)) {
    const accepted = [];
    for (const {target,hole} of group.holes) {
      const value = normalize(target,hole);
      if (!value) group.reason ??= OUT_OF_FACE;
      else Object.assign(hole,value);
      const prior = holes.get(target.id).find(h => !h.reason && sameBore(target,h,hole));
      if (prior || accepted.some(op => op.target===target && sameBore(target,op.hole,hole))) group.reason ??= DUPLICATE;
      accepted.push({target,hole});
    }
    if (!group.reason && group.counted) group.mount.active++;
    if (group.reason && !includeConflicts) continue;
    for (const {target,hole} of accepted) {
      if (group.reason) hole.reason = group.reason;
      holes.get(target.id).push(hole);
    }
  }
  return {holes,mounts};
}

export function drillingForProduct(db,product,options) {
  return drillingPlan(db,product,options).holes;
}

export function drillingForPart(db,product,part,options) {
  return canDrill(part) ? drillingForProduct(db,product,options).get(part.id) ?? [] : [];
}

function state(part) {
  return part.data.drilling ??= { next:1,manual:[],edits:{} };
}

export function canChangeMount(owner) {
  return !!owner && (isHinge(owner) || isPanel(owner));
}

// A move is transactional across all panels, including the mating side.
function keepsDrillingPlan(before,after,moved) {
  for(const [id,ops] of before){
    const valid=new Set((after.get(id) ?? []).filter(h=>!h.reason).map(h=>h.id));
    if(ops.some(h=>(!h.reason || moved(h)) && !valid.has(h.id)))return false;
  }
  return true;
}

export function setDrillingGroup(product, part, hole, point, db) {
  if (!db || !canDrill(part) || !hole?.groupKey || hole.manual || !SIDES.includes(hole.face)) return false;
  const owner = product.get(hole.ownerId);
  if (!canChangeMount(owner)) return false;
  const before = drillingForProduct(db,product,{includeConflicts:true});
  const current = before.get(part.id)?.find(h => h.id===hole.id && h.groupKey===hole.groupKey && h.ownerId===owner.id);
  if (!current) return false;
  if (point === null) {
    if (isHinge(owner)) {
      removePart(product,owner);
      pruneDetachedDrilling(db,product);
    } else (state(owner).groups ??= {})[hole.groupKey] = null;
    return true;
  }
  if (![point?.u,point?.v].every(Number.isFinite)) return false;
  const [u,v] = faceAxes(current.face);
  const movement = { x:0,y:0,z:0,[u]:round(point.u-current.u),[v]:round(point.v-current.v) };
  if (axes.every(a=>!movement[a])) return false;
  const previous = owner.data.drilling, groups = previous?.groups ?? {}, old = groups[hole.groupKey];
  const hinge = isHinge(owner), bottom = owner.box.b;
  let accepted = false;
  try {
    if (hinge) {
      if (movement.x || movement.z || !canMove(product,owner,'y') ||
          !movePart(db,product,owner,'y',bottom+movement.y) || Math.abs(owner.box.b-bottom-movement.y)>EPS) return false;
    } else {
      const offset = Object.fromEntries(axes.map(a=>[a,round((old?.[a] || 0)+movement[a])]));
      owner.data.drilling = { ...(previous ?? { next:1,manual:[],edits:{} }), groups:{...groups,[hole.groupKey]:offset} };
    }
    const after = drillingForProduct(db,product,{includeConflicts:true});
    accepted=keepsDrillingPlan(before,after,h=>h.ownerId===owner.id && h.groupKey===hole.groupKey);
    return accepted;
  } finally {
    if (!accepted) {
      if (hinge) owner.box.moveSide('b',bottom);
      else if (previous === undefined) delete owner.data.drilling;
      else owner.data.drilling = previous;
    }
  }
}

// Form16: расстановка корней крепежа на стороне; дочерние и ответные отверстия
// остаются под управлением обычного расчёта. Команда всегда применяется целиком.
export function arrangeDrilling(db,product,part,selected,mode='grid') {
  if (!canDrill(part) || !['grid','mirror','mirror-selected'].includes(mode)) return 0;
  if (!canChangeMount(part) || (mode==='grid' && part.data.noKrat)) return 0;
  if (mode!=='grid' && (!selected?.groupKey || selected.ownerId!==part.id)) return 0;
  const layout=[], before=drillingPlan(db,product,{includeConflicts:true,layout}).holes;
  const chosen=layout.find(g=>g.owner===part && g.groupKey===selected?.groupKey);
  const old=part.data.drilling, groups={...old?.groups}, changed=new Set();
  const buckets=new Map();
  for (const g of layout) {
    if (g.owner!==part || g.group.reason || !g.group.holes.length ||
        (mode==='grid' ? !g.grid : !chosen || chosen.side!==g.side || chosen.run!==g.run)) continue;
    const k=g.side+':'+g.run;
    if (!buckets.has(k)) buckets.set(k,[]);
    buckets.get(k).push(g);
  }
  for(const rows of buckets.values()) {
    if(rows.length<2) continue;
    rows.sort((a,b)=>a.center-b.center);
    const {side,run}=rows[0], L=part.box.size(run), first=rows[0].center;
    let margin=0, step=0;
    if(mode!=='grid'){
      const at=chosen.center, offset=mode==='mirror-selected' ? Math.min(at,L-at) :
        Math.max(...rows.map(g=>g.clearance))*
          (part.box.size(run)>part.box.size(SIDE_AXIS[side]) && AXIS_SIDES[run].some(s=>part.mount[s]) ? 2 : 1);
      // Form16.Zerkal uses Delphi Round twice, then integer division for the end margins.
      const even=x=>{const n=Math.floor(x);return Math.abs(x-n-.5)<1e-8 ? n+n%2 : Math.round(x);};
      const mm=x=>even(even(x*10)/10);
      const span=Math.trunc(mm(L-2*offset)/32)*32;
      step=Math.floor((span/(rows.length-1)+EPS)/32)*32;
      if(step<=0) return 0;
      margin=Math.trunc((mm(L)-span)/2);
    }
    const last=rows.length-1;
    let prev=-Infinity;
    for(const [i,g] of rows.entries()){
      const dest=mode==='grid' ? first+32*Math.floor((g.center-first+EPS)/32) :
        (i<last/2 ? margin+i*step : L-margin-(last-i)*step);
      if(dest<=prev+EPS) return 0;
      prev=dest;
      const delta=round(dest-g.center);
      if(Math.abs(delta)<EPS) continue;
      const v={x:0,y:0,z:0,...groups[g.groupKey]};
      v[run]=round(v[run]+delta); groups[g.groupKey]=v; changed.add(g.groupKey);
    }
  }
  if(!changed.size) return 0;
  let accepted=false;
  try {
    part.data.drilling={...(old ?? {next:1,manual:[],edits:{}}),groups};
    const after=drillingForProduct(db,product,{includeConflicts:true});
    accepted=keepsDrillingPlan(before,after,h=>h.ownerId===part.id && changed.has(h.groupKey));
    return accepted ? changed.size : 0;
  } finally { if(!accepted) { if(old===undefined) delete part.data.drilling; else part.data.drilling=old; } }
}

export function addDrilling(part,hole,existing=part.data.drilling?.manual ?? []) {
  const normalized=normalize(part,spec(hole));
  if(!normalized || existing.some(h=>sameBore(part,h,normalized))) return false;
  const data=state(part);
  data.manual.push({...normalized,id:`m:${data.next++}`});
  return true;
}

export function setDrilling(part,holeOrId,changes,existing=part.data.drilling?.manual ?? []) {
  if(!canDrill(part)) return false;
  const id=typeof holeOrId==='string' ? holeOrId : holeOrId?.id;
  if(!id) return false;
  const data=part.data.drilling;
  const index=data?.manual?.findIndex(h=>h.id===id) ?? -1;
  const collides = result => existing.some(h=>h.id!==id && sameBore(part,h,result));
  if(index>=0) {
    if(changes===null) { data.manual.splice(index,1); return true; }
    const normalized=normalize(part,{...data.manual[index],...changes});
    if(!normalized || collides(normalized)) return false;
    data.manual[index]={...normalized,id};
    return true;
  }
  if(!/^a:\d+:[lrbtgf]:\d+:\d+:\d+$/.test(id)) return false;
  if(changes===null) {state(part).edits[id]=null;return true;}
  if(typeof holeOrId!=='object') return false;
  const current=normalize(part,{...holeOrId,...changes,overhang:holeOrId.overhang});
  if(!current || collides(current)) return false;
  const base=holeOrId.base ?? holeOrId, delta={};
  if(current.u!==base.u) delta.du=round(current.u-base.u);
  if(current.v!==base.v) delta.dv=round(current.v-base.v);
  for(const k of ['face','diameter','depth','through']) if(current[k]!==base[k]) delta[k]=current[k];
  if(Object.keys(delta).length) state(part).edits[id]=delta;
  else if(data) delete data.edits[id];
  return true;
}

export function drillingOverrides(db,product,part) {
  const keys = [];
  const data = part.data.drilling;
  for (const key of Object.keys(data?.edits ?? {})) keys.push([data.edits,key]);
  for (const key of Object.keys(data?.groups ?? {})) keys.push([data.groups,key]);
  for (const mount of resolveMounts(db,product)) {
    const groups = mount.owner.data.drilling?.groups;
    if (mount.owner===part || !groups || !Object.keys(groups).length) continue;
    const nominal = [];
    addMounted(nominal,db,mount.mate===part ? [mount.owner,part].sort((a,b)=>a.box.l-b.box.l) : [part],mount,product.podvesnoi,true);
    for (const {groupKey,holes} of nominal) {
      if (holes.some(op=>op.target===part) && Object.hasOwn(groups,groupKey)) keys.push([groups,groupKey]);
    }
  }
  return keys;
}

export function resetDrilling(db,product,part) {
  const keys = drillingOverrides(db,product,part);
  for (const [object,key] of keys) delete object[key];
  return keys.length>0;
}

