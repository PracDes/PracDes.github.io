import { h } from './dialogs.js';
import { cncExtra, cncCopy } from '../core/cnc-actions.js';
import { cncFigures, cncAdd, cncChange, cncChangePoints } from '../core/cnc-figures.js';

// Form16.FormShow calls ClearEditJPY: the designer's initial circle is NOT selected.
const clipboards=new WeakMap();
const types=['Окружность','Отверстие',...['Лево','Право','Низ','Верх'].map(s=>'Отверстие Торец - '+s),'Паз','Обгонка','Обгонка 2','Точка'];
const depths='Глубина',xAxis='Ось X',yAxis='Ось Y',diameter='Диаметр';
const edge=(horizontal)=>['Ось Z',horizontal?depths:xAxis,horizontal?yAxis:depths,diameter,'Несколько','Отступ'];
const fieldsFor=[[depths,xAxis,yAxis,diameter,'Угол'],[depths,xAxis,yAxis,diameter,'Несколько ОX','Несколько ОY','Отступ'],
  edge(true),edge(true),edge(false),edge(false),[depths,'От - X','От - Y','До - X','До - Y','Ширина','Несколько','Отступ'],
  [depths,'Отступ'],[depths,'Отступ'],[depths,xAxis,yAxis]];
const heights=[224,282,253,253,253,253,311,137,137,195];
const keys=['depth','x','y','d1','d2','d3','d4','d5'];
const editValue=el=>{const s=el.value.trim().replace(',','.');return s===''?0:/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)?Number(s):NaN;};
const position=(el,x,y,w,height)=>{el.setAttribute('style','left:'+x+'px;top:'+y+'px;width:'+w+'px;height:'+height+'px');return el;};
const section=(name,height)=>{const el=h('div',{class:name});el.setAttribute('style','height:'+height+'px');return el;};
const button=(caption,click,props={})=>h('button',{type:'button',onclick:click,...props},caption);
const options=(items)=>items.map(([value,caption])=>h('option',{value:String(value)},caption));
const number=label=>h('input',{type:'text',inputMode:'decimal',ariaLabel:label,autocomplete:'off',spellcheck:false});

export function createCncPanel({app,part,plan,mutate,refresh,redraw,report}) {
  let selected=null, group=[], mouse=false, active=false;
  const actions=new Map(), form=section('cnc-fields',108), offset=section('cnc-offset',33), main=section('cnc-actions',211), extra=section('cnc-extra',861);
  const el=h('aside',{class:'drill-cnc',ariaLabel:'ЧПУ',hidden:true},h('div',{class:'cnc-heading'},'Основное'),form,offset,main,extra);
  const shape=position(h('select',{ariaLabel:'Фигура ЧПУ'},...options(types.map((t,i)=>[i,t]))),24,13,150,23);
  shape.selectedIndex=-1;
  const tools=[5,4,...Array.from({length:95},(_,i)=>6+i)];
  const tool=position(h('select',{ariaLabel:'Фреза'},...options(tools.map(t=>[t,'Фреза '+t+' мм']))),24,44,150,23);
  tool.value='5';let lastTool=tool.value;form.append(shape,tool);
  const fields=keys.map((key,i)=>{
    const label=h('span',{}),input=number(key);
    if(!i){input.placeholder='Насквозь';input.title='Глубина сверления / врезания';}
    const row=position(h('label',{class:'cnc-field'},label,input),0,84+i*29,174,23);
    form.append(row);return {row,label,input};
  });
  const pocket=h('input',{type:'checkbox',ariaLabel:'Выборка фигуры'});
  const pocketLabel=h('label',{class:'cnc-pocket'},pocket,'Выборка фигуры');form.append(pocketLabel);
  const type=()=>shape.value===''?-1:Number(shape.value);
  const spec=()=>{
    const captions=fieldsFor[type()]??[depths];
    return {type:type(),tool:Number(tool.value),pocket:pocket.checked,...Object.fromEntries(keys.map((key,i)=>[key,i<captions.length && fields[i].input.value!==''?editValue(fields[i].input):undefined]))};
  };
  function layout(){
    const t=type(),labels=fieldsFor[t]??[depths];
    form.setAttribute('style','height:'+(heights[t]??108)+'px');
    fields.forEach(({row,label,input},i)=>{row.hidden=i>=labels.length;label.textContent=labels[i]??'';input.ariaLabel='ЧПУ: '+(labels[i]??keys[i]);});
    pocketLabel.hidden=t!==9;
    fields[0].input.title=t>=2&&t<=5?'Если не указано, отверстие располагается посередине':'Глубина сверления / врезания';
  }
  function at(){return selected?cncFigures(part).find(f=>f.index===selected.index):null;}
  function sync(){
    const figures=cncFigures(part),f=selected?figures.find(f=>f.index===selected.index):null,p=f?.points[selected?.point];
    if(!p){selected=null;if(group.length)group=[];}
    offset.hidden=!p||!['-','O'].includes(p.kind);
    for(const {b,needs,available} of actions.values()){
      b.disabled=!available||(needs==='point'&&!p)||(needs==='editable'&&(!p||!f.supported));
      b.title=!available?'Эта операция доступна в основной программе.':b.disabled?'Необходимо выбрать ЧПУ точку / фигуру':'';
    }
    mouseMode.setAttribute('aria-pressed',String(mouse));
  }
  function add(data){
    if(data.type<0){report('Выберите фигуру ЧПУ.');return false;}
    if(Object.values(data).some(n=>typeof n==='number'&&!Number.isFinite(n))){report('Проверьте числовые параметры ЧПУ.');return false;}
    let result=null;
    if(!mutate(()=>{result=cncAdd(part,data);return !!result;})){report('Фигура не добавлена. Проверьте координаты, размеры и параметры.');return false;}
    selected=result.index!=null?result:null;group=[];refresh();sync();return true;
  }
  function change(action,data={},clear=false){
    const oldIndex=selected?.index;
    if(!mutate(()=>cncChange(part,selected,action,data))){report('Операция не выполнена: проверьте выделение и параметры.');return false;}
    if(clear){selected=null;group=[];}
    else if(typeof oldIndex==='string' && typeof selected?.index==='number'){
      const at=selected.index;group=group.map(q=>({...q,index:q.index===oldIndex?at:typeof q.index==='number' && q.index>=at?q.index+1:q.index}));
      selected={...selected};
    }
    refresh();sync();return true;
  }
  function advanced(action,args={},clear=true){
    if(!mutate(()=>cncExtra(part,selected,action,args))){report('Операция не выполнена: проверьте параметры, тип фигуры и выбранную точку.');return;}
    if(clear){selected=null;group=[];}refresh();sync();if(selected)pick(selected,'navigate');
  }
  function changePoints(action,value){
    const remap=mutate(()=>cncChangePoints(part,group.length?group:[selected],action,{[action]:value}));
    if(remap){
      const fix=q=>({...q,index:remap.get(q.index)??q.index});
      selected=fix(selected);group=group.map(fix);refresh();
    }
    if(selected)pick(selected,'navigate');
    return !!remap;
  }
  function moveTo(axis,v,tail=false){
    if(!tail && group.length){pick(selected,'navigate');report('Снимите групповое выделение, чтобы переместить одну точку.');return false;}
    const p=at()?.points[selected?.point];if(!p)return false;
    const ok=tail?change('moveTail',{[axis==='x'?'dx':'dy']:v-p[axis]}):change('changePoint',{[axis]:v});
    if(ok)pick(selected,'navigate');return !!ok;
  }
  function copy(all){const clip=cncCopy(part,selected,all);if(clip){clipboards.set(app,clip);sync();}else report('Не удалось скопировать: проверьте тип фигуры и выделение.');}
  function convert(all){const value=(i,def)=>fields[i].input.value===''?def:editValue(fields[i].input);
    advanced(all?'convertAll':'convert',{diameter:value(3,5),depth:value(0,5)});
  }
  function action(parent,name,caption,run,needs,x,y,w,height=25,more={}){
    const b=position(button(caption,()=>{if(run)run();},more),x,y,w,height);
    parent.append(b);actions.set(name,{b,needs,available:!!run});return b;
  }
  function toggleMore(){extra.hidden=!extra.hidden;more.textContent=extra.hidden?'Показать доп. действия':'Скрыть доп. действия';more.setAttribute('aria-expanded',String(!extra.hidden));}
  action(main,'add','Добавить',()=>add(spec()),'',24,11,150);
  action(main,'end','Завершить фигуру',()=>change('end',{},true),'',24,63,150);
  const mouseMode=action(main,'mouse','Режим установки ЧПУ точек мышью',()=>{mouse=!mouse;sync();redraw();},'',24,94,150,47,{class:'cnc-mouse'});
  action(main,'delete','Удалить',()=>change('deletePoint',{},true),'editable',24,147,150);
  const more=button('Показать доп. действия',toggleMore,{class:'cnc-more'});more.setAttribute('aria-expanded','false');main.append(more);
  extra.hidden=true;
  const header=(caption,y)=>extra.append(position(button(caption,toggleMore,{class:'cnc-group-title'}),6,y,172,15));
  function pair(caption,y,act,needs='editable',angle=false){
    header(caption,y);const vals=[];
    for(const [text,x] of (angle?[['В градусах',87]]:[['X',24],['Y',87]])){
      const n=number(caption+': '+text);n.value='0';vals.push(n);
      extra.append(position(h('label',{class:'cnc-mini'},h('span',{},text),n),x,y+24,38,23));
    }
    action(extra,caption,'ОК',act?()=>{const ns=vals.map(editValue);if(!ns.every(Number.isFinite)){report('Введите числовые параметры.');return;}act(...ns);}:null,needs,caption==='Добавить точку ЧПУ'?136:140,y+23,38,25,{ariaLabel:caption+': ОК'});
  }
  pair('Добавить точку ЧПУ',17,(x,y)=>add({...spec(),type:9,x,y}),'');
  header('Удалить',88);
  action(extra,'deletePoint','Точку ЧПУ',()=>change('deletePoint',{},true),'editable',6,111,172);
  action(extra,'deletePoints','Несколько точек ЧПУ',()=>{const v=globalThis.prompt?.('Укажите количество','1');if(v!=null)advanced('removePoints',{count:Number(v)});},'editable',6,142,172);
  action(extra,'deleteFigure','Фигуру',()=>change('deleteFigure',{},true),'editable',6,173,172);
  action(extra,'deleteAll','Все фигуры',()=>advanced('deleteAll'),'any',6,204,172);
  header('Копировать / Вставить',256);
  action(extra,'copy','Копировать фигуру',()=>copy(false),'point',6,279,172);
  action(extra,'copyAll','Копировать все фигуры',()=>copy(true),'any',6,310,172);
  action(extra,'paste','Вставить скопированное',()=>{if(!clipboards.has(app)){report('Сначала скопируйте точки ЧПУ.');return;}if(!cncFigures(part).length||globalThis.confirm?.('У данной детали уже есть точки разрезания. Добавить скопированные точки разрезания к уже имеющимся?'))advanced('paste',{clip:clipboards.get(app)});},'',6,341,172);
  header('Разное',395);
  for(const [i,title] of ['Разрезать','Разрезать без инверсии','Склеить с пред. фигурой'].entries())
    action(extra,title,title,()=>advanced(['splitReverse','split','join'][i]),'editable',6,418+i*31,172);
  pair('Переместить фигуру на',531,(x,y)=>change('moveFigure',{dx:x,dy:y}));
  pair('Переместить все фигуры на',602,(x,y)=>advanced('moveAll',{dx:x,dy:y}),'any');
  pair('Повернуть фигуру на угол',674,angle=>advanced('rotate',{angle},false),'editable',true);
  header('Преобразовать',757);
  action(extra,'convert','Фигуру в отверстие',()=>convert(false),'',6,778,172);
  action(extra,'convertAll','Все фигуры в отверстия',()=>convert(true),'any',6,809,172);
  offset.append(position(h('span',{},'Смещен. фрезы'),24,4,92,25));
  action(offset,'left','<',()=>advanced('offset',{side:-1,tool:Number(tool.value)},false),'editable',115,4,27,25,{ariaLabel:'Смещение фрезы влево'});
  action(offset,'right','>',()=>advanced('offset',{side:1,tool:Number(tool.value)},false),'editable',147,4,27,25,{ariaLabel:'Смещение фрезы вправо'});
  shape.addEventListener('change',layout);
  for(const [i,key] of ['depth','x','y','diameter'].entries())fields[i].input.addEventListener('keydown',e=>{
    if(e.key!=='Enter'||!selected || (key==='diameter' && (type()<1 || type()>5)))return;
    e.preventDefault();e.stopPropagation();
    let v=editValue(fields[i].input);if(!Number.isFinite(v)){report('Введите число.');return;}
    if(key==='x'&&type()===3)v=plan.width-v;if(key==='y'&&type()===4)v=plan.height-v;
    if(key==='depth'||key==='diameter')changePoints(key,v);else moveTo(key,v);
  });
  tool.addEventListener('change',()=>{
    const p=at()?.points[selected?.point];
    if(!p||Number(tool.value)===Number(String(p.tool).replace(',','.'))){lastTool=tool.value;return;}
    if(group.length){tool.value=lastTool;report('Снимите групповое выделение, чтобы изменить фрезу.');return;}
    if(globalThis.confirm?.('Изменить фрезу на "Фреза '+tool.value+' мм" ?')&&change('changeFigure',{tool:Number(tool.value)})){
      lastTool=tool.value;tool.title='';
    }else tool.value=lastTool;
  });
  pocket.addEventListener('change',()=>{if(selected)change('changeFigure',{pocket:pocket.checked});});
  function pick(id,mode='replace'){
    if(mode==='add' && id){
      if(!group.some(q=>q.index===id.index && q.point===id.point))group=[...group,{...id}];
      id=selected??id;
    }else if(mode!=='navigate' && group.length)group=[];
    selected=id;const fig=at(),p=fig?.points[id?.point];
    if(!p){if(!mouse){shape.value='';fields.forEach(({input})=>{input.value='';});pocket.checked=false;layout();}sync();redraw();return;}
    const kind=p.kind,tip=/^(?:(TL|TR|TB|TT)_)?(\d+(?:[.,]\d+)?)$/.exec(kind);
    let xy={x:p.x,y:p.y},t=['-','O'].includes(kind)?9:-1;
    if(tip){t=tip[1]?['TL','TR','TB','TT'].indexOf(tip[1])+2:1;
      if(t===3)xy.x=plan.width-p.x;if(t===4)xy.y=plan.height-p.y;
      fields[3].input.value=String(Number(tip[2].replace(',','.'))*1000);}
    else if(kind.startsWith('PZ')){
      t=6;fields[5].input.value=String(Number(kind.slice(2,5))/10);
      const end=[fig.points[id.point-1],fig.points[id.point+1]].find(q=>q?.kind===kind);
      fields[3].input.value=end?String(end.x):'';fields[4].input.value=end?String(end.y):'';
    }
    shape.value=t<0?'':String(t);layout();
    const stored=Number(String(p.tool).replace(',','.'));
    if(tools.includes(stored)){tool.value=String(stored);lastTool=tool.value;tool.title='';}
    else tool.title='Фреза выбранной фигуры: '+p.tool+' мм';
    pocket.checked=p.pocket;
    for(const [i,v] of [p.z,xy.x,xy.y].entries())fields[i].input.value=!i&&!v?'':String(Math.round(v*1e5)/1e5);
    sync();redraw();
  }
  layout();sync();
  return {element:el,pick,sync,moveTo,
    movePoint(id,xy){
      if(selected?.index!==id.index || selected.point!==id.point || group.length)return false;
      const p=at()?.points[id.point];
      if(!p || (p.x===xy.x && p.y===xy.y) || !change('changePoint',xy))return false;
      pick(selected,'navigate');return true;
    },
    anchor(s){const anchor=at()?.points[selected?.point]?.row[5];if(anchor && (anchor==='0'?'TL':anchor)!==s)change('anchor',{anchor:s});},
    get current(){return at()?.points[selected?.point]??null;},
    setOpen(show){active=show;el.hidden=!show;sync();},
    get state(){return {cncOpen:active,cncSelected:selected,cncGroup:group,cncMouseMode:active&&mouse};},
    point(p){if(!p)return;if(mouse)add({...spec(),type:9,x:p.x,y:p.y});else {selected=null;sync();redraw();}}};
}
