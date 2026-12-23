import { AXIS_SIDES, EPS, OPPOSITE, SIDE_AXIS, SIDE_NB, SIDES } from './geom.js';
import { isPanel, KIND } from './model.js';

function singleRow(db, row) {
  return row.razdel === 'Двойное' && db.get(row.link1) || row;
}

function doubleRow(db, product, row) {
  const alternate = db.get(row.krom1);
  if (!alternate || alternate.razdel !== 'Двойное' || alternate.kod === row.kod) return null;
  if (product.tip === 'Встроенный шкаф' && (row.kod >= 2608 && row.kod <= 2617 || row.kod >= 49000 && row.kod <= 49009)) return null;
  return alternate;
}

export function resolveMounts(db, product) {
  const mounts = [], joints = new Map();
  for (const owner of product.realParts()) {
    for (const side of SIDES) {
      if (!owner.mount[side] || !owner.krep[side]) continue;
      const original = db.get(owner.krep[side]);
      if (!original) continue;
      const mount = { owner, side, row: original, total:0, active:0, support: product.get(owner.nb[SIDE_NB[side]]) };
      mounts.push(mount);
      if (!isPanel(owner) || owner.kind === KIND.ZAD || owner.parent || owner.excluded || owner.casper) continue;
      const axis = SIDE_AXIS[side], support = mount.support;
      mount.row = singleRow(db, original);
      const alternate = doubleRow(db, product, mount.row);
      if (!alternate || !support || !isPanel(support) || support.excluded || support.casper ||
          support.thickAxis !== axis || support.thickness >= 17 || Math.abs(owner.box[side] - support.box[OPPOSITE[side]]) > EPS) continue;
      const key = [support.id, mount.row.kod, owner.thickAxis].join(':');
      if (!joints.has(key)) joints.set(key, []);
      joints.get(key).push(mount);
    }
  }
  for (const peers of joints.values()) {
    for (const first of peers) {
      const axis = SIDE_AXIS[first.side];
      if (first.side !== AXIS_SIDES[axis][0]) continue;
      const other = peers.find(m => m.side === OPPOSITE[first.side] && !m.mate &&
        Object.keys(AXIS_SIDES).every(a => a === axis || first.owner.box.overlaps(m.owner.box, a)));
      if (!other) continue;
      const row = doubleRow(db, product, first.row);
      first.row = other.row = row;
      first.mate = other.owner;
      other.mate = first.owner;
      other.reverse = true;
    }
  }
  return mounts;
}

export function pruneDetachedDrilling(db, product) {
  if (![...product.realParts()].some(p => p.data.drilling)) return;
  const mounted = new Map(resolveMounts(db, product).map(m => [m.owner.id + ':' + m.side, m.row.kod]));
  for (const part of product.realParts()) {
    const groups = part.data.drilling?.groups;
    for (const key of Object.keys(groups ?? {})) {
      const [side,kod] = key.split(':');
      if (mounted.get(part.id + ':' + side) !== Number(kod)) delete groups[key];
    }
    const edits = part.data.drilling?.edits;
    if (!edits) continue;
    for (const key of Object.keys(edits)) {
      const [,id,side,kod] = key.split(':');
      if (mounted.get(id + ':' + side) !== Number(kod)) delete edits[key];
    }
  }
}
