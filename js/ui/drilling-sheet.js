import { cncFigures } from '../core/cnc-figures.js';
import { sheet } from '../core/np-drilling.js';
import { faceAxes } from '../core/drilling.js';
import { KIND } from '../core/model.js';
import { SIDE_AXIS, SIDE_LABEL, AXIS_SIDES } from '../core/geom.js';

const round = value => Math.round(value * 1000) / 1000;
const hi = side => AXIS_SIDES[SIDE_AXIS[side]][1] === side;

// FStartRis / RisovkaNew: в окне X идёт вправо, Y вниз.
export function sheetProjection(part) {
  const [a,b,n] = sheet(part);
  const opposite = s => AXIS_SIDES[SIDE_AXIS[s]].find(other=>other!==s);
  const sides=[a.start,opposite(a.start),b.start,opposite(b.start)];
  function project(hole) {
    const [u,v] = faceAxes(hole.face);
    const c = { [u]:hole.u, [v]:hole.v };
    const screen = d => d.axis===SIDE_AXIS[hole.face] ? (d.start===hole.face?0:d.length) : d.toSheet(c[d.axis]);
    return {x:round(screen(a)),y:round(screen(b))};
  }
  function unproject(face, p, base = {}) {
    const [u,v] = faceAxes(face), c = { [u]:base.u ?? part.box.size(u)/2, [v]:base.v ?? part.box.size(v)/2 };
    c[a.axis] = a.fromSheet(p.x); c[b.axis] = b.fromSheet(p.y);
    return {u:round(c[u]),v:round(c[v])};
  }
  return { width:a.length,height:b.length,axes:[a.axis,b.axis],sides,normal:n.axis,project,unproject };
}

const NS = 'http://www.w3.org/2000/svg';
function node(tag, attrs, content) {
  const e = document.createElementNS(NS,tag);
  for (const [k,v] of Object.entries(attrs)) e.setAttribute(k,String(v));
  if (content !== undefined) e.textContent = String(content);
  return e;
}
const point = (p,x,y) => ({x:p.x+x,y:p.y+y});
const dimColor = '#666666', ink = '#000000';
function stroke(x1,y1,x2,y2,attrs = {}) {
  return node('line',{x1,y1,x2,y2,stroke:dimColor,'stroke-width':1,...attrs});
}
function label(x,y,t,attrs={}) {
  return node('text',{x,y,fill:ink,'text-anchor':'middle','font-size':13.33,
    'font-family':'Arial, sans-serif',...attrs},t);
}

const cncCoord=(v,max)=>Math.max(-20,Math.min(v,max+20));
// Form35 draws the first point as a square and all following points as circles.
function drawCnc(layer,figures,state,k,width,height,thickness,sourceRadius,reverse,manualIds) {
  const targets=[], px=(v,max)=>Math.round(cncCoord(v,max)*k);
  // Native JPY stores any unfinished path after standalone manual holes.
  const tail=figures.findLast(f=>typeof f.index==='number');
  const ordered=tail && !tail.closed && figures.at(-1)!==tail?[...figures.filter(f=>f!==tail),tail]:figures;
  const active=figures.find(f=>f.index===state.cncSelected?.index)?.points[state.cncSelected?.point];
  for(const f of ordered) {
    if(!f.supported)continue;
    const manual=typeof f.index==='string';
    if(manual && !manualIds.has(f.index))continue;
    const show=!manual || state.cncOpen || state.cncSelected?.index===f.index || state.cncGroup?.some(q=>q.index===f.index);
    const group=node('g',{'data-cnc-figure':f.index,'stroke-width':2,fill:'white'});
    const pos=f.points.map(p=>({x:px(p.x,width),y:px(p.y,height)}));
    const first=f.points[0];
    const depthColor=(z,high)=>z===0?ink:(high!==Boolean(reverse)?'#ff00ff':'#0078d7');
    if(pos.length>1) {
      group.append(node('polyline',{points:pos.map(p=>(p.x-1)+','+(p.y-1)).join(' '),
        stroke:depthColor(first.z,first.z>0),fill:'none','pointer-events':'none'}));
      if(first.pocket && first.z!==0)group.append(stroke(pos.at(-1).x-1,pos.at(-1).y-1,pos[0].x-1,pos[0].y-1,{stroke:ink}));
    }
    f.points.forEach((p,i)=>{
      const {x,y}=pos[i],selected=p.x===active?.x && p.y===active?.y;
      const grouped=state.cncGroup?.some(q=>q.index===f.index && q.point===i);
      const highlight=(selected||grouped)?'#ff0000':null;
      targets.push({x,y,origin:{x:p.x,y:p.y},index:f.index,point:i,anchor:p.row[5]==='0'?'TL':p.row[5],ctrl:p.kind==='O' && i!==0 && i!==pos.length-1});
      if(!show || (p.kind==='O' && i>0 && !highlight))return;
      const attrs={'data-cnc-point':i,'data-cnc-figure':f.index,stroke:highlight??ink};
      Object.assign(attrs,{tabindex:0,role:'button','aria-label':'Точка ЧПУ '+(i+1)+', X '+p.x+' Y '+p.y});
      if(!i && p.type==='edge') {
        const side=p.kind.slice(0,2),hor=side==='TR'||side==='TL';
        const dia=Number(p.kind.slice(3).replace(',','.'))*1000;
        const r=Math.max(Math.round(sourceRadius/130),dia*k/2),bx=side==='TR'?Math.round(width*k):0,by=side==='TB'?Math.round(height*k):0;
        group.append(node('rect',{...attrs,x:hor?Math.min(x,bx):x-r,y:hor?y-r:Math.min(y,by),width:hor?Math.abs(bx-x):2*r,height:hor?2*r:Math.abs(by-y),stroke:highlight??depthColor(p.z,Math.abs(p.z)>=thickness/2)}));
      } else {
        const symbol=!i?node('rect',{x:x-3,y:y-3,width:6,height:6,...attrs}):node('circle',{cx:x,cy:y,r:3,...attrs});
        group.append(symbol);
        if(!i && p.type==='bore') {
          const dia=Number(p.kind.replace(',','.'))*1000;
          group.append(node('circle',{cx:x,cy:y,r:Math.max(Math.round(sourceRadius/80),dia*k/2),stroke:highlight??depthColor(p.z,p.z>0),
            fill:p.z===0 || Math.abs(p.z)>=thickness?'black':'white','pointer-events':'none'}));
        }
      }
    });
    if(show)layer.append(group);
  }
  return targets;
}

// Единый лист: торцевое отверстие видно в глубину, а не как окружность на очередной грани.
export function createDrillingSheet(part, {onPick,onPoint,onMove,onContext,onPreview,onCancel,onCncPick,onCncPoint,onCncAnchor,onCncPreview,onCncMove,orderLabel='',parentKind} = {}) {
  const map = sheetProjection(part), {width,height} = map;
  const element = document.createElement('div'); element.className = 'drilling-sheet'; element.tabIndex=0;
  const svg = node('svg',{class:'drilling-sheet-svg',role:'group','aria-label':'Чертёж присадки детали, все шесть граней'});
  svg.setAttribute('style','display:block;max-width:none;min-width:0;background:#fff;touch-action:pan-x pan-y;');
  element.append(svg);
  let k=0.35, bw=Math.round(width*k), bh=Math.round(height*k);
  let records = [], state = {}, frames = [], motion = null, suppressClick = false;
  function local(e) {
    const matrix = svg.getScreenCTM?.();
    if (!matrix) return null;
    const p = svg.createSVGPoint(); p.x=e.clientX; p.y=e.clientY;
    const q = p.matrixTransform(matrix.inverse());
    return Number.isFinite(q.x) && Number.isFinite(q.y) ? q : null;
  }
  const inSheet = p => p && p.x>=0 && p.y>=0 && p.x<=bw && p.y<=bh;
  function cornerAt(e){
    if(!anchorsVisible || !state.cncSelected)return null;
    const p=local(e);if(!p)return null;
    const side=p.x>-28 && p.x<-4?'L':p.x>bw+4 && p.x<bw+28?'R':'';
    const tier=p.y>-28 && p.y<-4?'T':p.y>bh+4 && p.y<bh+28?'B':'';
    return side && tier?tier+side:null;
  }
  function candidates(e,p) {
    let ids = p ? frames.filter(f=>p.x>f.x && p.y>f.y && p.x<f.x+f.w && p.y<f.y+f.h).map(f=>f.id) : [];
    const key=e.target?.closest?.('[data-hole]')?.getAttribute('data-hole') ?? e.target?.getAttribute?.('data-hole');
    if (!p && key) ids=[key];
    return ids;
  }
  // VCL receives WM_LBUTTONDBLCLK on the second DOWN. DOM dblclick is too late
  // to start a drag with that same press. Use the OS click count on mousedown;
  // pointerdown often has detail=0, but supplies the pointerId needed for capture.
  let cncTargets=[],anchorLayer=null,anchorsVisible=false;
  const controls=new Set();
  function trackControl(e){
    if(e.code==='ControlLeft'||e.code==='ControlRight'){
      if(e.type==='keydown')controls.add(e.code);else controls.delete(e.code);
    }else if(!e.ctrlKey)controls.clear();
  }
  function showAnchors(show){
    anchorsVisible=!!show;
    const value=anchorsVisible?'visible':'hidden';
    if(anchorLayer && anchorLayer.getAttribute('visibility')!==value)anchorLayer.setAttribute('visibility',value);
  }
  let previousPick = null, pendingMouseDown = null, pickedOnDown = false;
  function clearAt(e) {
    const p=local(e), face=state.face ?? AXIS_SIDES[map.normal][1];
    if (inSheet(p) && k>0) onPoint?.({face,...map.unproject(face,{x:p.x/k,y:p.y/k})});
    else onPoint?.(null);
  }
  svg.addEventListener('click',e=>{
    if(suppressClick){suppressClick=false;return;}
    const corner=cornerAt(e);if(corner){onCncAnchor?.(corner);return;}
    if((e.detail||1)===1 && !e.ctrlKey) {
      if(state.cncOpen || state.cncSelected)onCncPick?.(null);
      if(!state.cncOpen)clearAt(e);
    }
  });
  function pickHit(ids) {
    const id=ids.filter(id=>id!==previousPick).at(-1) ?? ids.at(-1);
    previousPick=id??null;
    if(id)onPick?.(id);
    return id;
  }
  svg.addEventListener('dblclick',e=>{
    if(pickedOnDown){pickedOnDown=false;return;}
    if(cornerAt(e))return;
    const p=local(e);
    if(!state.cncMouseMode && pickHit(candidates(e,p)))return;
    if(!pickCnc(p,e.ctrlKey) && !state.cncOpen)clearAt(e);
  });
  svg.addEventListener('contextmenu',e=>{
    if(!onContext) return;
    e.preventDefault();
    const ids=candidates(e,local(e));
    onContext(ids.includes(state.selectedId)?state.selectedId:null,e);
  });
  function cncHit(p,ctrl,selectedOnly=false){
    if(!p || !k)return null;
    const circleCtrl=ctrl && (!controls.size || controls.has('ControlLeft'));
    return cncTargets.findLast(t=>Math.abs(p.x-t.x)<5 && Math.abs(p.y-t.y)<5 &&
      (!selectedOnly || (t.index===state.cncSelected?.index && t.point===state.cncSelected?.point)) &&
      (!t.ctrl || circleCtrl || selectedOnly));
  }
  function pickCnc(p,ctrl,q=cncHit(p,ctrl)){
    if(!p || !k)return false;
    if(q){previousPick=null;onCncPick?.({index:q.index,point:q.point},ctrl?'add':'replace');showAnchors(true);return true;}
    if(state.cncMouseMode){onCncPoint?.({x:Math.round(p.x/k),y:Math.round(p.y/k)});return true;}
    if(state.cncSelected)onCncPick?.(null);
    return false;
  }
  function stopMotion(cancelled){
    const m=motion;if(!m)return false;
    motion=null;
    if(svg.hasPointerCapture?.(m.eid))svg.releasePointerCapture(m.eid);
    if(cancelled || !m.last){onCancel?.();}
    else m.commit(m.id,m.last);
    suppressClick=m.moved||cancelled||pickedOnDown;
    return true;
  }
  function capture(press,drag){
    motion={...drag,eid:press.eid,grab:press.p,moved:false,last:null};
    svg.setPointerCapture?.(press.eid);
  }
  function armCncDrag(press,t){
    if(!t || press.corner || press.ctrl || press.shift || state.cncGroup?.length || !onCncPreview || !onCncMove)return;
    capture(press,{id:{index:t.index,point:t.point},origin:t.origin,preview:onCncPreview,commit:onCncMove});
  }
  function armDrag(press,id){
    if(!k || !press.p || !press.ids.includes(id))return;
    const row=records.find(r=>r.id===id);
    if(!row || !onPreview || !onMove)return;
    capture(press,{id,origin:map.project(row),row,preview:onPreview,commit:onMove});
  }
  const doubleDown=count=>count>0 && count%2===0;
  function pickAndArm(press){
    if(pickedOnDown || press.corner)return;
    if(!state.cncMouseMode && press.ids.length){
      pickedOnDown=true;armDrag(press,pickHit(press.ids));
    }else{
      const t=cncHit(press.p,press.ctrl);
      if(pickCnc(press.p,press.ctrl,t)){pickedOnDown=true;if(t)armCncDrag(press,t);}
    }
  }
  svg.addEventListener('pointerdown',e=>{
    if(e.button!==0 || e.isPrimary===false || motion)return;
    element.focus?.({preventScroll:true});
    suppressClick=false;pickedOnDown=false;
    const p=local(e),press={eid:e.pointerId,p,ctrl:e.ctrlKey,shift:e.shiftKey,corner:cornerAt(e),ids:candidates(e,p)};
    pendingMouseDown=(!e.pointerType || e.pointerType==='mouse')?press:null;
    if(doubleDown(e.detail))pickAndArm(press);
    else if(!press.corner){
      if(state.cncSelected)armCncDrag(press,cncHit(p,e.ctrlKey,true));
      else if(!state.cncMouseMode)armDrag(press,state.selectedId);
    }
  });
  svg.addEventListener('mousedown',e=>{
    // Focus the fixed viewport, not a potentially much larger SVG. Do not cancel
    // pointerdown: its compatibility mousedown carries the native double-click count.
    if(e.button===0 || (e.button===1 && cncTargets.length))e.preventDefault?.();
    const press=pendingMouseDown;pendingMouseDown=null;
    // A compatibility MouseEvent may round fractional PointerEvent coordinates at high DPI.
    if(press && e.button===0 && doubleDown(e.detail))pickAndArm(press);
  });
  svg.addEventListener('auxclick',e=>{if(e.button===1 && cncTargets.length)e.preventDefault();});
  svg.addEventListener('pointermove',e=>{
    const m=motion;
    if(m && m.eid!==e.pointerId)return;
    if(!e.ctrlKey)controls.clear();
    if(!state.cncOpen && anchorsVisible && !e.shiftKey && !(e.buttons&4) && !e.ctrlKey)showAnchors(false);
    if(cncTargets.length && (e.shiftKey || (e.buttons&4) || (e.ctrlKey && state.cncSelected))){
      if(m && m.eid===e.pointerId)stopMotion(true);
      const p=local(e);if(!p || !k)return;
      if(e.shiftKey || (e.buttons&4)){
        let nearest,dist=Infinity;
        for(const t of cncTargets){const d=(t.x-p.x)**2+(t.y-p.y)**2;if(d<dist){dist=d;nearest=t;}}
        if(nearest && (nearest.index!==state.cncSelected?.index || nearest.point!==state.cncSelected?.point))
          onCncPick?.({index:nearest.index,point:nearest.point},'navigate');
      }else{
        const anchor=(p.y>height*k/2?'B':'T')+(p.x>width*k/2?'R':'L');
        const t=cncTargets.find(t=>t.index===state.cncSelected?.index && t.point===state.cncSelected?.point);
        if(t && t.anchor!==anchor)onCncAnchor?.(anchor);
      }
      showAnchors(true);return;
    }
    if(!m || e.pointerId!==m.eid)return;
    if(e.buttons!==undefined && !(e.buttons&1)){stopMotion(true);return;}
    previewAt(e,m);
  });
  function previewAt(e,m){
    const p=local(e);if(!p || (m.pointer?.x===p.x && m.pointer?.y===p.y))return;
    m.pointer=p;
    const dx=p.x-m.grab.x,dy=p.y-m.grab.y;
    if(!dx&&!dy&&!m.moved)return;
    // The drawing maps millimetres to SVG units by k. Invert it from the original
    // grab, not the last rounded preview; a grab off-centre keeps its offset.
    const dest=point(m.origin,dx/k,dy/k);
    const q=m.row?map.unproject(m.row.face,dest,m.row):{
      // Keep sub-millimetre offsets from imported JPY rows, including on the stationary axis.
      x:Math.round((m.origin.x+round(dx/k))*1e5)/1e5,
      y:Math.round((m.origin.y+round(dy/k))*1e5)/1e5};
    m.moved=true;
    if(m.preview(m.id,q,m.origin))m.last=q;
  }
  svg.addEventListener('pointerup',e=>{
    if(pendingMouseDown?.eid===e.pointerId)pendingMouseDown=null;
    if(motion && e.pointerId===motion.eid){
      // A release can carry a newer position than the last delivered pointermove.
      if(!motion.row && !e.shiftKey && !e.ctrlKey)previewAt(e,motion);
      stopMotion(false);
    }
  });
  for(const name of ['pointercancel','lostpointercapture'])svg.addEventListener(name,e=>{
    if(pendingMouseDown?.eid===e.pointerId)pendingMouseDown=null;
    if(motion && e.pointerId===motion.eid)stopMotion(true);
  });
  // Keys belong to the drawing only, never to an input/select in the dialog.
  element.addEventListener('keydown',e=>{
    if(motion || !cncTargets.length || !['ArrowLeft','ArrowRight'].includes(e.key))return;
    const start=Math.max(0,cncTargets.findIndex(t=>t.index===state.cncSelected?.index && t.point===state.cncSelected?.point));
    const q=cncTargets[(start+(e.key==='ArrowRight'?1:-1)+cncTargets.length)%cncTargets.length];
    e.preventDefault();e.stopPropagation();previousPick=null;element.focus?.({preventScroll:true});
    onCncPick?.({index:q.index,point:q.point},'navigate');showAnchors(true);
  });
  svg.addEventListener('keydown',e=>{
    if(e.target?.getAttribute?.('data-cnc-point')!=null) {
      if(e.key==='Enter'||e.key===' ') {
        const point=e.target?.getAttribute?.('data-cnc-point'),index=e.target?.getAttribute?.('data-cnc-figure');
        if(point!=null && index!=null) { e.preventDefault();onCncPick?.({index:/^\d+$/.test(index)?Number(index):index,point:Number(point)}); }
      }
      return;
    }
    const id=e.target?.getAttribute?.('data-hole');
    if(id && (e.key==='Enter'||e.key===' ')) { e.preventDefault();onPick?.(id); }
  });

  function update(rows, next={}) {
    state=next; records=rows.filter(r=>!r.reason); frames=[];
    // Form16.LESizeR is pixels per metre. Text, the drawing origin and dimension lanes are not zoomed.
    const zoom=Number(state.zoom);
    k=(Number.isFinite(zoom)&&zoom>=0?zoom:350)/1000;
    bw=Math.round(width*k); bh=Math.round(height*k);
    const ox=150, oy=100;
    const minX=20, minY=10, laneStep=15;
    const selected=records.find(r=>r.id===state.selectedId);
    const selectedGroup=r=>r.id===state.selectedId || (!!r.groupKey && selected?.groupKey===r.groupKey && selected.ownerId===r.ownerId);
    const dimension=node('g',{class:'sheet-dimensions','pointer-events':'none'}), symbols=node('g',{class:'sheet-symbols'});
    const title=node('title',{},'Карта присадки: расположение отверстий и размеры в миллиметрах');
    const board=node('rect',{x:0,y:0,width:bw,height:bh,fill:'white',stroke:'#000','stroke-width':1});
    // Assemble the replacement while detached. Removing live, focusable SVG nodes
    // one at a time gives the browser a transient, incomplete scroll anchor.
    const layers=[title,board,dimension,symbols];
    const caption=String(state.title || part.title || part.name || 'Деталь');
    dimension.append(label(10-ox,25-oy+12,caption,{'text-anchor':'start'}));
    const order=state.orderLabel??orderLabel;
    if(order)dimension.append(label(10-ox,10-oy+10,order,{'text-anchor':'start','font-size':10.67,'xml:space':'preserve'}));
    const sideText=s=>({f:'Фасад',g:'Тыл'}[s] ?? SIDE_LABEL[s]);
    const gdim=(x,y,t,vertical=false,extra={})=>label(x,y,t,{
      'dominant-baseline':'central','paint-order':'stroke',stroke:'white','stroke-width':3,
      ...(vertical?{transform:'rotate(-90 '+x+' '+y+')'}:{}),...extra});
    // Canvas.TextOut has an opaque white background. Keep coordinate text above all
    // repeated leaders; otherwise coincident holes strike numbers through on screen/print.
    const figures=node('g',{'data-dimension-labels':'true'});
    function dimensionNumber(x,y,t,vertical=false) {
      const group=node('g',{transform:'translate('+x+' '+y+')'+(vertical?' rotate(-90)':'')});
      const w=2+[...String(t)].reduce((acc,ch)=>acc+(',.'.includes(ch)?3.7:7.45),0);
      group.append(node('rect',{x:-w/2,y:-7,width:w,height:14,fill:'white'}),
        label(0,0,t,{'dominant-baseline':'central'}));
      figures.append(group);
    }
    // RisovkaNew: coordinates are relative to the stock outline, not the browser viewport.
    dimension.append(stroke(0,-22,0,0),stroke(bw-2,-22,bw-2,0),stroke(-2,-20,bw+1,-20),
      gdim(bw/2,-20,String(round(width)).replace('.',',')),stroke(0,0,-20,0),stroke(0,bh-2,-20,bh-2),stroke(-17,-2,-17,bh+1),
      gdim(-17,bh/2,String(round(height)).replace('.',','),true),label(-12,-4,'A',{'text-anchor':'start','font-weight':'bold'}));
    for (const [i,side] of map.sides.entries()) if(Number(part.kr?.[side])>.68) {
      const corners=[[0,0,0,bh],[bw,0,bw,bh],[0,0,bw,0],[0,bh,bw,bh]][i];
      dimension.append(stroke(...corners,{stroke:'#000','stroke-width':2,'data-edge':side}));
    }
    const sourceRadius=Math.max(...['x','y','z'].map(a=>part.box.size(a)))<1300?455:350;
    const entries=[],cnc=state.previewFigures??cncFigures(part);
    // Unit35.addParamKrep: a JPY point is dimensioned by its actual X/Y, not
    // the padded outline of a bore. Never dimension from a boundary to itself.
    function cncCoordinate(row,u,v) {
      const p={x:cncCoord(u,width),y:cncCoord(v,height)},x=Math.round(p.x*k),y=Math.round(p.y*k);
      if(ox+x>0 && oy+y>0)entries.push({row,p,x,y,xOK:p.x!==0 && p.x!==width,yOK:p.y!==0 && p.y!==height});
    }
    for(const row of records) {
      const p=map.project(row);
      if(![p.x,p.y,row.depth,row.diameter].every(Number.isFinite))continue;
      const x=Math.round(p.x*k),y=Math.round(p.y*k),i=map.sides.indexOf(row.face),edge=i>=0;
      const minR=Math.max(2,Math.round(sourceRadius/(edge?130:80)));
      const r=Math.max(minR,Math.round(row.diameter*k/2)), length=Math.max(minR,Math.round(row.depth*k));
      const f=edge?(i<2?{x:i===0?0:bw-length,y:y-r,w:length,h:r*2+1}: {x:x-r,y:i===2?0:bh-length,w:r*2+1,h:length})
        :{x:x-r,y:y-r,w:r*2+1,h:r*2+1};
      const uv=faceAxes(row.face), near=edge?(uv[0]===map.normal?row.u:row.v)>part.thickness/2:hi(row.face);
      const selectedRow=row.id===state.selectedId;
      const heavyInk=near!==Boolean(part.data.reverseDrillColors);
      const clr=selectedRow?(row.manual?'#0000ff':'#ff0000'):(heavyInk?'#ff00ff':'#0078d7');
      const msg=sideText(row.face)+': '+(row.source || 'Ручное отверстие')+' · Ø'+round(row.diameter)+' × '+round(row.depth)+' мм'+(row.through?' · сквозное':'');
      const g=node('g',{'data-hole':row.id,'data-face':row.face,'data-symbol':edge?'edge':'face',tabindex:'0',role:'button','aria-label':msg,
        stroke:clr,'stroke-width':near?2:1,fill:row.through?'black':'white',cursor:'pointer',style:'touch-action:none'});
      g.append(node('title',{},msg));
      if(edge)g.append(node('rect',{x:f.x,y:f.y,width:f.w,height:f.h}));
      else g.append(node('circle',{cx:x,cy:y,r}));
      const pad=2;g.append(node('rect',{x:f.x-pad,y:f.y-pad,width:f.w+2*pad,height:f.h+2*pad,fill:'transparent',stroke:'none'}));
      if(!row.cnc && (!state.cncOpen || !row.manual)) { frames.push({...f,id:row.id});symbols.append(g); }
      // A face bore has both ordinates. Edge slots are dimensioned along their centreline normal:
      // a horizontal edge bore has a Y dimension; a vertical edge bore an X dimension.
      const ax=edge?(i===0?length:i===1?bw-length:x):x;
      const ay=edge?(i===2?length:i===3?bh-length:y):y;
      if(row.cnc || row.manual)cncCoordinate(row,
        i===0?row.depth:i===1?width-row.depth:p.x,i===2?row.depth:i===3?height-row.depth:p.y);
      else entries.push({row,p,x:ax,y:ay,xOK:!edge||i>=2,yOK:!edge||i<2});
    }
    for(const f of cnc) {
      // Single bores (including manually edited bores during live drag) came from rows above.
      if(!f.supported || f.points[0]?.type==='bore' || f.points[0]?.type==='edge')continue;
      f.points.forEach((p,i)=>{
        if(p.kind!=='O' && p.kind!=='U')cncCoordinate({id:'jpy:'+f.index+':'+i},p.x,p.y);
      });
    }
    // Unit35:6402 ff. Leaders are drawn per operation; equal ordinates share one lane
    // but every hole (including a selected group) retains its own dotted witness.
    const mm=v=>Math.round(v*10)/10;
    const N=v=>String(mm(v)).replace('.',',');
    let xmax=minX,ymax=minY+15;
    function coordinates(axis,far) {
      const isX=axis==='x', L=isX?width:height, span=isX?bw:bh, dir=far?-1:1;
      const side=entries.filter(e=>e[axis+'OK'] && (isX?e.p[axis]>L/2:e.p[axis]>=L/2)===far)
        .sort((a,b)=>dir*(a.p[axis]-b.p[axis]));
      if(!side.length)return;
      let lane=isX?(far?minY:minY+15):minX,last=null;
      for(const e of side) {
        const val=mm(far?L-e.p[axis]:e.p[axis]), amount=far?span:0;
        const first=last!==val;last=val;
        if(first)lane+=laneStep;
        // Hiding annotations must not resize the scrollable paper at the far edges.
        if(state.hideCoordinates)continue;
        const j=isX?bh+lane:bw+lane;
        const color=selectedGroup(e.row)?(e.row.manual?'#0000ff':'#ff0000'):dimColor;
        const attrs={stroke:color,'data-axis':axis,'data-ref':far?'far':'near','data-hole-ref':e.row.id};
        const witness={...attrs,'stroke-dasharray':'1 2','data-line':'witness'};
        const base={...attrs,'data-line':'dimension'};
        if(isX)dimension.append(stroke(e.x,e.y,e.x,j,witness),stroke(e.x,j,amount,j,base));
        else dimension.append(stroke(e.x,e.y,j,e.y,witness),stroke(j,amount,j,e.y,base));
        if(first){
          if(isX)dimensionNumber((amount+e.x)/2,j,N(val));
          else dimensionNumber(j,(amount+e.y)/2,N(val),true);
        }
      }
      if(isX)ymax=Math.max(ymax,lane);else xmax=Math.max(xmax,lane);
      if(!state.hideCoordinates){
        const at=far?(isX?bw:bh)-(isX?1:0):0;
        dimension.append(isX?stroke(at,bh,at,bh+lane,{'data-line':'datum'}):stroke(bw,at,bw+lane,at,{'data-line':'datum'}));
      }
    }
    coordinates('y',false);coordinates('y',true);coordinates('x',true);coordinates('x',false);
    // Unit35.RisovkaNew: compare consecutive component articles, not kit names.
    // JPY/manual points have no physical hardware; do not print their UI source as an article.
    let prevArticle=null,lastCallout=null,offset=0,textY=0;
    for(const e of [...entries].sort((a,b)=>a.y-b.y)){
      const article=e.row.article ?? '', previous=prevArticle;
      prevArticle=article;
      if(!article || article===previous || article==='Паз' || article==='Четверть' || oy+e.y<=0)continue;
      offset=!lastCallout || e.y-lastCallout.y>offset+15 || article===lastCallout.article ? 0 : offset+15;
      const y=e.y+offset;
      if(!offset)dimension.append(stroke(10-ox,y,-70,y,{stroke:'#000'}),stroke(-75,y-3,-71,y,{stroke:'#000'}),stroke(-75,y+3,-71,y,{stroke:'#000'}));
      dimension.append(label(10-ox,y-2,e.row.articleLabel??article,{'font-size':9.33,'text-anchor':'start','data-hardware-article':article}));
      textY=Math.max(textY,y);lastCallout={y:e.y,article};
    }
    const drawerSide=[KIND.BOX_NAKL,KIND.BOX_VKL].includes(parentKind) && /(левая|правая) боковина/i.test(part.title);
    dimension.append(label(bw/2,bh+(state.hideCoordinates?minY+15:ymax)+23,part.group===1?'Право':'Низ',{'font-size':14.67}),
      gdim(-35,bh/2,part.group===0?'Лево':drawerSide?'Право':'Фасад',true,{'font-size':14.67}));
    dimension.append(figures);
    const cncLayer=node('g',{'data-cnc-layer':'true'}); layers.push(cncLayer);
    cncTargets=drawCnc(cncLayer,cnc,state,k,width,height,part.thickness,sourceRadius,part.data.reverseDrillColors,new Set(records.filter(r=>r.manual).map(r=>r.id)));
    const marked=cnc.find(f=>f.index===state.cncSelected?.index)?.points[state.cncSelected?.point];
    anchorLayer=null;
    if(marked) {
      const corners=node('g',{'data-cnc-anchors':'true'}),current=marked.row[5]==='0'?'TL':marked.row[5];
      anchorLayer=corners;showAnchors(state.cncOpen || anchorsVisible);
      for(const [id,x,y] of [['TL',-16,-16],['TR',bw+16,-16],['BL',-16,bh+16],['BR',bw+16,bh+16]])
        corners.append(node('circle',{cx:x,cy:y,r:4,fill:id===current?'#ff0000':'#adadad','data-cnc-anchor':id,'pointer-events':'none'}));
      layers.push(corners);
    }
    const incomplete=cnc.filter(f=>!f.supported).length;
    const w=Math.ceil(Math.max(ox+bw+xmax+10, caption.length*7+20,order.length*6+10,incomplete?365:0)), h=Math.ceil(oy+Math.max(bh+ymax+30,textY+10)+(incomplete?37:0));
    if(incomplete){
      const warning=node('g',{'data-incomplete-sheet':'true'}), attrs={'text-anchor':'start','font-size':12,fill:'#754008','font-weight':'bold'};
      warning.append(label(8-ox,h-oy-21,'Неполный чертёж: есть неотображённые операции.',attrs),
        label(8-ox,h-oy-6,'Другие операции JPY: '+incomplete+'. См. основную программу.',{...attrs,'font-size':11,'font-weight':'normal'}));
      layers.push(warning);
    }
    const left=element.scrollLeft, top=element.scrollTop;
    const focused=document.activeElement;
    const marker=focused && svg.contains?.(focused) && focused!==svg ? focused : null;
    const key=marker?.hasAttribute('data-hole')?'data-hole':'data-cnc-point';
    const value=marker?.getAttribute(key),figure=marker?.getAttribute('data-cnc-figure');
    if(svg.getAttribute('width')!==String(w) || svg.getAttribute('height')!==String(h)){
      svg.setAttribute('viewBox',[-ox,-oy,w,h].join(' '));
      svg.setAttribute('width',w); svg.setAttribute('height',h);
    }
    svg.replaceChildren(...layers);
    if(marker){
      const next=value==null?null:[...svg.querySelectorAll('['+key+']')].find(n=>n.getAttribute(key)===value && n.getAttribute('data-cnc-figure')===figure);
      (next??element).focus({preventScroll:true});
    }
    // Native TScrollBox keeps its pixel origin on redraw/zoom. A smaller new sheet
    // is naturally clamped at its edge; neither selection nor focus should pan it.
    element.scrollLeft=left; element.scrollTop=top;
  }
  return {element,update,trackControl,cancelDrag:()=>stopMotion(true)};
}
