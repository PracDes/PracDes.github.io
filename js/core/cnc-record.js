// JPY_Kriv is a stream of ten-field records; keep opaque records untouched.
export const JPY_END = Array(10).fill('-9999').join('\\');
export const metres = mm => (mm / 1000).toFixed(8).replace('.', ',');
const num = /^[-+]?\d+(?:[.,]\d+)?$/;
const metric = s => num.test(s) ? Math.round(Number(s.replace(',', '.')) * 1e8) / 1e5 : NaN;
export function cncKind(value) {
  if (['O','U','-'].includes(value)) return 'line';
  if (/^(PZ\d{3}|П(?:4|6|8|1[0-9]|20|12_[34]))$/.test(value)) return 'groove';
  if (/^(?:TL|TR|TT|TB)_[\d]+(?:[.,]\d+)?$/.test(value) && metric(value.slice(3))>0) return 'edge';
  return metric(value)>0 ? 'bore' : '';
}
export function decodeCncFigure(raw,index) {
  const cells=typeof raw==='string' ? raw.split('\\') : [], points=[];
  const closed=cells.length>=10 && cells.slice(-10).join('\\')===JPY_END;
  const length=cells.length-(closed?10:0);
  let supported=length>0 && length%10===0;
  for(let i=0;supported && i<length;i+=10) {
    const row=cells.slice(i,i+10), [x,y,z]=row.slice(0,3).map(metric), kind=row[3], type=cncKind(kind);
    supported=Boolean(type && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) &&
      num.test(row[4]) && ((row[5]==='0' || row[5]==='TL') && row.slice(6,8).every(s=>s==='0') || ['TR','BL','BR'].includes(row[5]) && row.slice(6,8).every(s=>Number.isFinite(metric(s)))) && ['0','1'].includes(row[8]) && row[9]==='0');
    if(supported)points.push({x,y,z,kind,tool:row[4],pocket:row[8]==='1',type,row});
  }
  if(points.length && points.some(p=>p.type==='bore'||p.type==='edge') && points.length!==1)supported=false;
  return {index,raw,closed,supported,points:supported?points:[]};
}

export function setCncAnchor(row,value,w,h) {
  const x=metric(row[0]),y=metric(row[1]);
  if(value==='0'||value==='TL'){row[5]='0';row[6]='0';row[7]='0';}
  else if(['TR','BL','BR'].includes(value)) {
    row[5]=value;row[6]=value==='BL'?row[0]:metres(w-x);row[7]=value==='TR'?row[1]:metres(h-y);
  }
  return row;
}
export function resolveCncRaw(raw,w,h) {
  if(typeof raw!=='string' || !/\\(?:TR|BL|BR)\\/.test(raw))return raw;
  const f=decodeCncFigure(raw);
  if(!f.supported)return raw;
  let changed=false;
  for(const p of f.points) {
    const r=p.row,a=r[5],dx=metric(r[6]),dy=metric(r[7]);
    if((a==='TR'||a==='BR') && Math.abs(w-dx-p.x)>.000005){r[0]=metres(w-dx);changed=true;}
    if((a==='BL'||a==='BR') && Math.abs(h-dy-p.y)>.000005){r[1]=metres(h-dy);changed=true;}
  }
  return changed?[...f.points.map(p=>p.row.join('\\')),...(f.closed?[JPY_END]:[])].join('\\'):raw;
}
