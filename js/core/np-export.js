import { nativeDrilling } from './np-drilling.js';
import { drillingPlan } from './drilling.js';
import { remapDrilling } from './drilling-state.js';

import { zipSync } from 'fflate';
import { Box, SIDE_NB, SIDES } from './geom.js';
import { KIND, isHinge, isPanel } from './model.js';
import { normalizeAngle, productCenter } from './product.js';
import { defaultEdges, materialLimits } from './material.js';
import { DRAWER_KINDS } from './drawers.js';
import { roomElementBox, roomMounts } from './room.js';
import { cehNumbers, contractFolder, contractLines, formatDateTime, normalizeContract } from './contract.js';
import { SIDE_KEY, encodeText, joinLines, toTColor, writePart, writeProduct } from './np-format.js';

const MM = 1000;
const NB_SIDES = { x1: 'l', x2: 'r', y1: 'b', y2: 't', z1: 'g', z2: 'f' };
const WALL_ORDER = ['g', 'l', 'r', 't', 'b', 'f'];
const WALL_NAMES = { g: 'Задняя стена', l: 'Левая стена', r: 'Правая стена', t: 'Потолок', b: 'Пол', f: 'Передняя стена' };
const WALL_GROUPS = { g: 0, l: 2, r: 2, t: 1, b: 1, f: 0 };
const FIRST_PART = 26;
const DRAWER_BODY = 0.9;
const KREP_NONE = 26894;
const EMPTY_FILES = ['OtchetNames.ini', 'Доп материал.txt', 'Настройки эскиза.txt'];
const ROOM_AROUND = { x1: 1, x2: 2, y1: 4, y2: 3, z1: 0, z2: 5 };

const PART_BASE = {
  Enabled: true, Visible: true, Kod: -1, ID: -1, DSP: -1, Naprav: -1, ZadSten: -1, StenDver: -1, Roditel: -1, FKromka: -1,
  bKrF: true, NameText: 'NoName', OtchetName: 'Деталь', OLDNOtch: '#', Kol_vo: 1, FixAlpha: 1, Romb_x: 1, Romb_y: 1,
  DopShp_C: '1', BDBezTxtur: '0', BDMaxSir: 100000, BDMaxVis: 100000, BDMaxTol: 100000,
  GrabL: -1, GrabR: -1, GrabB: -1, GrabT: -1, GrabF: -1, GrabG: -1,
  'Material.FrontProperties.Diffuse.Red': 1, 'Material.FrontProperties.Diffuse.Green': 1,
  'Material.FrontProperties.Diffuse.Blue': 1, 'Material.FrontProperties.Diffuse.Alpha': 1,
  'Material.texture.MappingSCoordinates.X': 1, 'Material.texture.MappingTCoordinates.Y': 1,
  'Material.texture.MappingRCoordinates.Z': 1, 'Material.texture.MappingQCoordinates.W': 1,
};

const PRODUCT_BASE = {
  NumL: -1, NumR: -1, NumB: -1, NumT: -1, NumF: -1, NumG: -1, NumD: -1, PL: -1, PR: -1, PB: -1, PT: -1, PG: -1,
  NPL: -1, NPR: -1, NPB: -1, NPT: -1, NPG: -1, NPF: -1, KL: -1, KR: -1, KG: -1, KF: -1, KlonCount: 1, StenColor: '0',
  infoAdres: '0', CamSaveX: -9999, CamSaveY: -9999, CamSaveZ: -9999, CamSZoom: -9999, WorldSaveX: -9999, WorldSaveY: -9999,
  WorldSaveZ: -9999, Rabota_Kof: 1, Korob_Kolvo: 1, Need_Nalog: true,
};

const round = (value) => Math.round(value * 1e12) / 1e12;
const alpha = (value) => ({ 'Material.FrontProperties.Diffuse.Alpha': value, FixAlpha: value });

function placement(box, frame, group) {
  const [sx, sy, sz] = [box.sx / MM, box.sy / MM, box.sz / MM];
  const mapping = group === 1
    ? { 'Material.texture.MappingSCoordinates.X': 0, 'Material.texture.MappingTCoordinates.X': sx, 'Material.texture.MappingTCoordinates.Y': sy * 0.37 }
    : { 'Material.texture.MappingSCoordinates.X': sx * 2.68, 'Material.texture.MappingTCoordinates.Y': sy };
  return {
    'Position.x': (box.cx + frame.x) / MM, 'Position.y': (box.cy + frame.y) / MM, 'Position.z': (box.cz + frame.z) / MM,
    'Scale.x': sx, 'Scale.y': sy, 'Scale.z': sz, ...mapping, 'Material.texture.MappingSCoordinates.Z': sz * 2.68,
    'AbsoluteDirection.v[0]': frame.sin, 'AbsoluteDirection.v[2]': frame.cos,
  };
}

function catalogFields(row) {
  if (!row) return {};
  return {
    NameText: row.name ?? '', BDArtikul: row.art ?? '', BDColor: row.color ?? '', BDColorKod: row.tex ?? '', GoldMera: row.unit ?? '',
    DopMera: row.unit2 ?? '', BD_IDs: row.pos ?? '', BDDopPole: row.dop ?? '', BDFirma: row.firma ?? '', RabBD: row.rabTip ?? '',
    BDTip: row.objTip ?? '', BDinf: row.inf ?? '', BDKomplekt: row.komplekt ?? '', BDBezTxtur: String(row.noTex) === '3' ? '1' : '0',
    KG: row.kg ?? 0, ListW: row.listW ?? 0, ListH: row.listH ?? 0, BDMinSir: row.minW ?? 0, BDMinVis: row.minH ?? 0,
    BDMinTol: row.minT ?? 0, BDMaxSir: row.maxW ?? 100000, BDMaxVis: row.maxH ?? 100000, BDMaxTol: row.maxT ?? 100000,
  };
}

function edgeFields(db, product, part) {
  const row = db.get(part.kod);
  const fields = {};
  if (row && isPanel(part)) {
    const { main, back } = defaultEdges(row, product.useKromE);
    Object.assign(fields, { Sostav: main, Sostav2: back });
  }
  for (const side of SIDES) {
    const S = SIDE_KEY[side];
    const kod = part.edgeKod[side];
    const kr = part.kr[side];
    Object.assign(fields, {
      [`${S}Kromka`]: part.edge[side] < 0 ? -2 : kod || (side === 'f' ? -1 : 0), [`Kr${S}`]: kr / MM,
      [`FixKr${S}`]: part.fixKr[side] / MM, [`bKr${S}`]: side === 'f' || part.edgeForce[side],
    });
    const edge = kod && db.get(kod);
    if (!edge) continue;
    Object.assign(fields, {
      [`${S}KrColor`]: edge.color ?? '', [`${S}KrName`]: edge.name ?? '', [`${S}KrArtikul`]: edge.art ?? '',
      [`Color_Kr${S}_R`]: edge.lMinW ?? 0, [`Color_Kr${S}_G`]: edge.lMinT ?? 0, [`Color_Kr${S}_B`]: edge.lMinH ?? 0,
    });
    if (!fields.KromTip && kr > 0) fields.KromTip = kr > 1.1 ? 'V' : kr < 0.6 ? 'L' : 'E';
  }
  return fields;
}

function krepFields(db, part) {
  const fields = {};
  for (const side of SIDES) {
    const S = SIDE_KEY[side];
    Object.assign(fields, {
      [`Mount${S}`]: part.mount[side], [`GM${S}`]: part.krep[side] || 0, [`FTex${S}`]: part.ftex[side] / MM,
      [`Grab${S}`]: part.grab[side] === -1 ? -1 : part.grab[side] / MM,
    });
    const row = part.krep[side] && db.get(part.krep[side]);
    if (row) {
      Object.assign(fields, { [`${S}KrepName`]: row.name ?? '', [`${S}KrepColor`]: row.color ?? '', [`${S}KrepArtcl`]: row.art ?? '',
        [`${S}KrepGMera`]: row.unit ?? '' });
    }
  }
  return fields;
}

const sizeFields = ({ min, max }) => ({ MinW: min.x / MM, MinH: min.y / MM, MinG: min.z / MM, MaxW: max.x / MM, MaxH: max.y / MM, MaxG: max.z / MM });
const limitFields = (db, part) => sizeFields(isPanel(part) ? materialLimits(db, part) : part);

class Numbering {
  constructor() { this.next = FIRST_PART; this.ids = new Map(); }

  take(id) {
    const n = this.next++;
    if (id !== undefined) this.ids.set(id, n);
    return n;
  }

  of(id) { return this.ids.get(id); }
}

function drawerLayout(product, ja) {
  const kids = ja.children.map((id) => product.get(id)).filter(Boolean);
  const take = (test) => { const i = kids.findIndex(test); return i < 0 ? null : kids.splice(i, 1)[0]; };
  const facade = take((part) => part.id === ja.children[0]);
  const handle = take((part) => part.kind === KIND.HANDLE);
  const guides = [take((part) => part.kind === KIND.GUIDE), take((part) => part.kind === KIND.GUIDE)].filter(Boolean)
    .sort((a, b) => a.box.cx - b.box.cx);
  const sideL = take((part) => part.title === 'Левая боковина');
  const sideR = take((part) => part.title === 'Правая боковина');
  const back = take((part) => part.title === 'Задняя стенка');
  const front = take((part) => part.title === 'Передняя стенка');
  const bottom = take((part) => part.title === 'Дно ящика');
  return { facade, handle, guides, sideL, sideR, back, front, bottom, rest: kids };
}

function guideKit(db, ja, guide) {
  if (!guide) return null;
  const length = Math.round(guide.box.sz);
  const rows = db.byPos(300);
  return rows.find((row) => row.name === guide.name && row.t === length)
    ?? rows.find((row) => ja.tag && row.name?.includes(ja.tag) && row.t === length) ?? null;
}

class ProductExport {
  constructor(db, product, index, numbering, contract) {
    Object.assign(this, { db, product, index, numbering, contract });
    const {holes} = drillingPlan(db, product, {includeConflicts:true});
    this.native = new Map();
    this.nativeManualCount = new Map();
    this.webOnly = false;
    for (const part of product.realParts()) {
      const data = part.data.drilling;
      if (!data && !part.data.jpyFigures) continue;
      const ops = holes.get(part.id);
      this.native.set(part.id,nativeDrilling(part,ops));
      this.nativeManualCount.set(part.id,ops?.filter(h=>h.manual && !h.reason).length ?? 0);
      if (Object.keys(data?.groups ?? {}).length || Object.keys(data?.edits ?? {}).length ||
          (data?.manual.length ?? 0) > (ops?.filter(h => h.manual && !h.reason).length ?? 0)) this.webOnly = true;
    }
    const theta = -normalizeAngle(product.angle) * Math.PI / 180;
    this.frame = { x: -product.W / 2, y: product.y, z: -product.G / 2, sin: round(Math.sin(theta)), cos: round(Math.cos(theta)) };
    this.walls = Object.fromEntries(WALL_ORDER.map((side) => [side, numbering.take(product.walls[side].id)]));
    this.proxy = numbering.take();
    this.slots = [];
    this.owner = new Map();
    this.attached = new Map();
    for (const part of product.parts.values()) if (!part.parent) this.layout(part);
    for (const slot of this.slots) slot.num = numbering.take(slot.part?.id);
  }

  ref(item) { return item ? item.num ?? this.numbering.of(item.id) : undefined; }

  layout(part) {
    if (DRAWER_KINDS.has(part.kind) && part.data.drawer) return this.drawer(part);
    if (part.kind === KIND.DOOR_ZONE) return this.door(part);
    this.slots.push({ part });
    const children = part.children.map((id) => this.product.get(id)).filter(Boolean);
    if (children.length) this.attached.set(part.id, children);
    for (const child of children) this.layout(child);
  }

  drawer(ja) {
    const d = drawerLayout(this.product, ja);
    const own = (part, role) => { if (part) { this.owner.set(part.id, ja); this.slots.push({ part, role }); } };
    const helper = (name, extra) => { const slot = { helper: name, ja, d, ...extra }; this.slots.push(slot); return slot; };
    this.slots.push({ part: ja, role: 'drawer', d });
    own(d.facade, 'drawer-part');
    for (const guide of d.guides) own(guide, 'guide');
    own(d.sideL, 'drawer-part');
    own(d.sideR, 'drawer-part');
    own(d.back, 'drawer-part');
    if (d.front) own(d.front, 'drawer-part');
    else d.plank = helper('plank');
    own(d.bottom, 'drawer-part');
    d.top = helper('top');
    d.low = helper('low');
    const kit = guideKit(this.db, ja, d.guides[0]);
    if (kit) d.kit = helper('kit', { kit });
    own(d.handle, 'drawer-part');
    for (const part of d.rest) own(part, 'drawer-part');
  }

  door(zone) {
    const kids = zone.children.map((id) => this.product.get(id)).filter(Boolean);
    const leaves = kids.filter((part) => part.kind === KIND.ZAD).sort((a, b) => a.box.cx - b.box.cx);
    const handles = kids.filter((part) => part.kind === KIND.HANDLE);
    const hinges = kids.filter(isHinge);
    const rest = kids.filter((part) => !leaves.includes(part) && !handles.includes(part) && !hinges.includes(part));
    const group = { leaves, handles, hinges };
    group.set = { helper: 'set', zone, group };
    this.slots.push(group.set, { part: zone, role: 'zone', group });
    for (const part of [...leaves, ...handles, ...hinges, ...rest]) {
      this.owner.set(part.id, zone);
      this.slots.push({ part, role: leaves.includes(part) ? 'leaf' : 'door-part' });
    }
  }

  nb(nb, override = {}) {
    return Object.fromEntries(Object.entries(NB_SIDES).map(([key, side]) =>
      [key, override[key] ?? this.numbering.of(nb?.[key]) ?? this.walls[side]]));
  }

  base(num, extra) {
    return { ...PART_BASE, Skaf: this.index, Pol: this.index, CountNum: num, OrigCountNum: num, Roditel: num, ...extra };
  }

  part(slot) {
    const { db, product } = this;
    const { part, num } = slot;
    const values = this.base(num, {
      ...catalogFields(db.get(part.kod)), ...placement(part.box, this.frame, part.group), ...limitFields(db, part),
      ...krepFields(db, part), ...edgeFields(db, product, part),
      ID: part.kind, Group: part.group, Kod: part.kod, TagText: part.tag, NameText: part.name || db.get(part.kod)?.name || 'NoName',
      OtchetName: part.title || part.name, Casper: part.casper ? -1 : 0, Hide: part.hidden, Visible: !part.hidden,
      Roditel: this.ref(this.owner.get(part.id)) ?? num, StenDver: part.stenDver > 0 ? this.numbering.of(part.stenDver) ?? -1 : part.stenDver,
      JPY_Kriv: this.native.get(part.id) ?? '', NoKrat: !!part.data.noKrat, KrepClr_Rev: !!part.data.reverseDrillColors,
      ...Object.fromEntries(Object.entries(part.data.prip ?? {}).map(([s,v])=>['Prip'+SIDE_KEY[s],v/MM])),
      KrPol: part.data.krPol ?? 0, Yglyb: (part.data.yglyb ?? 0) / MM, NoOtchet: part.excluded ? 1 : 0, Kol_vo: part.qty,
      LinkNum: this.numbering.of(part.data.linked?.[0]) ?? 0, DellList: (this.attached.get(part.id) ?? []).map((child) => this.ref(child)),
      ...this.nb(part.nb),
    });
    return { ...values, ...this.role(slot, values) };
  }

  role(slot, values) {
    const { part, num, role } = slot;
    const refs = (items) => items.filter(Boolean).map((item) => this.ref(item));
    if (role === 'drawer') {
      const { d } = slot;
      const body = d.sideL ?? part;
      const front = d.facade?.box.g ?? part.box.f;
      const box = new Box(part.box.l, part.box.r, body.box.b, body.box.t, front - DRAWER_BODY, front);
      const inner = [d.sideL, d.sideR, d.back, d.front ?? d.plank, d.bottom, d.top, d.low];
      return {
        ...placement(box, this.frame, part.group), ...alpha(0.01), Hide: false, Visible: true, StenDver: -1, Tag: 1, MountL: true, MountR: true,
        'Material.FrontProperties.Diffuse.Red': 0.9, 'Material.FrontProperties.Diffuse.Green': 0.9, 'Material.FrontProperties.Diffuse.Blue': 0.9,
        z2: this.ref(d.facade) ?? values.z2, ChildList: refs(inner),
        DellList: refs([d.handle, d.facade, ...d.guides, ...inner, d.kit, ...d.rest]),
      };
    }
    if (role === 'drawer-part') return { StenDver: -1, NoOtchet: 0, Tag: part.kind === KIND.HANDLE ? 0 : 1 };
    if (role === 'guide') return { StenDver: -1, NoOtchet: 0, Casper: 0 };
    if (role === 'zone') {
      const { leaves, handles, hinges, set } = slot.group;
      return {
        ...alpha(0.1), NameText: 'Двери Распашные Петли', OtchetName: 'Двери ДСП', GoldMera: 'к-т', StenDver: -1, DverCount: leaves.length,
        NoAutoPrip: true, MinW: 0.1, MinH: 0.1, MaxW: 100000, MaxH: 100000, z2: this.ref(leaves[0]) ?? values.z2,
        ChildList: refs([...leaves, ...handles]), DellList: refs([...hinges, set]),
      };
    }
    if (role === 'leaf') return { StenDver: num };
    if (role === 'door-part') return { StenDver: -1 };
    return {};
  }

  helper(slot) {
    const { db } = this;
    const { num, ja, d } = slot;
    if (slot.helper === 'set') {
      const c = slot.zone.box;
      return this.base(num, {
        ...placement(Box.fromCenter(c.cx, c.cy, c.g, 5, 5, 5), this.frame, 0), ID: KIND.DOOR_SET, Group: 0, Kod: 0, OtchetName: 'Двери ДСП',
        GoldMera: 'к-т', Casper: -1, Hide: true, Visible: false, LKrepName: 'ДСП', RKrepName: 'Распашные', MaxW: 0.009999, MaxH: 0.009999,
        MaxG: 0.009999, DellList: slot.group.hinges.map((hinge) => this.ref(hinge)), ...this.nb(slot.zone.nb),
      });
    }
    const jaNum = this.ref(ja);
    const body = d.sideL ?? ja;
    const front = d.facade?.box.g ?? ja.box.f;
    if (slot.helper === 'plank') {
      const row = db.get(d.back?.kod ?? body.kod);
      const width = d.back ?? body;
      return this.base(num, {
        ...catalogFields(row), ...placement(new Box(width.box.l, width.box.r, body.box.t - 10, body.box.t, body.box.f - 1, body.box.f), this.frame, 0),
        ID: KIND.ZAD, Group: 0, Kod: row?.kod ?? 0, Roditel: jaNum, OtchetName: 'Системная передняя планка', BDArtikul: '', BDColor: '',
        NoBD: 1, NoOtchet: 1, Tag: 1, MountL: true, MountR: true, MountF: true, GML: KREP_NONE, GMR: KREP_NONE, GMF: KREP_NONE, MinG: 0.0001,
        ...this.nb(ja.nb, { x1: this.ref(d.sideL), x2: this.ref(d.sideR), y1: this.ref(d.bottom), y2: d.top.num, z1: this.ref(d.back), z2: jaNum }),
      });
    }
    if (slot.helper === 'top' || slot.helper === 'low') {
      const top = slot.helper === 'top';
      const y = top ? body.box.t : body.box.b;
      return this.base(num, {
        ...placement(new Box(ja.box.l, ja.box.r, y, y, body.box.g, front - DRAWER_BODY), this.frame, 1), ID: 66, Group: 1, Kod: 0,
        Roditel: jaNum, OtchetName: top ? 'Верх' : 'Низ', Enabled: false, Visible: false, Hide: true, MountL: true, MountR: true,
        FL: 0.00001, FR: -0.00001, MaxW: 0.1, MaxH: 0.1, MaxG: 0.1,
        ...this.nb(ja.nb, { ...(top ? { y1: this.ref(d.front ?? d.plank) } : { y2: this.ref(d.sideL) }), z2: this.ref(d.facade) }),
      });
    }
    const guide = d.guides[0];
    const top = (d.facade?.box.b ?? ja.box.b) - 200;
    return this.base(num, {
      ...catalogFields(slot.kit),
      ...placement(Box.fromCenter(ja.box.cx, top - guide.box.sy / 2, ja.box.cz, guide.box.sx, guide.box.sy, guide.box.sz), this.frame, 0),
      ID: 300, Group: 0, Kod: slot.kit.kod, TagText: ja.tag, OtchetName: slot.kit.name, Roditel: jaNum, Casper: -1, Hide: true,
      Visible: false, ...this.nb(ja.nb),
    });
  }

  partLines() {
    const { product, frame } = this;
    const walls = WALL_ORDER.map((side) => writePart(this.base(this.walls[side], {
      ...placement(product.walls[side].box, frame, WALL_GROUPS[side]), ...alpha(0.35), ID: side === 'b' ? -22 : -12,
      Group: WALL_GROUPS[side], Kod: side === 'b' ? -2 : -4, NameText: `${WALL_NAMES[side]} шкафа`, Roditel: -1, Hide: true,
      Visible: false, ...this.nb(null),
    })));
    const center = productCenter(product);
    const box = Box.fromCenter(center.x, product.y + product.H / 2, center.z, product.W - 0.002, product.H - 0.002, product.G - 0.002);
    const proxy = writePart(this.base(this.proxy, {
      ...placement(box, { x: 0, y: 0, z: 0, sin: frame.sin, cos: frame.cos }, 0), ...alpha(0.3), ...ROOM_AROUND, ID: -11, Group: 0, Pol: 0,
      Roditel: -1, NameText: 'нПередняя стена шкафа', Hide: true, Visible: false, 'Material.FrontProperties.Diffuse.Red': 0.9,
      'Material.FrontProperties.Diffuse.Green': 0.25, 'Material.FrontProperties.Diffuse.Blue': 0.45,
    }));
    return [...walls, proxy, ...this.slots.map((slot) => writePart(slot.part ? this.part(slot) : this.helper(slot)))];
  }

  productLine(now) {
    const { db, product, contract } = this;
    const center = productCenter(product);
    const role = (name) => this.numbering.of(product.roles[name]) ?? -1;
    const angle = -normalizeAngle(product.angle);
    return writeProduct({
      ...PRODUCT_BASE, ...contractFlags(contract),
      H: product.H / MM, W: product.W / MM, G: product.G / MM, X: -product.W / 2 / MM, Y: product.y / MM, Z: product.G / 2 / MM,
      vX: (center.x - product.W / 2) / MM, vH: product.H / MM, vW: product.W / MM, vG: product.G / MM, KromkaNap: product.kromkaNap,
      NumF: this.proxy, PL: role('PL'), PR: role('PR'), PB: role('PB'), PT: role('PT'), PG: role('PG'),
      NPL: this.walls.l, NPR: this.walls.r, NPB: this.walls.b, NPT: this.walls.t, NPG: this.walls.g, NPF: this.walls.f,
      Hard: !!product.hard, Podvesnoi: product.podvesnoi, KrColor: product.krColor, Magazin: db.meta.shop, Price: db.meta.price,
      Tip: product.tip, TurnAngle: angle < -180 ? angle + 360 : angle, 'Position.x': center.x / MM, 'Position.z': center.z / MM,
      NachColor: product.nachColor, PodTip: product.podTip, vTip: product.vTip ?? '', KlonCount: product.count, KrepKor: product.krepKor,
      KrepNap: product.krepNap, Zag1: String(product.zag1 ?? ''), Zag2: String(product.zag2 ?? ''), KrepCr1: product.krepCr1,
      KrepCr2: product.krepCr2, Num: product.num, Firma: product.firma, Skvoz: product.through, Title: product.title,
      TitleGroup: product.titleGroup ?? '', KrojDN: product.cutNote ?? '', PosGroup: product.positionGroup ?? '', UseKromE: product.useKromE,
      DateSave: formatDateTime(now),
    });
  }
}

function contractFlags(contract) {
  return { YpaKorton: contract.carton, Korporate: contract.corporate, NoServPak: !contract.servicePack, YpaNoPrem: contract.noPremiumPack };
}

function roomLines(project, numbering, contract, db, now) {
  const { room } = project;
  const [W, H, G] = [room.W, room.H, room.G];
  const frame = { x: 0, y: 0, z: 0, sin: 0, cos: 1 };
  const wallBoxes = {
    g: Box.fromCenter(W / 2, H / 2, -25, W + 100, H + 100, 50), l: Box.fromCenter(-25, H / 2, G / 2, 50, H + 100, G),
    r: Box.fromCenter(W + 25, H / 2, G / 2, 50, H + 100, G), t: Box.fromCenter(W / 2, H + 25, G / 2, W, 50, G),
    b: Box.fromCenter(W / 2, -25, G / 2, W, 50, G), f: Box.fromCenter(W / 2, H / 2, G + 25, W + 100, H + 100, 50),
  };
  const lines = WALL_ORDER.map((side, i) => writePart({
    ...PART_BASE, ...placement(wallBoxes[side], frame, -1), ...ROOM_AROUND, ID: -10, Group: -1, Kod: -1, Skaf: 0, Pol: 0, CountNum: i,
    OrigCountNum: i, NameText: `${WALL_NAMES[side]} комнаты`, TagText: 'Обычный', BDColorKod: 'Wall.jpg',
  }));
  const elements = room.elements ?? [];
  const nums = new Map(elements.map((element) => [element.id, numbering.take()]));
  for (const element of elements) {
    const num = nums.get(element.id);
    const mounts = roomMounts(element);
    const fields = { ...ROOM_AROUND };
    for (const side of SIDES) {
      const S = SIDE_KEY[side];
      const mount = mounts[side];
      Object.assign(fields, { [`Mount${S}`]: !!mount, [`GM${S}`]: element.krep?.[side] ?? 0 });
      if (mount?.gap) fields[`Grab${S}`] = mount.gap / MM;
      if (nums.has(mount?.supportId)) fields[SIDE_NB[side]] = nums.get(mount.supportId);
    }
    const group = element.group ?? 5;
    if (element.min && element.max) Object.assign(fields, sizeFields(element));
    lines.push(writePart({
      ...PART_BASE, ...catalogFields(element.kod ? db.get(element.kod) : null), ...placement(roomElementBox(room, element), frame, group),
      ...fields, ID: element.kind, Group: group, Kod: element.kod ?? 0, Skaf: 0, Pol: 0, CountNum: num, OrigCountNum: num, Roditel: num,
      Casper: -1, TagText: element.tag ?? '', NameText: element.title, OtchetName: element.tag || element.title, MyColor: toTColor(element.wallColor),
    }));
  }
  const walls = Object.fromEntries(WALL_ORDER.map((side, i) => [side, i]));
  const product = writeProduct({
    ...PRODUCT_BASE, ...contractFlags(contract), H: H / MM, W: W / MM, G: G / MM, Z: G / MM, vH: H / MM, vW: W / MM, vG: G / MM,
    NumL: walls.l, NumR: walls.r, NumB: walls.b, NumT: walls.t, NumF: walls.f, NumG: walls.g, NumD: walls.f,
    NPL: walls.l, NPR: walls.r, NPB: walls.b, NPT: walls.t, NPG: walls.g, NPF: walls.f, Magazin: db.meta.shop, Price: db.meta.price,
    Tip: 'Комната', PodTip: 'Комната', StenColor: String(toTColor(room.wallColor)), DateSave: formatDateTime(now),
  });
  return { parts: lines, product };
}

export function exportNpProject(project, db, rawContract, now = new Date()) {
  if (!project.room) throw new Error('В проекте нет комнаты');
  const contract = normalizeContract(rawContract, project.products.length, now);
  const numbering = new Numbering();
  let webOnly = false;
  const files = {};
  const put = (name, lines) => { files[name] = encodeText(joinLines(lines)); };
  const room = roomLines(project, numbering, contract, db, now);
  put('Проект_0.npd', [room.product]);
  put('Проект_0.npp', room.parts);
  project.products.forEach((product, i) => {
    const exported = new ProductExport(db, product, i + 1, numbering, contract);
    put(`Проект_${i + 1}.npd`, [exported.productLine(now)]);
    put(`Проект_${i + 1}.npp`, exported.partLines());
    const changes = [...product.realParts()].filter(p => p.data.drilling && numbering.of(p.id) != null)
      .map(p => {
        const state = remapDrilling(p.data.drilling, id => numbering.of(id));
        if (!state) throw new Error('Проверьте присадку детали «'+p.title+'»');
        return [numbering.of(p.id), {...state, native:exported.native.get(p.id), nativeManualCount:exported.nativeManualCount.get(p.id)}];
      });
    webOnly ||= exported.webOnly;
    if (changes.length) put(`web-drilling-${i + 1}.json`, [JSON.stringify(changes)]);
  });
  const units = project.products.reduce((sum, product) => sum + product.count, 0);
  put('Данные.txt', contractLines(contract, {
    units, cehNumbers: cehNumbers(project.products), dbVersion: String(db.meta.bdNum ?? ''),
    dbDate: db.meta.exported ? formatDateTime(new Date(db.meta.exported)) : '', now,
  }));
  for (const name of EMPTY_FILES) files[name] = new Uint8Array();
  const folder = contractFolder(contract);
  return { contract, folder, webOnly, name: folder + '.zip', bytes: zipSync(files) };
}
