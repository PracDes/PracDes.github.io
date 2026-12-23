import { SIDES } from './geom.js';

export const drillingSpec = h => ({face:h.face,u:h.u,v:h.v,diameter:h.diameter,depth:h.depth,through:h.through===true});

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const validKey = key => /^[lrbtgf]:[1-9]\d*:\d+:\d+$/.test(key) && key.slice(2).split(':').every(v => Number.isSafeInteger(Number(v)));

export function remapDrilling(raw, mapId) {
  if (!record(raw) || !Array.isArray(raw.manual) || !record(raw.edits) || !positive(raw.next) ||
      raw.groups !== undefined && !record(raw.groups)) return null;
  const manual = [], ids = new Set(), edits = {}, groups = {};
  for (const h of raw.manual) {
    if (!record(h) || !/^m:[1-9]\d*$/.test(h.id) || ids.has(h.id) || !(Number(h.id.slice(2)) < raw.next) ||
        !SIDES.includes(h.face) || ![h.u,h.v,h.depth,h.diameter].every(Number.isFinite) ||
        h.depth<=0 || h.diameter<=0 || typeof h.through !== 'boolean') return null;
    manual.push({...drillingSpec(h),id:h.id});
    ids.add(h.id);
  }
  for (const [key,value] of Object.entries(raw.edits)) {
    const [prefix,id,...fields] = key.split(':');
    if (prefix!=='a' || !positive(Number(id)) || !validKey(fields.join(':'))) return null;
    const owner = mapId(Number(id));
    if (!positive(owner)) return null;
    if (value!==null && (!record(value) || !Object.entries(value).every(([k,v]) =>
      k==='face' ? SIDES.includes(v) : k==='through' ? typeof v==='boolean' :
      ['du','dv'].includes(k) ? Number.isFinite(v) : ['depth','diameter'].includes(k) && Number.isFinite(v) && v>0))) return null;
    edits[['a',owner,...fields].join(':')] = value===null ? null : {...value};
  }
  for (const [key,v] of Object.entries(raw.groups ?? {})) {
    if (!validKey(key) || v!==null && (!record(v) || !['x','y','z'].every(k=>Number.isFinite(v[k])))) return null;
    groups[key] = v===null ? null : {x:v.x,y:v.y,z:v.z};
  }
  return {next:raw.next,manual,edits,...(Object.keys(groups).length ? {groups} : {})};
}
