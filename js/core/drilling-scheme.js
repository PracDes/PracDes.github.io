import { AXIS_SIDES, SIDE_AXIS } from './geom.js';

const axes = ['x', 'y', 'z'];
const low = axis => AXIS_SIDES[axis][0];

export function num(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(',', '.');
  if (s === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const schemeCache = new WeakMap();

export function parseScheme(text, kod) {
  const ids = new Set();
  return String(text ?? '').split('|').filter(Boolean).map(line => {
    const cols = line.split('\\');
    const value = i => {
      if (i>=cols.length) return 0;
      const n = num(cols[i]);
      if (!Number.isFinite(n)) throw new Error('Схема крепежа '+kod+', поле '+(i+1)+' не является числом');
      return n;
    };
    const id=value(0), type=value(1), parent=value(2);
    if (!Number.isSafeInteger(id) || id<=0 || ids.has(id) || ![5,6].includes(type) || type===6 && !ids.has(parent))
      throw new Error('Неверная связь компонентов схемы крепежа '+kod);
    ids.add(id);
    const bore = start => ({diameter:value(start),depth:value(start+1),datum:value(start+2)});
    return {
      id,root:type===5,parent,
      size:[3,4,5].map(value), offsets:[6,8,10].map(i=>[value(i),value(i+1)]),
      minStart:value(12), minEnd:value(13), mode:value(15), operation:value(17), placement:value(18),
      pitch:value(19), alignment:value(20), article:cols[21]==='0'?'':(cols[21]??''), own:bore(22), adjacent:bore(25),
    };
  });
}

export function scheme(db,kod) {
  let records = schemeCache.get(db);
  if (!records) schemeCache.set(db, records = new Map());
  if (!records.has(kod)) records.set(kod,parseScheme(db.drilling?.[kod],kod));
  return records.get(kod);
}

export function frame(part, side, row, suspended=false) {
  const n = SIDE_AXIS[side], group = part.group, box = part.box;
  let a = n === 'x' ? group === 0 || group === -1 ? 'z' : 'y'
    : n === 'y' ? group === 0 || group === -1 ? 'z' : 'x'
    : (group === 2 || group === 0 && (box.sy >= box.sx || row.operation === 70) && part.kind !== 1018)
      && ![2,3,5].includes(row.alignment) ? 'x' : 'y';
  const b = axes.find(k => k !== n && k !== a);
  const reverseA = part.data?.krPol===1 || part.role==='PL' && a==='x'
    || suspended && part.role==='PB' && n==='x' && a==='y';
  return { axes:[n,a,b], sign:[side === low(n) ? 1 : -1, reverseA ? -1 : 1, 1] };
}

function repeatCenters(r, part, fr) {
  const a = fr.axes[2], L = part.box.size(a), pitch = r.pitch;
  if (pitch <= 0) return [null];
  if (pitch > 10000) {
    const count = Math.round(pitch - 10000);
    if (count < 2 || count > 1000 || L <= 200) return [L/2];
    return Array.from({length:count}, (_,i) => 100 + i * (L-200)/(count-1));
  }
  const step = pitch * 1000;
  let spans = Math.floor(L / step + 1e-8) - (r.alignment === 1 ? 1 : 0);
  const min = r.alignment === 1 ? 150 : 70;
  if (spans <= 0) spans = L > min ? 1 : 0;
  if (spans > 1000) return [];
  if (spans === 0) return [L/2];
  return Array.from({length:spans+1}, (_,i) => step > L ? i ? L : 0 : (L-spans*step)/2+i*step);
}

export function groupInstances(r,owner,side,kod,fr) {
  return repeatCenters(r,owner,fr).map((center,idx)=>({center,idx,groupKey:[side,kod,r.id,idx].join(':')}));
}

export function drillingGroupCounts(db,owner,side) {
  const kod=owner.krep[side];
  let total=0, active=0;
  for(const row of scheme(db,kod)) if(row.root && row.placement>-3) {
    for(const {groupKey} of groupInstances(row,owner,side,kod,frame(owner,side,row))) {
      total++;
      if(owner.data.drilling?.groups?.[groupKey]!==null) active++;
    }
  }
  return {total,active};
}
