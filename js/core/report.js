import { AXIS_SIDES, SIDES, edgeSides } from './geom.js';
import { KIND } from './model.js';
import { DRAWER_KINDS } from './drawers.js';
import { grossSize, netSize, partCost, edgeList, priceUnit, itemCost } from './price.js';
import { resolveSostav, kitCost, krepCount } from './krep.js';

import { drillingPlan } from './drilling.js';

const REPORT_NO = 2;

const fmt = (v, digits) => v.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
export const money = (v) => fmt(v, 2);
const qty3 = (v) => fmt(v, 3);
const size = (v) => String(Math.round(v * 10) / 10).replace('.', ',');

function inReport(row) {
  const flags = row?.reports ?? '';
  return flags.length < REPORT_NO || flags[REPORT_NO - 1] === '1';
}

function uniqueJoin(values) {
  return [...new Set(values.filter(Boolean))].join(', ');
}

const REPORT_EDGES = { 0: ['l', 'r', 't', 'b'], 1: ['f', 'g', 'l', 'r'], 2: ['f', 'g', 't', 'b'] };

function detailOperations(db, part, edges) {
  const bySide = new Map(edges.map((edge) => [edge.side, edge]));
  return (REPORT_EDGES[part.group] ?? []).map((side) => {
    const edge = bySide.get(side);
    const thickness = part.kr[side];
    const band = edge && `${size(thickness)} мм ${thickness > 1.1 ? 'V' : thickness < 0.6 ? 'L' : 'E'}-${edge.row.color ?? ''}`;
    const fitting = part.mount[side] && db.get(part.krep[side]);
    const cut = /^(Паз|Четверть)$/.test(fitting?.art ?? '') && fitting.name;
    return [band, cut].filter(Boolean).join(' / ');
  });
}

function fittingLength(part) {
  const axis = part.data.lengthAxis;
  if (!axis) return 0;
  const [lo, hi] = AXIS_SIDES[axis];
  return Math.max(0, part.box.size(axis) + part.ftex[lo] + part.ftex[hi] - part.kr[lo] - part.kr[hi]);
}

function hardwareDetail(db, product, part, row, length, memberLength = () => length) {
  const parts = [];
  const add = (code, count, size) => {
    const member = db.get(code);
    parts.push({ row: member, count, length: size, cost: itemCost(db, member, size) * count });
  };
  if (row.unit !== 'шт.') for (const [code, times] of resolveSostav(db, product, part, row)) {
    add(code, (db.get(code).qty ?? 1) * times, length);
  }
  for (const [code, times] of db.komplekt(row)) add(code, times, memberLength(db.get(code)));
  return { parts, total: itemCost(db, { ...row, sostav: '' }, length) + parts.reduce((sum, sub) => sum + sub.cost, 0) };
}

function profileLight(db, product, part, row, length) {
  if (!part.data.lengthAxis || row.inf !== 'Со светодиодной лентой') return null;
  const kit = db.get(9627);
  if (!kit) return null;
  const lengthWithoutJoint = AXIS_SIDES[part.data.lengthAxis].reduce((value, side) =>
    value - (part.krep[side] === 2499 ? part.ftex[side] : 0), length);
  if (lengthWithoutJoint <= 0) return null;
  const detail = hardwareDetail(db, product, part, kit, lengthWithoutJoint,
    (member) => member.kod === 31933 ? 1000 : lengthWithoutJoint + (member.lMinH ?? 0));
  return { row: kit, length: lengthWithoutJoint, ...detail };
}

export function fittingCost(db, product, part) {
  const row = db.get(part.kod);
  if (!row) return 0;
  const length = fittingLength(part);
  return hardwareDetail(db, product, part, row, length).total + (profileLight(db, product, part, row, length)?.total ?? 0);
}

function detailName(part, row) {
  if (part.kind === KIND.ROD || part.kind === KIND.RAIL) return `Вешалка (${row.name})`;
  return part.data.fitting ? row.name : part.title || row.name;
}

function detailKey(part, gross, name, holes = []) {
  const pattern = holes.map(h => [h.face,h.u,h.v,h.diameter,h.depth,h.through,h.reason].join(':')).sort().join(';');
  const edges = edgeSides(part.group).map((s) => `${part.kr[s] > 0 ? part.edgeKod[s] : 0}`).join('.');
  const length = part.data.lengthAxis ? size(fittingLength(part)) : '';
  return [part.kod, name, part.group, size(gross.a), size(gross.b), length, edges, pattern,
    SIDES.map((s) => `${part.ftex[s]}:${part.mount[s] ? part.krep[s] : 0}`).join('.')].join('|');
}

function collectDetails(db, product, drillMap) {
  const groups = new Map();
  for (const part of product.realParts()) {
    const row = db.get(part.kod);
    if (!row || part.excluded || (part.hidden && !DRAWER_KINDS.has(part.kind))) continue;
    if (!inReport(row)) continue;
    const gross = grossSize(part);
    const name = detailName(part, row);
    const key = detailKey(part, gross, name, drillMap.get(part.id));
    let g = groups.get(key);
    if (!g) { g = { part, row, name, gross, count: 0, ids: [] }; groups.set(key, g); }
    g.ids.push(part.id);
    g.count += part.qty * product.count;
  }
  return [...groups.values()];
}

function collectKrep(db, product, mounts) {
  const groups = new Map();
  for (const mount of mounts) {
    const {owner: part, side, row} = mount;
    if (part.excluded) continue;
    const sostav = resolveSostav(db, product, part, row);
    const key = [row.kod, [...sostav].map(([k, n]) => `${k}x${n}`).join(',')].join('|');
    let g = groups.get(key);
    if (!g) { g = { row, part, sostav, count: 0 }; groups.set(key, g); }
    g.count += krepCount(db, part, side, mount) * part.qty * product.count;
  }
  return [...groups.values()].filter((g) => g.count > 0);
}

export function productReport(db, product, prefix) {
  const rows = [];
  let total = 0;
  let pos = 0;
  const addMembers = (num, members, qty) => {
    let m = 0;
    for (const sub of members) {
      if (!inReport(sub.row)) continue;
      const { row, length } = sub;
      const n = sub.count * qty;
      const metric = row.unit === 'м';
      rows.push({ type: 'sub', cells: [`${num}.${++m}`, row.name, row.art ?? '', metric ? size(length) : '', '',
        row.color ?? '', row.unit ?? 'шт.', metric ? qty3(n * length / 1000) : String(n), money(sub.cost * qty)] });
    }
  };
  const { holes: drillMap, mounts } = drillingPlan(db, product,{includeConflicts:true});
  const drilling = [], drillingConflicts=[], positions = new Map();
  for (const d of collectDetails(db, product, drillMap)) {
    pos += 1;
    const num = prefix + pos;
    for (const id of d.ids) positions.set(id, num);
    const hardware = d.part.data.fitting || d.part.kind >= 1000 || d.part.kind === KIND.GUIDE || DRAWER_KINDS.has(d.part.kind);
    const length = d.part.data.fitting ? fittingLength(d.part) : Math.max(d.part.box.sx, d.part.box.sy, d.part.box.sz);
    const detail = hardware ? hardwareDetail(db, product, d.part, d.row, d.part.data.fitting ? length : 0, () => length) : null;
    const cost = detail ? { total: detail.total, edges: 0 } : partCost(db, d.part);
    const sum = cost.total * d.count;
    total += sum;
    const sized = d.row.unit !== 'шт.' && !hardware;
    const edges = hardware ? [] : edgeList(db, d.part);
    const dims = sized ? [size(d.gross.a), size(d.gross.b)]
      : d.part.data.lengthAxis ? [size(length), '']
      : DRAWER_KINDS.has(d.part.kind) ? [size(d.part.box.sx), size(d.part.box.sz)] : ['', ''];
    rows.push({
      type: 'row', operations: hardware ? [] : detailOperations(db, d.part, edges),
      cells: [num, d.name, d.row.art ?? '', ...dims, d.row.color ?? '',
        hardware ? d.row.unit ?? 'шт.' : 'шт.', d.row.unit === 'м' && d.part.data.fitting ? qty3(d.count * length / 1000) : String(d.count), money(sum)],
    });
    if (hardware) {
      addMembers(num, detail.parts, d.count);
      const light = d.part.data.fitting && profileLight(db, product, d.part, d.row, length);
      if (light) {
        const lightNum = prefix + ++pos;
        const lightSum = light.total * d.count;
        total += lightSum;
        rows.push({ type: 'row', cells: [lightNum, light.row.name, light.row.art ?? '', size(light.length), '',
          light.row.color ?? '', light.row.unit, String(d.count), money(lightSum)] });
        addMembers(lightNum, light.parts, d.count);
      }
      continue;
    }
    const edgeSum = cost.edges * d.count;
    if (edges.length && edgeSum > 0) {
      rows.push({
        type: 'sub', cells: [num + '.0', uniqueJoin(edges.map((e) => e.row.name)), uniqueJoin(edges.map((e) => e.row.art)), '', '',
          uniqueJoin(edges.map((e) => e.row.color)), 'м', qty3(edges.reduce((s, e) => s + e.length, 0) * d.count), money(edgeSum)],
      });
    }
    if (priceUnit(d.part, d.row) === 'м2') {
      const net = netSize(d.part);
      const matSum = sum - edgeSum;
      if (matSum > 0.005) {
        rows.push({
          type: 'sub', cells: [num + '.1', d.part.title || d.row.name, d.row.art ?? '', '', '', d.row.color ?? '', 'м2',
            qty3(d.count * (net.a / 1000) * (net.b / 1000)), money(matSum)],
        });
      }
    }
  }
  for (const k of collectKrep(db, product, mounts)) {
    const main = inReport(k.row);
    let num = '';
    if (main) {
      pos += 1;
      num = prefix + pos;
      const sum = kitCost(db, product, k.part, k.row) * k.count;
      total += sum;
      rows.push({
        type: 'row', cells: [num, k.row.name, k.row.art ?? '', k.row.w != null ? size(k.row.w) : '', k.row.h != null ? size(k.row.h) : '', k.row.color ?? '',
          k.row.unit ?? '', String(k.count), money(sum)],
      });
    }
    let m = 0;
    for (const [code, times] of k.sostav) {
      const sub = db.get(code);
      const n = (Number.isInteger(sub.qty) ? sub.qty : 1) * times * k.count;
      const sum = itemCost(db, sub) * n;
      m += 1;
      if (main) {
        rows.push({ type: 'sub', cells: [`${num}.${m}`, sub.name, sub.art ?? '', '', '', sub.color ?? '', 'шт.', String(n), money(sum)] });
      } else {
        pos += 1;
        total += sum;
        rows.push({ type: 'row', cells: [prefix + pos, sub.name, sub.art ?? '', '', '', sub.color ?? '', 'шт.', String(n), money(sum)] });
      }
    }
  }
  for (const [partId, holes] of drillMap) {
    const p = product.get(partId);
    for (const h of holes) (h.reason ? drillingConflicts : drilling).push({ ...h, partId, position: positions.get(partId), title: p.title || p.name, qty: p.qty * product.count });
  }
  const machining = new Map();
  for (const hole of drilling) {
    if (!hole.manual) continue;
    const d = hole.diameter;
    const kod = d <= 10 ? 2261 : d <= 20 ? 2262 : d < 35 ? 2263 : d === 35 ? 2264 : d <= 60 ? 2265 : 2266;
    machining.set(kod, (machining.get(kod) ?? 0) + hole.qty);
  }
  for (const [kod, count] of machining) {
    const row = db.get(kod);
    if (!row || !inReport(row)) continue;
    const cost = Number(row.price ?? 0) * count;
    total += cost;
    rows.push({ type: 'row', cells: [prefix + ++pos, row.name, row.art ?? '', '', '', '', row.unit || 'шт.', String(count), money(cost)] });
  }
  return { rows, total, drilling, drillingConflicts };
}

export function projectReport(db, project) {
  const many = project.products.length > 1;
  const blocks = [];
  let grand = 0;
  for (const product of project.products) {
    const r = productReport(db, product, many ? `${product.num}-` : '');
    grand += r.total;
    blocks.push({ product, ...r });
  }
  return { blocks, total: grand };
}

export function projectTotal(db, project) {
  return projectReport(db, project).total;
}
