import { arrangeDrilling, addDrilling, canChangeMount, drillingOverrides, resetDrilling, canDrill, drillingForPart, faceAxes, faceSize, setDrilling, setDrillingGroup } from '../core/drilling.js';
import { Project } from '../core/model.js';
import { contractNumber } from '../core/contract.js';
import { SIDE_AXIS, SIDE_LABEL, SIDES } from '../core/geom.js';
import { createDrillingSheet, sheetProjection } from './drilling-sheet.js';
import { createCncPanel } from './drilling-cnc.js';
import { cncChange, cncFigures } from '../core/cnc-figures.js';
import { sheetPng } from './drilling-png.js';
import { download } from './download.js';
import { h, openModal } from './dialogs.js';

const AXIS_LABEL = { x: 'X', y: 'Y', z: 'Z' };
const fmt = value => String(Math.round(value * 1000) / 1000);
const onGrid = value => Number.isFinite(value) && Math.abs(value/32-Math.round(value/32))<0.00001;

// Form16.KR*: ближайшая операция другого узла на линии, а при её отсутствии — край детали.
function references(part,plan,rows,hole) {
  const p=plan.project(hole), span={left:0,right:plan.width,top:0,bottom:plan.height};
  const z = h => { const a=faceAxes(h.face), n=part.thickAxis;
    return a[0]===n?h.u:a[1]===n?h.v:['t','f','r'].includes(h.face)?part.thickness:0; };
  for (const other of rows) {
    if(other.id===hole.id || other.reason || (hole.groupKey && hole.groupKey===other.groupKey && hole.ownerId===other.ownerId) ||
      Math.abs(Math.round(z(other)-z(hole)))>=5) continue;
    const q=plan.project(other);
    if(Math.abs(Math.round(q.y-p.y))<5){
      if(q.x<p.x) span.left=Math.max(span.left,q.x); if(q.x>p.x) span.right=Math.min(span.right,q.x);
    }
    if(Math.abs(Math.round(q.x-p.x))<5){
      if(q.y<p.y) span.top=Math.max(span.top,q.y); if(q.y>p.y) span.bottom=Math.min(span.bottom,q.y);
    }
  }
  return span;
}

// Form16 is a single modeless window: opening another part replaces it, not another layer.
const openDrill=new WeakMap();
function bindWindowFrame(body,initial) {
  const panel=body.closest?.('.drilling-dialog'), header=panel?.querySelector(':scope > header');
  if(!header)return;
  let drag=null,normal=null;
  const titleButton=(title,icon,click)=>h('button',{type:'button',ariaLabel:title,title,onclick:click},icon);
  const max=titleButton('Развернуть','□',maximize),min=titleButton('Свернуть','−',minimize);
  header.insertBefore(min,header.lastElementChild);header.insertBefore(max,header.lastElementChild);
  function restore(){
    if(!normal)return;
    for(const k of ['left','top','width','height'])panel.style[k]=normal[k];
    panel.classList.remove('maximized','minimized');normal=null;
    max.ariaLabel=max.title='Развернуть';max.textContent='□';
    min.ariaLabel=min.title='Свернуть';min.textContent='−';
  }
  const rect=()=>Object.fromEntries(['left','top','width','height'].map(k=>[k,panel.style[k]]));
  function save(){normal=rect();}
  function maximize(){
    const was=panel.classList.contains('maximized');restore();if(was)return;
    save();panel.classList.add('maximized');max.textContent='❐';max.ariaLabel=max.title='Восстановить';
  }
  function minimize(){
    const was=panel.classList.contains('minimized');restore();if(was)return;
    save();panel.classList.add('minimized');min.textContent='▴';min.ariaLabel=min.title='Восстановить';
  }
  header.addEventListener('dblclick',e=>{if(!e.target.closest('button'))maximize();});
  header.addEventListener('pointerdown',e=>{
    if(e.button!==0 || e.target.closest('button') || normal)return;
    const rect=panel.getBoundingClientRect();
    drag={id:e.pointerId,x:e.clientX-rect.left,y:e.clientY-rect.top};header.setPointerCapture(e.pointerId);
  });
  header.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    panel.style.left=Math.max(0,Math.min(innerWidth-panel.offsetWidth,e.clientX-drag.x))+'px';
    panel.style.top=Math.max(0,Math.min(innerHeight-panel.offsetHeight,e.clientY-drag.y))+'px';
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture'])header.addEventListener(name,e=>{if(drag?.id===e.pointerId)drag=null;});
  if(initial){Object.assign(panel.style,initial.rect);if(initial.max)maximize();else if(initial.min)minimize();}
  return ()=>({rect:normal??rect(),
    max:panel.classList.contains('maximized'),min:panel.classList.contains('minimized')});
}

export function drillingDialog(app, part, {showCnc=false,view}={}) {
  if (app.placement) { app.toast('Сначала подтвердите или отмените расположение изделия.'); return; }
  if (app.mode !== 'product' || !app.product) { app.toast('Откройте изделие и выберите панель на 3D-модели.'); return; }
  if (!canDrill(part)) { app.toast('Выберите на 3D-модели панель изделия: например, полку или боковину.'); return; }
  openDrill.get(app)?.();
  const { product, db } = app;
  const holes = () => drillingForPart(db, product, part, { includeConflicts: true });
  let rows = holes(), all = rows.filter(h => !h.reason), conflicts = rows.filter(h => h.reason);
  const priority = [...SIDES].sort((a, b) => {
    const score = s => faceSize(part, s).width * faceSize(part, s).height;
    return score(b) - score(a);
  });
  let face = conflicts[0]?.face ?? priority.find(s => all.some(hole => hole.face === s)) ?? priority[0];
  let selectedId = conflicts[0]?.id ?? null, visible = [], writing = false, previousBlindDepth = null;
  const faceSelect = h('select', { ariaLabel: 'Грань детали' });
  const list = h('select', { size: 7, ariaLabel: 'Отверстия на выбранной грани' });
  const plan = sheetProjection(part);
  let zoom=view?.zoom??350, hideCoordinates=view?.hideCoordinates??false, sideOpen=view?.sideOpen??!!selectedId, context=null;
  let preview=null;
  const info=app.project.info, contract=contractNumber(info);
  const jobNumber=info?.allInOne && (info.joint || app.project.products.length===1)
    ? info.task : String(product.num).padStart(2,'0');
  const sheet = createDrillingSheet(part, {
    parentKind:product.get(part.parent)?.kind,
    orderLabel:contract?'Д: '+contract+'    ПЗ: '+[info.day,info.month,info.salon,info.number,jobNumber].join(' '):'',
    onCncAnchor:anchor=>cnc.anchor(anchor),onCncPick:(id,mode)=>{
      if(selectedId!=null)pick(null);
      cnc.pick(id,mode);
    }, onCncPoint:p=>{if(selectedId!=null)pick(null);cnc.point(p);},
    onPick: id=>{if(cnc.state.cncSelected)cnc.pick(null);return selectFromSheet(id);}, onPoint: point=>{
      if(point)face=point.face;
      selectedId=null;refresh(false);
      if(point){u.value=fmt(point.u); v.value=fmt(point.v);}
      fieldsBefore=stamp();
      report('Выделение снято. Чтобы добавить отверстие в этой точке, откройте параметры и нажмите «Добавить отверстие».', true);
    },
    onCncPreview:previewCncMove,
    onCncMove:(id,p)=>{preview=null;if(!cnc.movePoint(id,p))draw();},
    onPreview: previewMove,
    onCancel: ()=>{if(preview){preview=null;draw();report('Перемещение отменено.', true);}},
    onMove: (id,point)=>{preview=null;const hole=rows.find(h=>h.id===id); if(hole&&!moveOnMap(hole,point))draw();},
    onContext: (id,event)=>{ if(id) selectFromSheet(id); showContext(event,id); }
  });
  const sizeText = h('span'), status = h('div', { class: 'drill-status', role: 'status' });
  function report(message,quiet=false){
    status.className='drill-status'+(quiet?' is-hint':'');status.textContent=message;
  }
  const warning = h('div', { class: 'drill-warning', role: 'note', ariaLive: 'polite' });
  const num = label => h('input', { type: 'number', step: 'any', ariaLabel: label });
  const u = num('Координата U, мм'), v = num('Координата V, мм'), diameter = num('Диаметр, мм'), depth = num('Глубина, мм');
  const through = h('input', { type: 'checkbox',ariaLabel:'Сквозное отверстие' }), ulab = h('span'), vlab = h('span');
  const btn = (label, run) => h('button', { type: 'button', onclick: run }, label);
  function mutate(fn) {
    if (app.product !== product || product.get(part.id) !== part) return false;
    writing = true;
    try { return app.mutate(fn, { skipUnchanged: true }); }
    finally { writing = false; }
  }
  const buttonAdd = btn('Добавить отверстие', () => save(false)), buttonSave = btn('Изменить отверстие', () => save(true));
  const buttonDelete = btn('Удалить отверстие', () => {
    const hole = visible.find(item => item.id === selectedId);
    if (!hole) return;
    if (mutate(() => setDrilling(part, hole, null))) {
      selectedId = null; refresh(); report('Отверстие удалено.', true);
    }
  });
  const moveGroup = btn('Сдвинуть крепление', () => changeGroup(false));
  const dropGroup = btn('Удалить крепление', () => changeGroup(true));
  const reset = btn('Сбросить правки крепежа этой детали', () => {
    if (!mutate(() => resetDrilling(db,product,part))) return;
    selectedId = null;
    refresh();
    report('Схема восстановлена. Ручные отверстия сохранены.', true);
  });
  function changeGroup(remove) {
    const hole = visible.find(item => item.id === selectedId);
    if (!hole?.groupKey) return;
    const point = remove ? null : { u: u.valueAsNumber, v: v.valueAsNumber };
    if (point && ![point.u, point.v].every(Number.isFinite)) {
      report('Укажите координаты перемещения.'); return;
    }
    const ok = mutate(() => setDrillingGroup(product, part, hole, point, db));
    if (!ok) { report('Не удалось изменить крепление. Проверьте положение на деталях.'); return; }
    if (remove) { selectedId = null; app.pruneSelection(); }
    refresh();
    report(remove ? 'Крепление удалено из расчёта, его отверстия убраны со всех сопряжённых деталей.' : 'Сдвинуты все отверстия крепления, включая ответные.', true);return true;
  }
  const defaults = () => {
    const { width, height } = faceSize(part, face);
    return { u: width / 2, v: height / 2, diameter: Math.min(5, width, height),
      depth: Math.min(10, part.box.size(SIDE_AXIS[face])), through: false };
  };
  let fieldsBefore='',pendingCoord=null;
  const stamp=()=>JSON.stringify([u.value,v.value,diameter.value,depth.value,through.checked]);
  function loadFields(values) {
    for (const [field, key] of [[u, 'u'], [v, 'v'], [diameter, 'diameter'], [depth, 'depth']]) field.value = String(values[key]);
    previousBlindDepth = values.through ? null : values.depth;
    through.checked = !!values.through;
    depth.disabled = through.checked;
    if (through.checked) depth.value = fmt(part.box.size(SIDE_AXIS[face]));
    fieldsBefore=stamp();
  }
  function save(edit) {
    const old = visible.find(item => item.id === selectedId);
    if (edit && !old) return;
    const thick = part.box.size(SIDE_AXIS[face]);
    const spec = { face, u: u.valueAsNumber, v: v.valueAsNumber, diameter: diameter.valueAsNumber,
      depth: through.checked ? thick : depth.valueAsNumber, through: through.checked };
    if (!mutate(() => edit ? setDrilling(part, old, spec, all) : addDrilling(part, spec, all))) {
      report('Проверьте размеры и координаты: отверстие должно помещаться на грани и не повторять существующее.'); return;
    }
    const previousIds = edit ? null : new Set(visible.map(h => h.id));
    refresh(true, previousIds); report(edit ? 'Изменения применены.' : 'Отверстие добавлено.', true);return true;
  }
  const sheetState=()=>({selectedId,face,hideCoordinates,zoom,...cnc.state});
  // Click/blur can change inspector fields without changing the drawing. Keep the
  // current frame (including keyboard focus) until its geometry or selection changes.
  let renderedRows,renderedState;
  function draw(source=rows) {
    const next={...sheetState(),previewFigures:preview?.figures};
    if(preview?.figures)next.cncSelected=preview.selected;
    if(source!==renderedRows || Object.keys(next).some(key=>next[key]!==renderedState?.[key])){
      sheet.update(source,next);renderedRows=source;renderedState=next;
    }
    syncCoordinates(source);
  }
  function selectFromSheet(id){
    const row=rows.find(item=>item.id===id); if(!row)return null;
    if(row.cnc){selectedId=null;openCnc(true);cnc.pick({index:Number(row.id.slice(4)),point:0});return row;}
    if(face!==row.face){face=row.face;selectedId=id;refresh(false);}else pick(id);
    return row;
  }
  function constrained(hole,p) {
    if(!hole.groupKey || hole.reason)return p;
    const [a,b]=faceAxes(hole.face);
    return {u:hole.movementAxes.includes(a)?p.u:hole.u,v:hole.movementAxes.includes(b)?p.v:hole.v};
  }
  // The preview uses the same placement rules as a commit, in an isolated product.
  // Never save a project or add undo steps for transient pointer positions.
  function getPreview(){
    if(!preview){
      const copy=Project.fromJSON({products:[structuredClone(product.toJSON())]}).products[0];
      preview={copy,target:copy.get(part.id),rows};
    }
    return preview;
  }
  function previewCncMove(id,p,origin){
    if(app.product!==product || product.get(part.id)!==part || ![p.x,p.y].every(Number.isFinite))return false;
    if(p.x===origin.x && p.y===origin.y){preview=null;draw();return true;}
    if(p.x < -20 || p.y < -20 || p.x > plan.width+20 || p.y > plan.height+20)return false;
    const {copy,target}=getPreview();
    // Start from the saved geometry each time: an invalid preview or an imported
    // manual hole temporarily promoted to JPY must not shift later operations.
    target.data.jpyFigures=[...(part.data.jpyFigures??[])];
    if(part.data.drilling)target.data.drilling={...part.data.drilling,manual:[...(part.data.drilling.manual??[])]};
    const selected={...id};
    if(!cncChange(target,selected,'changePoint',p))return false;
    const figures=cncFigures(target),moved=figures.find(f=>f.index===selected.index)?.points[selected.point];
    if(!moved)return false;
    const bore=moved.type==='bore' || moved.type==='edge';
    const next=bore?drillingForPart(db,copy,target,{includeConflicts:true}):rows;
    const rowId=typeof selected.index==='string'?selected.index:'jpy:'+selected.index;
    if(bore && (!next.some(h=>h.id===rowId && !h.reason) ||
      next.some(h=>h.reason && rows.some(old=>old.id===h.id && !old.reason)))){
      report('Отверстие не помещается на детали или пересекается с другой операцией.');return false;
    }
    Object.assign(preview,{rows:next,figures,selected,point:moved});
    draw(next);
    return true;
  }
  function previewMove(id,p){
    const original=rows.find(h=>h.id===id);
    if(!original || app.product!==product || product.get(part.id)!==part)return false;
    if(original.groupKey && !canChangeMount(product.get(original.ownerId)))return false;
    const {copy,target}=getPreview(), current=preview.rows.find(h=>h.id===id),q=constrained(original,p);
    if(!current)return false;
    if(Math.abs(q.u-current.u)>.0005 || Math.abs(q.v-current.v)>.0005){
      const ok=current.groupKey&&!current.reason
        ?setDrillingGroup(copy,target,current,q,db):setDrilling(target,current,q,preview.rows);
      if(!ok){report('Такое положение недопустимо. Показано последнее допустимое положение.');return false;}
      preview.rows=drillingForPart(db,copy,target,{includeConflicts:true});
    }
    draw(preview.rows);
    report('Перемещение крепления. Отпустите кнопку для фиксации, Esc — отмена.', true);
    return true;
  }
  function moveOnMap(hole,point){
    if(![point.u,point.v].every(Number.isFinite))return;
    if (hole.groupKey && !hole.reason) {
      if(!canChangeMount(product.get(hole.ownerId))){report('Положение этого крепления задаётся самой фурнитурой.');return;}
      // Перетаскивание крепления идёт по оси установки, даже если указатель дрогнул поперёк.
      const q=constrained(hole,point);u.value=fmt(q.u);v.value=fmt(q.v);
      if(q.u===hole.u && q.v===hole.v){draw();return true;}
      return changeGroup(false);
    } else {
      u.value=fmt(point.u); v.value=fmt(point.v);return save(true);
    }
  }
  function textFor(hole) {
    return (hole.reason ? '⚠ ' : '') + fmt(hole.u) + ' / ' + fmt(hole.v) + ' · Ø' + fmt(hole.diameter) + ' × ' + fmt(hole.depth)
      + (hole.through ? ' сквозное' : '') + (hole.cnc ? ' · ЧПУ' : hole.manual ? ' · ручное' : ' · ' + (hole.source || 'крепление'));
  }
  function pick(id) {
    selectedId = id; const old = visible.find(item => item.id === id);
    list.value = old?.id ?? '';
    buttonSave.disabled = buttonDelete.disabled = !old;
    moveGroup.disabled = dropGroup.disabled = !old?.groupKey || !canChangeMount(product.get(old.ownerId));
    const owner = old?.ownerId && product.get(old.ownerId);
    loadFields(old ?? defaults());
    report(old?.reason || (owner ? 'Крепление детали «' + owner.title + '» (ID ' + owner.id + ')' : ''), !old?.reason);
    draw();
  }
  function refresh(recalculate = true, previousIds = null) {
    if (recalculate) { rows = holes(); all = rows.filter(h => !h.reason); conflicts = rows.filter(h => h.reason); }
    reset.disabled = !drillingOverrides(db,product,part).length;
    visible = rows.filter(item => item.face === face);
    if (previousIds) selectedId = visible.find(item => item.manual && !previousIds.has(item.id))?.id ?? null;
    const notes=[];
    if(conflicts.length)notes.push('Конфликтов присадки: '+conflicts.length+'. Они отмечены ⚠ в списке, исключены из 3D и расчёта. Исправьте или удалите их.');
    if(part.data.jpyFigures?.length && cncFigures(part).some(f=>!f.supported))notes.push('Деталь содержит неподдерживаемые фигуры ЧПУ. Для полного чертежа откройте проект в основной программе.');
    cnc.sync();
    warning.textContent=notes.join(' '); warning.hidden=!notes.length;
    faceSelect.replaceChildren(...SIDES.map(s => h('option', { value: s },
      SIDE_LABEL[s] + ' (' + rows.filter(item => item.face === s).length + ')' + (conflicts.some(h => h.face === s) ? ' ⚠' : ''))));
    faceSelect.value = face;
    const size = faceSize(part, face);
    const [a, b] = faceAxes(face);
    sizeText.textContent = fmt(size.width) + ' × ' + fmt(size.height) + ' мм';
    ulab.textContent = AXIS_LABEL[a] + ', мм'; vlab.textContent = AXIS_LABEL[b] + ', мм';
    list.replaceChildren(...visible.map(item => h('option', { value: item.id }, textFor(item))));
    if (!visible.some(item => item.id === selectedId)) selectedId = null;
    pick(selectedId);
  }
  faceSelect.onchange = () => { face = faceSelect.value; selectedId = conflicts.find(h => h.face === face)?.id ?? null; refresh(false); };
  list.onchange = () => {const id=list.value;if(cnc.state.cncSelected)cnc.pick(null);selectFromSheet(id);};
  through.onchange = () => {
    const thickness = part.box.size(SIDE_AXIS[face]);
    if (through.checked) { previousBlindDepth = depth.valueAsNumber; depth.value = String(thickness); }
    else depth.value = String(previousBlindDepth > 0 && previousBlindDepth < thickness ? previousBlindDepth : Math.min(10, thickness / 2));
    depth.disabled = through.checked;
  };
  const coordRows=[], axes=['left','right','top','bottom'];
  const coords=(source=rows)=>{const old=source.find(row=>row.id===selectedId);
    return old?{old,point:plan.project(old),references:references(part,plan,source,old)}:null;};
  const bounds={left:0,right:plan.width,top:0,bottom:plan.height};
  const origin=(row,c)=>row==='bounds'?bounds:c.references;
  function syncCoordinates(source=rows){
    const c=coords(source),cp=preview?.point??cnc.current;pendingCoord=null;
    for(const {row,edge,input} of coordRows){
      const xy=edge==='left'||edge==='right'?'x':'y',sign=edge==='left'||edge==='top'?1:-1;
      const hasCnc=cp && row==='bounds',limit=hasCnc?bounds[edge]:c?origin(row,c)[edge]:0;
      const value=hasCnc?sign*(cp[xy]-limit):c?sign*(c.point[xy]-limit):0;
      input.defaultValue=input.value=hasCnc?String(Math.round(value*1e5)/1e5):c?String(Math.round(value*10)/10):'';
      const n=xy==='x'?plan.axes[0]:plan.axes[1];
      input.disabled=!hasCnc && (!c || SIDE_AXIS[c.old.face]===n || !!(c.old.groupKey&&!c.old.reason&&(!canChangeMount(product.get(c.old.ownerId)) || !c.old.movementAxes.includes(n))));
      input.setAttribute('data-grid',String(!!(c||hasCnc)&&onGrid(value)));
    }
    skipGrid.checked=!!part.data.noKrat;grid.disabled=skipGrid.checked || !canChangeMount(part);
    undo.disabled=!app.canUndo;
    const selected=c?.old;
    mirror1.disabled=mirror2.disabled=!canChangeMount(part) || !selected?.groupKey || selected.ownerId!==part.id || !!selected.reason;
  }
  function commitCoordinate(row,edge,input,tail=false){
    if(input.disabled)return;
    const value=input.valueAsNumber,xy=edge==='left'||edge==='right'?'x':'y';
    // Restoring the displayed distance must not round a more precise model coordinate.
    if(input.defaultValue!=='' && value===Number(input.defaultValue)){pendingCoord=null;return true;}
    if(row==='bounds'&&cnc.current){if(!Number.isFinite(value)||value<0){report('Введите расстояние от выбранной стороны, мм.');return false;}return cnc.moveTo(xy,bounds[edge]+(edge==='left'||edge==='top'?value:-value),tail);}
    const c=coords();if(!c)return;const from=origin(row,c);
    if(!Number.isFinite(value)||value<0){report('Введите расстояние от выбранной стороны, мм.');return;}
    const p={...c.point,[xy]:from[edge]+(edge==='left'||edge==='top'?value:-value)};
    if(Math.abs(p[xy]-c.point[xy])<.0005){pendingCoord=null;return true;}
    if(c.old.groupKey && !c.old.reason && stamp()!==fieldsBefore){
      report('Одновременно заданы перенос крепления и правка отверстия. Ничего не применено. Сначала нажмите «Изменить отверстие», затем заново введите расстояние для всего крепления.');
      return false;
    }
    return moveOnMap(c.old,plan.unproject(c.old.face,p,c.old));
  }
  function distances(row,title){
    const directions={left:'слева',right:'справа',top:'сверху',bottom:'снизу'};
    return h('div',{class:'drill-coord-row'},h('strong',{},title+':'),...axes.map(edge=>{
      const caption=title+': '+directions[edge]+', мм';
      const input=num(caption); input.title=caption+' · Enter применяет положение'+(row==='bounds'?' · Alt+Enter сдвигает контур ЧПУ от выбранной точки до конца':'');
      input.addEventListener('input',()=>{
        input.setAttribute('data-grid',String(onGrid(input.valueAsNumber)));pendingCoord={row,edge,input};
      });
      input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();commitCoordinate(row,edge,input,e.altKey);}});
      coordRows.push({row,edge,input});
      return h('label',{},h('span',{},({left:'Ось X',right:'–',top:'Ось Y',bottom:'–'})[edge]),h('b',{},input,h('i',{ariaHidden:'true'})));
    }));
  }
  function setZoom(value){
    const n=Number(value);
    if(!Number.isFinite(n))return;
    const next=Math.max(0,Math.round(n));zoomInput.value=String(next);
    if(next===zoom)return;
    sheet.cancelDrag();zoom=next;
    draw();
  }
  const zoomInput=h('input',{type:'number',min:0,step:1,value:String(zoom),ariaLabel:'Зум, пикселей на метр'});
  zoomInput.oninput=()=>{if(zoomInput.valueAsNumber>=0)setZoom(zoomInput.valueAsNumber);};
  zoomInput.onchange=()=>setZoom(Number.isFinite(zoomInput.valueAsNumber)?zoomInput.valueAsNumber:350);
  function wheel(e){
    const detent=e.deltaMode===1?e.deltaY/3:e.deltaMode===2?Math.sign(e.deltaY):e.deltaY/100;
    if(e.ctrlKey){
      e.preventDefault();setZoom(zoom-Math.sign(detent)*Math.max(1,Math.floor(Math.abs(detent)*7.5)));
    }else if(!e.shiftKey && Math.abs(e.deltaY)>Math.abs(e.deltaX||0) && e.currentTarget===sheet.element){
      e.preventDefault();sheet.element.scrollTop+=detent*15;
    }
  }
  sheet.element.addEventListener('wheel',wheel,{passive:false});
  const cnc=createCncPanel({app,part,plan,mutate,refresh,redraw:draw,report});
  const cncButton=btn('ЧПУ',()=>openCnc(!cnc.state.cncOpen));
  function openCnc(show){
    sheet.cancelDrag();closeContext();
    if(show){sideOpen=false;inspector.hidden=true;hide.checked=true;hideCoordinates=true;}
    cnc.setOpen(show);cncButton.setAttribute('aria-expanded',String(show));draw();
  }
  function openInspector(show){
    if(show && cnc.state.cncOpen)openCnc(false);
    sideOpen=show;inspector.hidden=!show;
    if(show && !hide.checked){hide.checked=true;hide.onchange();}
  }
  const hide=h('input',{type:'checkbox',checked:hideCoordinates,ariaLabel:'Скрыть координаты'});
  hide.onchange=()=>{hideCoordinates=hide.checked;draw();};
  function arrange(mode){
    const hole=rows.find(h=>h.id===selectedId);
    const count=mutate(()=>arrangeDrilling(db,product,part,hole,mode)||false);
    if(count)refresh();report(count?'Креплений перемещено: '+count+'. Ответные отверстия пересчитаны.':
      'Изменений нет: положение уже соответствует шагу, нет подходящей пары или перенос нарушает ограничения.');
  }
  const mirror1=btn('Зерк. расп.',()=>arrange('mirror')),mirror2=btn('Зерк. расп. 2',()=>arrange('mirror-selected'));
  mirror1.title='Симметрично расставить крепления стороны с шагом 32 мм';
  mirror2.title='Симметрично расставить относительно отступа выбранного крепления';
  function showContext(e,id){
    closeContext();
    const hole=rows.find(r=>r.id===id);
    const menu=h('div',{class:'drill-context',role:'menu',ariaLabel:'Действия на чертеже'});
    function item(label,act,disabled=false){const b=btn(label,()=>{closeContext();act();});b.disabled=disabled;menu.append(b);}
    item('Параметры отверстия',()=>openInspector(!sideOpen));
    item('Повторить',()=>history(true),!app.canRedo);
    item('Исходный зум (350)',()=>setZoom(350));
    if(hole?.groupKey && !hole.reason){
      const names={left:'левого',right:'правого',top:'верхнего',bottom:'нижнего'};
      for(const {row,edge,input} of coordRows){
        if(row!=='holes' || input.disabled)continue;
        item('Кратное 32 до '+names[edge],()=>{
          const d=input.valueAsNumber, rounded=Math.round(d);
          if(!(rounded>0))return;
          const snapped=Math.max(32,Math.trunc(rounded/32)*32);
          if(snapped===d){report('Расстояние уже кратно 32 мм.');return;}
          input.value=String(snapped);
          if(!commitCoordinate(row,edge,input))syncCoordinates();
        },!(input.valueAsNumber>0));
      }
      item(mirror1.textContent,()=>arrange('mirror'),mirror1.disabled);
      item(mirror2.textContent,()=>arrange('mirror-selected'),mirror2.disabled);
    }
    if(hole){item('Удалить отверстие',()=>buttonDelete.click());if(hole.groupKey)item('Удалить крепление',()=>dropGroup.click(),dropGroup.disabled);}
    item('Закрыть меню',closeContext);context=menu;body.append(menu);
    if(menu.style && body.getBoundingClientRect){const box=body.getBoundingClientRect();
      menu.style.left=Math.max(0,Math.min(e.clientX-box.left,box.width-menu.offsetWidth))+'px';
      menu.style.top=Math.max(0,Math.min(e.clientY-box.top,box.height-menu.offsetHeight))+'px';}
    menu.querySelector?.('button')?.focus({preventScroll:true});
  }
  function closeContext(){context?.remove();context=null;}
  const fields = h('div', { class: 'drill-fields' }, h('label', {}, ulab, u), h('label', {}, vlab, v),
    h('label', {}, 'Ø, мм', diameter), h('label', {}, 'Глубина, мм', depth), h('label', { class: 'drill-check' }, through, 'Сквозное'));
  const inspector=h('aside',{class:'drill-inspector',ariaLabel:'Параметры отверстия'},
    h('h3',{},'Параметры отверстия'),h('small',{},part.title+' (ID '+part.id+')'),
    h('label',{},'Грань детали',faceSelect),h('small',{},sizeText),
    h('label',{},'Отверстия на грани',list), fields,
    h('div',{class:'drill-actions'},buttonAdd,buttonSave,buttonDelete),
    h('fieldset',{class:'drill-group'},h('legend',{},'Крепление целиком'),moveGroup,dropGroup,reset),
    h('small',{},'Поля U/V отсчитываются от нижнего левого угла грани. Группа переносится вместе с ответными отверстиями.'));
  const undo=btn('<',()=>history(false));
  undo.ariaLabel=undo.title='Отменить';undo.className='drill-undo';
  const exportBtn=btn('Экспорт',exportSheet);exportBtn.title='Сохранить полный чертёж присадки в PNG';exportBtn.className='drill-export';
  const printBtn=btn('▤',()=>window.print());printBtn.ariaLabel=printBtn.title='Печать';printBtn.className='drill-print';
  const unavailable=(label,why)=>h('button',{type:'button',disabled:true,title:why},label);
  const modes=h('div',{class:'drill-modes'},h('span',{class:'drill-standard'},'Стандартный режим'),
    unavailable('Для станка FORMA 63H Vitap','Станочный режим FORMA доступен в основной программе.'),
    unavailable('Проверка','Просмотр файлов управляющей программы доступен в основной программе.'),cncButton);
  const toolbar=h('div',{class:'drill-toolbar'},undo,h('div',{class:'drill-distances'},
    distances('bounds','Границы детали'),distances('holes','Отверстия')),
    h('label',{class:'drill-zoom'},'Зум',zoomInput),exportBtn,printBtn,modes);
  const mapWrap=h('div',{class:'drill-work'},sheet.element,cnc.element,inspector,
    h('span',{class:'drill-axis drill-axis-x',ariaHidden:'true'},h('i',{},'Ось X (в окне редактирования)')),
    h('span',{class:'drill-axis drill-axis-y',ariaHidden:'true'},h('i',{},'Ось Y (в окне редактирования)')));
  const grid=btn('Проверить кратность 32 мм',()=>arrange('grid'));
  const skipGrid=h('input',{type:'checkbox',ariaLabel:'Не участвовать в кратности 32'});
  skipGrid.onchange=()=>{
    mutate(()=>{if(skipGrid.checked)part.data.noKrat=true;else delete part.data.noKrat;return true;});
    syncCoordinates();
  };
  function history(forward){
    if(forward?!app.canRedo:!app.canUndo)return;
    const id=part.id, productId=product.id, showCnc=cnc.state.cncOpen;
    const saved={zoom,hideCoordinates,sideOpen,frame:windowFrame?.(),left:sheet.element.scrollLeft,top:sheet.element.scrollTop};
    if(forward)app.redo();else app.undo();
    const next=app.product?.get(id);
    if(app.product?.id===productId && canDrill(next))drillingDialog(app,next,{showCnc,view:saved});
  }
  const body=h('div',{class:'drill-content'},toolbar,warning,mapWrap,
    h('div',{class:'drill-options'},h('label',{},hide,'Скрыть координаты'),h('label',{},skipGrid,'Не участвовать в кратности 32')),
    status);
  toolbar.addEventListener('wheel',wheel,{passive:false});
  for(const name of ['keydown','keyup'])body.addEventListener(name,sheet.trackControl,true);
  body.addEventListener('pointerdown',e=>{if(context&&!context.contains?.(e.target))closeContext();});
  body.addEventListener('keydown',e=>{if(e.key==='Escape'&&(sheet.cancelDrag()||context)){e.stopPropagation();e.preventDefault();closeContext();}});
  cncButton.setAttribute('aria-expanded','false');
  if(showCnc)openCnc(true);else openInspector(sideOpen);
  if(view)hide.checked=hideCoordinates=view.hideCoordinates;
  refresh(false);
  async function exportSheet(){
    if (exportBtn.disabled) return;
    exportBtn.disabled = true;
    try {
      const png = await sheetPng(sheet.element.querySelector('svg'));
      download(('Присадка '+part.title).replace(/[<>:"/\\|?*]/g,'_')+'.png', png);
    } catch (error) {
      app.toast('Не удалось сохранить PNG: '+error.message);
    } finally { exportBtn.disabled = false; }
  }
  function onProjectChange() {
    if(!writing)sheet.cancelDrag();
    if (app.mode !== 'product' || app.product !== product || product.get(part.id) !== part) close();
    else if (!writing) refresh();
  }
  const close = openModal({ title:'Присадка детали',body,className:'drilling-dialog',
    footer: done=> h('div',{class:'drill-footer'},mirror1,mirror2,grid,btn('Сохранить',()=>{
        if(pendingCoord && !commitCoordinate(pendingCoord.row,pendingCoord.edge,pendingCoord.input))return;
        if(stamp()!==fieldsBefore){
          if(!selectedId){openInspector(true);report('Нажмите «Добавить отверстие» для создания или «Закрыть» для выхода без него.');return;}
          if(!save(true))return;
        }
        done();
      })),
    onClose: () => { openDrill.delete(app);sheet.cancelDrag();for (const event of ['change', 'mode']) app.removeEventListener(event, onProjectChange); } });
  for (const event of ['change', 'mode']) app.addEventListener(event, onProjectChange);
  openDrill.set(app,close);
  const windowFrame=bindWindowFrame(body,view?.frame);
  if(view){sheet.element.scrollLeft=view.left;sheet.element.scrollTop=view.top;}
  sheet.element.focus?.({preventScroll:true});
}
