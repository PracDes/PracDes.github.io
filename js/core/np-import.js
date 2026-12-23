import { unzipSync } from 'fflate';
import { Box, EPS, SIDE_NB, SIDES, sideMap } from './geom.js';
import { KIND, PANEL_KINDS, POSTS, Part, Project, isHinge, isPanel, linkParts } from './model.js';
import { SLOTS, defaultForm, normalizeAngle, productExtents } from './product.js';
import { KREP_CHETVERT, KREP_PAZ, KREP_ZAD_MINIFIX, refresh } from './build.js';
import { DRAWER_KINDS, restoreDrawerFrame } from './drawers.js';
import { FITTING_KINDS } from './fittings.js';
import { opora, findNeighbors } from './opora.js';
import { ROOM_WALLS, SILL_TITLE, isRoomLamp } from './room.js';
import { parseContract } from './contract.js';
import { SIDE_KEY, decodeText, fromTColor, readPart, readProduct, splitLines } from './np-format.js';

import { readNativeDrilling } from './np-drilling.js';
import { remapDrilling } from './drilling-state.js';

const MM = 1000;
const ROOM_WALL_COUNT = 6;
const SERVICE = new Set([39, 66, 300, KIND.DOOR_SET]);
const ROOM_KINDS = new Set([KIND.ROOM_ELEMENT, ...PANEL_KINDS]);
const DOOR_KINDS = new Set([KIND.ZAD, KIND.HANDLE, KIND.HINGE_IN, KIND.HINGE_ON, KIND.HINGE_HALF]);
const PART_KINDS = new Set([...PANEL_KINDS, ...FITTING_KINDS, ...DRAWER_KINDS, KIND.HANDLE, KIND.GUIDE, KIND.HINGE_IN,
  KIND.HINGE_ON, KIND.HINGE_HALF, KIND.DOOR_ZONE, KIND.HARDWARE]);
const LENGTH_AXIS = { [KIND.ROD]: 'x', [KIND.RAIL]: 'x', [KIND.TUBE_POST]: 'y', [KIND.COLUMN]: 'y', [KIND.WALL_TUBE]: 'z', [KIND.WALL_COLUMN]: 'z' };
const BACK_TYPES = { [KREP_PAZ]: 0, [KREP_CHETVERT]: 1, [KREP_ZAD_MINIFIX]: 3 };
const SERVICE_TITLES = new Set(['Системная передняя планка', 'Системная деталь левой направляющей', 'Системная деталь правой направляющей']);

export class NpImportError extends Error {}

const mm = (value) => Math.round(value * MM * 100) / 100;

function archiveFiles(bytes) {
  let entries;
  try { entries = unzipSync(bytes); } catch { throw new NpImportError('Файл не является архивом проекта НП'); }
  const names = Object.keys(entries);
  const anchor = names.find((name) => /(^|\/)Проект(_0)?\.npd$/.test(name));
  if (!anchor) throw new NpImportError('В архиве нет файлов проекта НП (Проект_0.npd)');
  const dir = anchor.slice(0, anchor.lastIndexOf('/') + 1);
  return (name) => entries[dir + name] ? splitLines(decodeText(entries[dir + name])) : null;
}

function readRecords(file) {
  const products = new Map();
  const parts = [];
  const add = (lines) => { for (const line of lines ?? []) if (line && line !== '-') parts.push(readPart(line)); };
  for (let i = 0; i <= 100; i++) {
    const lines = file(`Проект_${i}.npd`);
    if (!lines?.[0]) continue;
    products.set(i, readProduct(lines[0]));
    add(file(`Проект_${i}.npp`));
  }
  if (!products.size) {
    (file('Проект.npd') ?? []).forEach((line, i) => { if (line && line !== '-') products.set(i, readProduct(line)); });
    add(file('Проект.npp'));
  }
  if (!products.has(0)) throw new NpImportError('В проекте нет комнаты');
  return { products, parts };
}

function boxOf(rec, origin) {
  const [cx, cy, cz] = ['x', 'y', 'z'].map((axis) => (rec.num(`Position.${axis}`) - origin[axis]) * MM);
  const [sx, sy, sz] = ['x', 'y', 'z'].map((axis) => rec.num(`Scale.${axis}`) * MM);
  const r = (v) => Math.round(v * 100) / 100;
  return new Box(r(cx - sx / 2), r(cx + sx / 2), r(cy - sy / 2), r(cy + sy / 2), r(cz - sz / 2), r(cz + sz / 2));
}

const limits = (rec, prefix) => ({ x: mm(rec.num(prefix + 'W')), y: mm(rec.num(prefix + 'H')), z: mm(rec.num(prefix + 'G')) });

function partInit(db, rec, origin) {
  const kind = rec.int('ID');
  const kod = Math.max(0, rec.int('Kod'));
  const krep = sideMap(() => 0);
  const mount = sideMap(() => false);
  const grab = sideMap(() => -1);
  const prip = {};
  const ftex = sideMap(() => 0);
  const edge = sideMap(() => 0);
  for (const side of SIDES) {
    const S = SIDE_KEY[side];
    mount[side] = rec.bool(`Mount${S}`);
    krep[side] = Math.max(0, rec.int(`GM${S}`));
    const g = rec.num(`Grab${S}`);
    grab[side] = g === -1 ? -1 : mm(g);
    if (rec.num(`Prip${S}`)) prip[side] = mm(rec.num(`Prip${S}`));
    ftex[side] = mm(rec.num(`FTex${S}`));
    const kromka = rec.int(`${S}Kromka`);
    edge[side] = rec.num(`Kr${S}`) > 0 && kromka > 0 ? kromka : -2;
  }
  return {
    kind, group: rec.int('Group'), kod, name: rec.text('NameText'), title: rec.text('OtchetName'), tag: rec.text('TagText'),
    color: db.get(kod)?.color ?? rec.text('BDColor'), box: boxOf(rec, origin), mount, krep, grab, ftex, edge,
    edgeForce: sideMap((side) => edge[side] > 0), min: limits(rec, 'Min'), max: limits(rec, 'Max'),
    casper: rec.int('Casper') < 0 && !isHinge({ kind }), hidden: rec.bool('Hide'), qty: Math.max(1, rec.int('Kol_vo')),
    excluded: rec.int('NoOtchet') === 1, data: { ...(rec.bool('NoKrat') ? {noKrat:true} : {}), ...(rec.bool('KrepClr_Rev') ? {reverseDrillColors:true} : {}), ...(rec.int('KrPol') === 1 ? { krPol: 1 } : {}), ...(Object.keys(prip).length ? {prip} : {}) },
  };
}

class ProductImport {
  constructor(db, project, k, records) {
    Object.assign(this, { db, project, k, records });
    this.skipped = 0;
    const W = mm(k.num('W'));
    const H = mm(k.num('H'));
    const G = mm(k.num('G'));
    const angle = normalizeAngle(-k.num('TurnAngle'));
    const extents = productExtents({ W, G, H, angle });
    const product = project.addProduct({
      title: k.text('Title'), tip: k.text('Tip'), podTip: k.text('PodTip'), vTip: k.text('vTip'), W, H, G, angle,
      x: mm(k.num('Position.x')) - extents.x / 2, y: mm(k.num('Y') + k.num('Position.y')), z: mm(k.num('Position.z')) - extents.z / 2,
      count: Math.max(1, k.int('KlonCount')), krepKor: k.text('KrepKor'), krepNap: k.text('KrepNap'), zag1: k.int('Zag1'),
      zag2: k.int('Zag2'), krepCr1: k.text('KrepCr1'), krepCr2: k.text('KrepCr2'), nachColor: k.text('NachColor'), firma: k.text('Firma'),
      kromkaNap: k.int('KromkaNap'), krColor: k.text('KrColor'), useKromE: k.bool('UseKromE'), podvesnoi: k.bool('Podvesnoi'),
      through: k.bool('Skvoz'), hard: k.bool('Hard'), titleGroup: k.text('TitleGroup'), positionGroup: k.text('PosGroup'),
      cutNote: k.text('KrojDN'),
    });
    this.product = product;
    this.origin = { x: k.num('X'), y: k.num('Y'), z: k.num('Z') - k.num('G') };
    this.byNum = new Map(records.map((rec) => [rec.int('CountNum'), rec]));
    this.ids = new Map();
    this.build();
  }

  add(rec, extra = {}) {
    const init = partInit(this.db, rec, this.origin);
    const part = new Part({ ...init, ...extra, data: { ...init.data, ...extra.data }, id: this.project.newId() });
    this.product.parts.set(part.id, part);
    this.ids.set(rec.int('CountNum'), part.id);
    return part;
  }

  attach(parent, child) {
    child.parent = parent.id;
    parent.children.push(child.id);
  }

  build() {
    const { records } = this;
    const own = new Map();
    const roots = records.filter((rec) => rec.int('Roditel') === rec.int('CountNum') || rec.int('Roditel') < 0);
    for (const rec of records) {
      const owner = rec.int('Roditel');
      if (owner >= 0 && owner !== rec.int('CountNum')) (own.get(owner) ?? own.set(owner, []).get(owner)).push(rec);
    }
    for (const rec of roots) {
      const kind = rec.int('ID');
      if (kind < 6 || SERVICE.has(kind) || SERVICE_TITLES.has(rec.text('OtchetName'))) continue;
      const kids = own.get(rec.int('CountNum')) ?? [];
      if (!PART_KINDS.has(kind) || (kind === KIND.HARDWARE && kids.length)) { this.skip(rec, kids); continue; }
      if (DRAWER_KINDS.has(kind)) this.drawer(rec, kids);
      else if (kind === KIND.DOOR_ZONE) this.door(rec, kids);
      else this.add(rec, kind === KIND.HANDLE || kind === KIND.GUIDE || isHinge({ kind }) ? {} : this.fittingData(kind));
    }
    this.links();
    this.finish();
  }

  skip(rec, kids = []) {
    this.skipped += 1 + kids.filter((kid) => !SERVICE.has(kid.int('ID')) && kid.int('ID') !== KIND.HARDWARE).length;
  }

  fittingData(kind) {
    if (!FITTING_KINDS.has(kind)) return {};
    return { data: { fitting: true, lengthAxis: LENGTH_AXIS[kind] ?? null } };
  }

  drawer(rec, kids) {
    const parts = kids.filter((kid) => PART_KINDS.has(kid.int('ID')) && !SERVICE_TITLES.has(kid.text('OtchetName')));
    const facadeRec = parts.find((kid) => kid.text('OtchetName').startsWith('Фасад')) ?? this.byNum.get(rec.int('z2'));
    if (!facadeRec || !parts.includes(facadeRec)) { this.skip(rec, kids); return; }
    const ja = this.add(rec, { hidden: true, stenDver: -9, casper: false });
    const ordered = [facadeRec, ...parts.filter((kid) => kid !== facadeRec)];
    const guides = parts.filter((kid) => kid.int('ID') === KIND.GUIDE).sort((a, b) => a.num('Position.x') - b.num('Position.x'));
    for (const kid of ordered) {
      const guide = guides.indexOf(kid);
      const extra = { stenDver: -9, data: { drawer: true } };
      if (guide >= 0) Object.assign(extra, { title: guide ? 'Правая направляющая' : 'Левая направляющая', excluded: true, casper: true });
      this.attach(ja, this.add(kid, extra));
    }
    const facade = this.product.get(ja.children[0]);
    const body = ja.children.map((id) => this.product.get(id)).filter((part) => part.kind !== KIND.HANDLE);
    Object.assign(ja.box, { b: facade.box.b, t: facade.box.t, g: Math.min(...body.map((part) => part.box.g)), f: facade.box.g });
    ja.mount.l = ja.mount.r = true;
    ja.data = { drawer: true, cuts: [], tag: ja.tag, overlay: {} };
  }

  door(rec, kids) {
    if (!/Распашн/.test(rec.text('NameText')) || kids.some((kid) => !SERVICE.has(kid.int('ID')) && !DOOR_KINDS.has(kid.int('ID')))) {
      this.skip(rec, kids);
      return;
    }
    const zone = this.add(rec, { name: 'Двери Распашные', title: 'Двери ДСП', hidden: true, casper: true, stenDver: -1 });
    const doorParts = kids.filter((kid) => DOOR_KINDS.has(kid.int('ID')));
    const leaves = [];
    for (const kid of doorParts) {
      const kind = kid.int('ID');
      const part = this.add(kid, kind === KIND.ZAD ? { title: 'Фасад двери', stenDver: -9 } : { stenDver: -1 });
      part.data = { ...part.data, door: true };
      if (kind === KIND.ZAD) {
        part.min.z = part.max.z = part.box.sz;
        leaves.push(part);
      }
      if (kind === KIND.HANDLE) part.data.invisible = /без ручек/i.test(part.name);
      this.attach(zone, part);
    }
    zone.data = { door: true, leaves: leaves.map((leaf) => leaf.id), count: rec.int('DverCount') || leaves.length };
  }

  links() {
    for (const [num, id] of this.ids) {
      const rec = this.byNum.get(num);
      const part = this.product.get(id);
      const target = this.ids.get(rec.int('LinkNum'));
      if (target && target !== id && !part.data.linked?.includes(target)) linkParts(part, this.product.get(target));
      if (part.parent) continue;
      const sten = rec.int('StenDver');
      if (sten > 0) part.stenDver = this.ids.get(sten) ?? -1;
      else if (!part.data.drawer && !part.data.door) part.stenDver = sten;
      if (rec.num('Yglyb') > 0) part.data.yglyb = mm(rec.num('Yglyb'));
      for (const childNum of rec.list('DellList')) {
        const child = this.product.get(this.ids.get(childNum));
        if (child && !child.parent && child !== part && !child.children.length) this.attach(part, child);
      }
    }
  }

  finish() {
    const { db, product, k } = this;
    for (const role of ['PL', 'PR', 'PB', 'PT', 'PG']) {
      const id = this.ids.get(k.int(role));
      if (id) { product.roles[role] = id; product.get(id).role = role; }
    }
    for (const part of product.realParts()) opora(product, part);
    for (const part of product.realParts()) {
      if (part.kind === KIND.ROD && POSTS.has(product.get(part.parent)?.kind)) part.data.rackRod = true;
    }
    for (const part of product.realParts()) refresh(db, product, part);
    for (const drawer of product.realParts()) {
      if (!drawer.data.drawer || drawer.parent) continue;
      const kids = drawer.children.map((id) => product.get(id));
      const body = kids.find((part) => part.title === 'Левая боковина') ?? kids.find((part) => part.kind === KIND.PEREG);
      const guide = kids.find((part) => part.kind === KIND.GUIDE);
      if (body && guide) restoreDrawerFrame(db, product, drawer, body, guide);
      for (const side of ['x1', 'x2']) {
        const support = product.get(drawer.nb[side]);
        if (!support?.data.yglyb) continue;
        drawer.data.cuts.push(support.id);
        (support.data.yglybBy ??= []).push(drawer.id);
      }
    }
    for (const zone of product.realParts()) if (zone.kind === KIND.DOOR_ZONE) this.doorData(zone);
    product.form = this.form();
  }

  doorData(zone) {
    const { product } = this;
    const { leaves: leafIds, count } = zone.data;
    const leaves = leafIds.map((id) => product.get(id));
    const kids = zone.children.map((id) => product.get(id));
    const handle = kids.find((part) => part.kind === KIND.HANDLE);
    const hinge = kids.find(isHinge);
    const point = { x: zone.box.cx, y: zone.box.cy, z: zone.box.g - 1 };
    zone.nb = findNeighbors(product, Box.fromCenter(point.x, point.y, point.z, 0.1, 0.1, 0.1), zone.id,
      (part) => !part.data.door && !part.data.drawer);
    const supports = { l: product.get(zone.nb.x1), r: product.get(zone.nb.x2), b: product.get(zone.nb.y1), t: product.get(zone.nb.y2) };
    const front = Math.max(...leaves.map((leaf) => leaf.box.f));
    const overlay = {};
    const cuts = [];
    for (const [side, support] of Object.entries(supports)) {
      const axis = side === 'l' || side === 'r' ? 'x' : 'y';
      const [lo, hi] = axis === 'x' ? ['l', 'r'] : ['b', 't'];
      const low = side === 'l' || side === 'b';
      const edge = zone.box[side];
      const outer = support ? support.box[low ? lo : hi] : edge;
      const inner = support ? support.box[low ? hi : lo] : edge;
      overlay[side] = !support || support.kind < 6 ? 'in'
        : Math.abs(edge - outer) <= 1 ? 'full' : (low ? edge < inner - EPS : edge > inner + EPS) ? 'half' : 'in';
      if (support && support.kind >= 6 && support.stenDver === zone.id) {
        cuts.push({ id: support.id, f: overlay[side] === 'in' ? support.box.f : Math.max(support.box.f, front), stenDver: -1, overlay: overlay[side] });
      }
    }
    for (const part of kids.filter(isHinge)) {
      const side = part.mount.r && !part.mount.l ? 'r' : 'l';
      const leaf = leaves.reduce((best, item) => !best || Math.abs(item.box.cx - part.box.cx) < Math.abs(best.box.cx - part.box.cx) ? item : best, null);
      part.data = { ...part.data, door: true, support: supports[side]?.id, leaf: leaf?.id };
    }
    const leaf = leaves[0];
    const vertical = handle && leaf && (handle.box.cy > leaf.box.cy + leaf.box.sy / 4 ? 'T' : handle.box.cy < leaf.box.cy - leaf.box.sy / 4 ? 'B' : '');
    const handlePos = handle && leaf ? `R${handle.group === 1 ? vertical || 'T' : ''}${handle.box.cx < leaf.box.cx ? 'L' : 'R'}` : 'RR';
    zone.data = {
      door: true, cuts,
      cfg: { count: count === 2 ? 2 : 1, overlay, kod: leaf?.kod ?? 0, handle: handle?.kod ?? 0, handlePos, family: this.db.get(hinge?.kod)?.sub ?? '' },
    };
  }

  form() {
    const { db, product } = this;
    const form = defaultForm(db);
    const role = (name) => product.role(name);
    for (const slot of SLOTS) {
      const part = role(slot.role);
      form.parts[slot.key] = part ? { on: true, kod: part.kod, edge: 0 } : { ...form.parts[slot.key], on: false };
    }
    const fill = [...product.realParts()].find((part) => [KIND.POLKA, KIND.PEREG, KIND.ZAD].includes(part.kind) && isPanel(part)
      && !product.isCorpus(part) && !part.parent && part.kod);
    const [PL, PB, PT, PG] = ['PL', 'PB', 'PT', 'PG'].map(role);
    Object.assign(form, {
      title: product.title, W: product.W, H: product.H, G: product.G, count: product.count, x: product.x, y: product.y, z: product.z,
      angle: product.angle, podvesnoi: product.podvesnoi, useKromE: product.useKromE, otseki: 1, material: form.parts.left,
      fill: { kod: fill?.kod ?? form.fill.kod, edge: product.kromkaNap },
      floorType: PB?.title === 'Подиум пол' ? 'podium' : PB && PL && PB.box.l >= PL.box.r - EPS ? 'vkl' : 'nakl',
      roofType: PT && PL && PT.box.l >= PL.box.r - EPS ? 'vkl' : 'nakl',
      backType: BACK_TYPES[PG?.krep.l] ?? 2,
      krepKor: product.krepKor, krepNap: product.krepNap, zag1: product.zag1, zag2: product.zag2,
    });
    return form;
  }
}

function roomElement(project, rec) {
  const kind = rec.int('ID');
  const title = rec.text('NameText');
  const tag = rec.text('TagText') === 'Обычный' ? '' : rec.text('TagText');
  const mounted = SIDES.filter((side) => rec.bool(`Mount${SIDE_KEY[side]}`));
  const wall = kind !== KIND.ROOM_ELEMENT ? '' : Object.keys(ROOM_WALLS).find((side) => title.includes(ROOM_WALLS[side]))
    ?? (isRoomLamp({ tag }) ? 't' : '');
  const element = { id: project.newId(), kind, title, tag, wall, box: boxOf(rec, { x: 0, y: 0, z: 0 }), min: limits(rec, 'Min'), max: limits(rec, 'Max') };
  const krep = Object.fromEntries(SIDES.map((side) => [side, Math.max(0, rec.int(`GM${SIDE_KEY[side]}`))]).filter(([, kod]) => kod));
  if (Object.keys(krep).length) element.krep = krep;
  if (kind !== KIND.ROOM_ELEMENT) Object.assign(element, { group: rec.int('Group'), kod: Math.max(0, rec.int('Kod')) });
  const color = fromTColor(rec.int('MyColor'));
  if (color) element.wallColor = color;
  if (tag === 'Окно') element.sillId = 0;
  return { element, rec, mounted };
}

function linkRoomElements(items) {
  const ids = new Map(items.map(({ element, rec }) => [rec.int('CountNum'), element]));
  for (const { element, rec, mounted } of items) {
    const attachments = {};
    for (const side of mounted) {
      const num = rec.int(SIDE_NB[side]);
      const support = ids.get(num);
      if (num >= ROOM_WALL_COUNT && !support) continue;
      if (side === element.wall) {
        if (support) element.supportId = support.id;
      } else if (side === 't' && support?.tag === 'Окно' && element.title === SILL_TITLE) {
        element.windowId = support.id;
        support.sillId = element.id;
      } else {
        const gap = rec.num(`Grab${SIDE_KEY[side]}`);
        attachments[side] = { supportId: support?.id ?? 0, gap: gap > 0 ? mm(gap) : 0 };
      }
    }
    if (Object.keys(attachments).length) element.attachments = attachments;
  }
  return items.map(({ element }) => element);
}

export function importNpProject(bytes, db) {
  const file = archiveFiles(bytes);
  const { products, parts } = readRecords(file);
  const project = new Project();
  const k0 = products.get(0);
  project.room = { W: mm(k0.num('W')), H: mm(k0.num('H')), G: mm(k0.num('G')), elements: [] };
  const wallColor = fromTColor(k0.int('StenColor'));
  if (wallColor) project.room.wallColor = wallColor;
  let skipped = 0;
  const elements = [];
  const warnings = new Set();
  for (const rec of parts) {
    if (rec.int('Skaf') !== 0 || rec.int('ID') < 0 || SERVICE.has(rec.int('ID'))) continue;
    if (ROOM_KINDS.has(rec.int('ID'))) elements.push(roomElement(project, rec));
    else skipped++;
  }
  project.room.elements = linkRoomElements(elements);
  for (const [index, k] of [...products].filter(([i]) => i > 0)) {
    const records = parts.filter((rec) => rec.int('Skaf') === index && rec.int('Pol') !== 0);
    const imported = new ProductImport(db, project, k, records);
    skipped += imported.skipped;
    const saved = file(`web-drilling-${index}.json`);
    const native = new Map(), nativeCounts = new Map();
    if (records.some(rec => rec.int('ID')===39)) warnings.add('Крепёж Delphi пересчитан по каталогу. Индивидуальные изменения его схем не перенесены.');
    if (saved) {
      let states;
      try { states = JSON.parse(saved.join('\n')); } catch { throw new NpImportError('Повреждены данные присадки Web'); }
      if (!Array.isArray(states)) throw new NpImportError('Некорректные данные присадки Web');
      for (const entry of states) {
        if (!Array.isArray(entry) || entry.length!==2 || !Number.isSafeInteger(entry[0]) || native.has(entry[0]))
          throw new NpImportError('Некорректная запись присадки Web');
        const part = imported.product.get(imported.ids.get(entry[0]));
        const state = remapDrilling(entry[1], id => imported.ids.get(id));
        if (!part || !state || entry[1].native!==undefined && typeof entry[1].native!=='string')
          throw new NpImportError('Повреждены данные присадки Web для детали №'+entry[0]);
        if (isHinge(part) && Object.keys(state.groups ?? {}).length)
          warnings.add('Проверьте петли. В этом архиве положения крепежа и отверстий заданы раздельно.');
        part.data.drilling = state;
        native.set(entry[0],entry[1].native);
        if(Number.isSafeInteger(entry[1].nativeManualCount) && entry[1].nativeManualCount>=0)nativeCounts.set(entry[0],entry[1].nativeManualCount);
      }
    }
    for (const [num,id] of imported.ids) {
      const part = imported.product.get(id);
      if (!isPanel(part)) continue;
      const text = imported.byNum.get(num).text('JPY_Kriv');
      const result = readNativeDrilling(part,text,native.get(num),nativeCounts.get(num));
      if (result.unsupported) warnings.add('В проекте есть фигуры ЧПУ, которые Web не отображает и не считает.');
      if (result.changed) warnings.add('Ручные отверстия изменены вне Web. Применены данные из NPP.');
    }
  }
  const first = products.get(Math.min(...[...products.keys()].filter((i) => i > 0)));
  const contract = parseContract(file('Данные.txt') ?? [], project.products.length);
  if (first) {
    Object.assign(contract, { carton: first.bool('YpaKorton'), corporate: first.bool('Korporate'), servicePack: !first.bool('NoServPak'),
      noPremiumPack: first.bool('YpaNoPrem') });
  }
  project.info = contract;
  return { project, skipped, warnings:[...warnings] };
}
