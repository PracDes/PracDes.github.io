import { Box, EPS, sideMap } from './geom.js';
import { KIND, POSTS, WALL_POSTS, Part, isPanel, isHinge, linkParts } from './model.js';
import { neighbors, opora } from './opora.js';
import { BuildError, catalogSizeLimits, placementNeighbors, relayout } from './build.js';
import { frontEdgeInset, profileLimits } from './material.js';
import { loadKrep } from './krep.js';
import { canMove, movePart, moveRange } from './move.js';

const RODS = new Set([KIND.ROD, KIND.RAIL]);
export const FITTING_KINDS = new Set([...POSTS, ...WALL_POSTS, ...RODS, KIND.RACK, KIND.BASKET, KIND.ACCESSORY, KIND.PANTOGRAPH]);
const SELECT_ROW = new Set([KIND.BASKET, KIND.ACCESSORY, KIND.PANTOGRAPH]);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function fittingChoices(db, item) {
  const label = item.name.trim();
  if (item.id === KIND.BASKET) return db.rows.filter((row) => row.posSet?.has(item.id) && row.razdel === label);
  if (SELECT_ROW.has(item.id) || item.tag === 'Штанга выдвижная' || item.tag === 'Светильник LED в гардероб') {
    return db.byPos(item.id).filter((row) => row.name.startsWith(item.tag ?? label));
  }
  const aristo = item.tag?.includes('АРИСТО');
  const code = ({ [KIND.COLUMN]: aristo ? 98030 : 2492, [KIND.WALL_COLUMN]: aristo ? 98031 : 9626, [KIND.RAIL]: 2500 })[item.id] ?? 2528;
  return [db.get(code)].filter(Boolean);
}

export function choosesFitting(item) {
  return SELECT_ROW.has(item.id);
}

function spec(item, row, box, mount, lengthAxis, fixed = {}, limits = catalogSizeLimits(item)) {
  const { min, max } = limits;
  Object.assign(min, fixed);
  Object.assign(max, fixed);
  if (lengthAxis && !max[lengthAxis]) max[lengthAxis] = row.t;
  return {
    kind: item.id, group: item.group, name: row.name, title: item.name.trim(), kod: row.kod, color: row.color,
    box, mount: { ...sideMap(false), ...mount }, min, max,
    data: { fitting: true, lengthAxis },
  };
}

function opening(product, point, useSelected = true) {
  return neighbors(product, placementNeighbors(product, useSelected ? point : { x: point.x, y: point.y, z: point.z }));
}

export function slideRodWarnings(product, point) {
  const { x1, x2, y1, y2 } = opening(product, point);
  const warnings = [];
  if (y2.box.b - y1.box.t < 1000) warnings.push('Высота проёма менее 1000 мм.');
  if (x2.box.l - x1.box.r < 450) warnings.push('Ширина проёма менее 450 мм.');
  return warnings;
}

function hangingRod(item, row, point, nb, left = nb.x1, right = nb.x2) {
  const height = Number(item.H) || 25;
  const depth = Number(item.G) || 25;
  if (item.id === KIND.ROD && [left.kind, right.kind].some((kind) => kind === KIND.COLUMN || kind === KIND.WALL_COLUMN)) {
    throw new BuildError('Этот тип вешалки не может крепиться в этом месте!');
  }
  const rail = item.id === KIND.RAIL;
  if (rail && [left.kind, right.kind].some((kind) => kind === KIND.TUBE_POST || kind === KIND.WALL_TUBE)) {
    throw new BuildError('Этот тип вешалки не может крепиться в этом месте!');
  }
  const sideSupports = rail && [left, right].some((p) => isPanel(p) || p.kind === KIND.COLUMN);
  const onShelf = rail && !sideSupports && nb.y2.name.includes('ДСП') && nb.y2.krep.l === 2495 && nb.y2.krep.r === 2495;
  if (onShelf) {
    const top = nb.y2.box.b;
    const box = Box.fromCenter(nb.y2.box.cx, top - height / 2, point.z, nb.y2.box.sx - 40, height, depth);
    return spec(item, row, box, { t: true }, 'x', { y: height, z: depth });
  }
  const support = rail ? [right, left, nb.z1, nb.z2].find((side) => side.kind === KIND.COLUMN)
    : [right, left].find((side) => side.kind === KIND.TUBE_POST);
  const z = support?.box.cz ?? point.z;
  const b = !rail && nb.y2.kind === KIND.ROD ? (nb.y2.box.b + nb.y1.box.t - height) / 2 : nb.y2.box.b - 70 - height;
  const fixedWidth = Number(item.W) > 0;
  const onLeft = row.podrazdel === 'Лево' || (row.podrazdel !== 'Право' && point.x - left.box.r < right.box.l - point.x);
  const w = fixedWidth ? Number(item.W) : right.box.l - left.box.r;
  const l = fixedWidth && !onLeft ? right.box.l - w : left.box.r;
  const box = new Box(l, l + w, b, b + height, z - depth / 2, z + depth / 2);
  if (w > right.box.l - left.box.r + EPS || b < nb.y1.box.t - EPS) throw new BuildError('Вешалка не помещается в проём');
  const mounted = !rail || sideSupports || Boolean(support);
  return spec(item, row, box, { l: mounted && (!fixedWidth || onLeft), r: mounted && (!fixedWidth || !onLeft) },
    'x', { ...(fixedWidth && { x: w }), y: height, z: depth });
}

function rearPost(item, row, point, nb, top = null) {
  const limits = profileLimits(row, item.group);
  const post = [nb.z1, nb.z2].find((side) => POSTS.has(side.kind));
  const depth = Math.min(nb.z2.box.g - nb.z1.box.f, limits.max.z > 0 ? limits.max.z : Infinity,
    ...[nb.x1, nb.x2, nb.y1, nb.y2].filter(isPanel).map((p) => p.box.sz));
  const x = clamp(post?.box.cx ?? point.x, nb.x1.box.r + row.w / 2, nb.x2.box.l - row.w / 2);
  return spec(item, row, Box.fromCenter(x, top == null ? point.y : top - row.h / 2, nb.z1.box.f + depth / 2, row.w, row.h, depth),
    { g: true, f: !!post }, 'z', {}, limits);
}

function upright(item, row, point, nb) {
  const limits = profileLimits(row, item.group);
  const [w, d] = [row.h, row.w];
  const level = nb.y1.box.sz <= nb.y2.box.sz ? nb.y1 : nb.y2;
  const g = level.box.cz - (item.id === KIND.TUBE_POST ? Math.max(frontEdgeInset(nb.x1), frontEdgeInset(nb.x2)) : d / 2);
  const b = nb.y1.box.t;
  const t = Math.min(nb.y2.box.b, limits.max.y > 0 ? b + limits.max.y : Infinity);
  const x = clamp(point.x, nb.x1.box.r + w / 2, nb.x2.box.l - w / 2);
  return spec(item, row, new Box(x - w / 2, x + w / 2, b, t, g, g + d), { b: true, t: true }, 'y', {}, limits);
}

const wallItem = (post, name) => ({ id: post.kind === KIND.COLUMN ? KIND.WALL_COLUMN : KIND.WALL_TUBE, group: 0, name,
  tag: post.name.includes('АРИСТО') ? 'АРИСТО' : '' });

function wallRow(db, item) {
  const row = fittingChoices(db, item)[0];
  if (!row) throw new BuildError('Настенный профиль отсутствует в прайсе');
  return row;
}

function postBracket(db, post, back) {
  const item = wallItem(post, 'Настенная колонна к стойке');
  const row = wallRow(db, item);
  return spec(item, row, Box.fromCenter(post.box.cx, post.box.cy, (back + post.box.g) / 2, row.w, row.h, post.box.g - back),
    { g: true, f: true }, 'z', {}, profileLimits(row, 0));
}

function slidingFitting(db, product, item, row, point, nb) {
  const { x1, x2, y1, y2, z1, z2 } = nb;
  const span = x2.box.l - x1.box.r;
  const bottom = y1.box.t;
  const top = y2.box.b;
  const rear = Math.max(z1.box.f, x1.box.g, x2.box.g);
  const front = Math.min(z2.box.g, x1.box.f, x2.box.f);
  const method = row.podrazdel;
  const above = method === 'Верх';
  const below = method === 'Центр';
  const pantograph = item.id === KIND.PANTOGRAPH;
  const middle = below || above;
  const dual = method === 'Корзина' || pantograph;
  const left = method === 'Лево' || (method === 'Авто' && point.x - x1.box.r < x2.box.l - point.x);
  const minimum = row.minW || row.w;
  const maximum = row.maxW || row.w;
  const width = dual ? clamp(span, minimum, maximum) : row.w;
  const height = row.h;
  const depth = row.t;
  let l = dual || middle ? x1.box.r + (span - width) / 2 : left ? x1.box.r : x2.box.l - width;
  let adjustment;
  if (dual && Math.abs(span - width) >= EPS) {
    for (const [support, offset, nextLeft] of [[x1, span - width, x2.box.l - width], [x2, width - span, x1.box.r]]) {
      if (!isPanel(support) || !canMove(product, support, 'x')) continue;
      const position = support.box.l + offset;
      const { min, max } = moveRange(db, product, new Part(support), 'x');
      if (position < min - EPS || position > max + EPS) continue;
      adjustment = { id: support.id, position };
      l = nextLeft;
      break;
    }
  }
  const clearance = item.id === KIND.BASKET && !above && !below ? 20 : 0;
  const b = above || pantograph ? top - height : below ? bottom : clamp(point.y - height / 2, bottom, top - clearance - height);
  let f = pantograph ? rear + depth : above ? Math.min(front, y2.box.f) : front;
  for (const part of product.realParts()) {
    if (isHinge(part) && !part.casper && part.box.r > l && part.box.l < l + width && part.box.t > b && part.box.b < b + height) {
      f = Math.min(f, part.box.g - 2);
    }
  }
  if (!(width > 0 && height > 0 && depth > 0) || (!dual && span + EPS < width)
    || (dual && !adjustment && Math.abs(span - width) >= EPS) || b < bottom - EPS || f > front + EPS || f - depth < rear - EPS) {
    throw new BuildError('Выбранный элемент не помещается в проём');
  }
  const sized = dual ? { ...item, MinW: minimum, MaxW: maximum } : item;
  return { ...spec(sized, row, new Box(l, l + width, b, b + height, f - depth, f),
    { l: dual || (!middle && left), r: dual || (!middle && !left), b: below, t: above || pantograph, g: pantograph },
    dual ? 'x' : null, { ...(!dual && { x: width }), y: height, z: depth }), adjustment };
}

function planFittings(db, product, item, point) {
  const nb = opening(product, point);
  const choices = fittingChoices(db, item);
  const row = item.kod ? choices.find((r) => r.kod === Number(item.kod)) : item.tag === 'Штанга выдвижная'
    ? choices.filter((r) => r.t <= nb.y2.box.sz + EPS).at(-1) : choices[0];
  if (!row) throw new BuildError('Подходящая позиция отсутствует в прайсе');
  const id = item.id;
  if (id === KIND.RACK) {
    const post = upright({ ...item, id: KIND.TUBE_POST, name: 'Вертикальная труба' }, row, point, nb);
    const center = { x: post.box.cx, y: post.box.cy, z: post.box.cz };
    const rod = { id: KIND.ROD, group: 2, name: 'Вешалка Труба (длинная одежда)', H: '25', G: '25', MinW: '25', MaxW: '2750' };
    const planRod = (side, lower = false) => {
      const x = side === 'l' ? post.box.l - 1 : post.box.r + 1;
      const near = opening(product, { ...center, x, y: lower ? nb.y2.box.b - 200 : nb.y2.box.b - 82.5 }, false);
      const member = { kind: KIND.TUBE_POST, box: post.box };
      const p = hangingRod(rod, row, center, near, side === 'l' ? near.x1 : member, side === 'l' ? member : near.x2);
      if (lower) p.box.moveCenter('y', (p.box.b + near.y1.box.t) / 2);
      p.data.rackRod = true;
      return { ...p, attach: 'child' };
    };
    const children = [planRod('l'), planRod('r')];
    if (item.name.endsWith(' - L')) children.push(planRod('l', true));
    if (item.name.endsWith(' - R')) children.push(planRod('r', true));
    return [post, ...children];
  }
  if (POSTS.has(id)) {
    const post = upright(item, row, point, nb);
    if (item.tag?.startsWith('КОРОТКАЯ')) {
      const wall = wallItem(post, post.kind === KIND.COLUMN ? 'Настенная колонна' : 'Настенная труба');
      const rear = rearPost(wall, wallRow(db, wall), point, nb, nb.y2.box.b - 250);
      rear.box.moveCenter('x', post.box.cx);
      rear.box.f = post.box.f;
      post.box.t = rear.box.b;
      return [post, { ...rear, attach: 'link' }];
    }
    if (post.box.sy > 1500 && !post.name.includes('MODUS')) return [post, postBracket(db, post, nb.z1.box.f)];
    return [post];
  }
  if (item.tag === 'Штанга выдвижная') {
    const level = nb.y2.box;
    const x = (nb.x1.box.r + nb.x2.box.l) / 2;
    return [spec(item, row, Box.fromCenter(x, level.b - row.h / 2, level.g + row.t / 2, row.w, row.h, row.t),
      { t: true }, null, { x: row.w, y: row.h, z: row.t })];
  }
  if (WALL_POSTS.has(id)) return [rearPost(item, row, point, nb)];
  if (RODS.has(id)) {
    if (item.tag === 'Светильник LED в гардероб') return [hangingRod({ ...item, W: row.t }, row, point, nb)];
    return [hangingRod(item, row, point, nb)];
  }
  if (id === KIND.ACCESSORY) {
    const l = nb.x1.box.r;
    const r = nb.x2.box.l;
    const rear = point.wallMount === 'g';
    const w = rear ? row.maxW : row.t;
    const h = Number(item.H);
    const depth = rear ? row.t : row.maxW;
    const left = point.x - l <= r - point.x;
    const back = nb.z1.box.f;
    const front = Math.min(nb.x1.box.f, nb.x2.box.f, nb.z2.box.g);
    if (w > r - l + EPS || h > nb.y2.box.b - nb.y1.box.t + EPS || depth > front - back + EPS) {
      throw new BuildError('Выбранный элемент не помещается в проём');
    }
    const b = clamp(point.y - h / 2, nb.y1.box.t, nb.y2.box.b - h);
    const x = rear ? clamp(point.x, l + w / 2, r - w / 2) : left ? l + w / 2 : r - w / 2;
    const z = rear ? back + depth / 2 : clamp(point.z, back + depth / 2, front - depth / 2);
    const box = Box.fromCenter(x, b + h / 2, z, w, h, depth);
    return [spec({ ...item, group: rear ? 0 : item.group }, row, box, rear ? { g: true } : { l: left, r: !left },
      null, { x: w, y: h, z: depth })];
  }
  return [slidingFitting(db, product, item, row, point, nb)];
}

function fittingPlan(db, product, item, point) {
  const parts = planFittings(db, product, item, point);
  for (const { box, min, max } of parts) {
    if (!(box.sx > EPS && box.sy > EPS && box.sz > EPS)
      || box.l < -EPS || box.r > product.W + EPS || box.b < -EPS || box.t > product.H + EPS || box.g < -EPS || box.f > product.G + EPS) {
      throw new BuildError('В этом месте элемент не помещается');
    }
    for (const axis of ['x', 'y', 'z']) {
      if (box.size(axis) < min[axis] - EPS || (max[axis] > 0 && box.size(axis) > max[axis] + EPS)) {
        throw new BuildError('Размер проёма выходит за допустимые габариты элемента');
      }
    }
  }
  const box = new Box(Math.min(...parts.map((p) => p.box.l)), Math.max(...parts.map((p) => p.box.r)),
    Math.min(...parts.map((p) => p.box.b)), Math.max(...parts.map((p) => p.box.t)),
    Math.min(...parts.map((p) => p.box.g)), Math.max(...parts.map((p) => p.box.f)));
  return { parts, box, valid: true };
}

export function previewFitting(db, product, item, point) {
  try { return fittingPlan(db, product, item, point); }
  catch (error) { if (!(error instanceof BuildError)) throw error; return { valid: false, error: error.message }; }
}

export function placeFitting(project, db, product, item, point) {
  const { parts } = fittingPlan(db, product, item, point);
  const [{ adjustment, ...main }] = parts;
  if (adjustment) {
    const support = product.get(adjustment.id);
    movePart(db, product, support, 'x', adjustment.position);
    if (Math.abs(support.box.l - adjustment.position) >= EPS) throw new BuildError('Не удаётся подогнать ширину проёма');
  }
  const root = project.addPart(product, main);
  for (const { attach, ...part } of parts.slice(1)) {
    const added = project.addPart(product, attach === 'child' ? { ...part, parent: root.id } : part);
    if (attach === 'link') linkParts(root, added);
  }
  relayout(db, product);
  return root;
}

export function placeWallBracket(project, db, product, post) {
  opora(product, post);
  const bracket = project.addPart(product, postBracket(db, post, product.get(post.nb.z1).box.f));
  relayout(db, product);
  return bracket;
}

export function restoreFittings(db, product, catalog) {
  const items = (catalog.fill ?? []).flatMap((group) => group.children ?? []).flatMap((section) => section.items ?? []);
  for (const part of product.realParts()) {
    if (!part.data.fitting) continue;
    const item = items.find((entry) => entry.id === part.kind && entry.name.trim() === part.title);
    const axis = part.data.lengthAxis;
    if (axis && !part.min[axis]) {
      const limits = item && catalogSizeLimits(item);
      part.min[axis] = limits?.min[axis] || (part.data.rackRod ? db.get(part.kod)?.minW ?? 0 : 0);
    }
    loadKrep(db, product, part);
  }
}
