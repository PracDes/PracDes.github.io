const pad = (n, width = 2) => String(n).padStart(width, '0');

export const formatDate = (date) => `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
export const formatDateTime = (date) => `${formatDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;

export function parseDate(text) {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const date = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return date.getDate() === Number(m[1]) && date.getMonth() === Number(m[2]) - 1 ? date : null;
}

export const FORBIDDEN_CHARS = /[~@/\\#$%^&*|`"<>?:.]/g;
export const CITIES = ['Краснодар', 'Анапа', 'Геленджик', 'Славянск-на-Кубани', 'Сочи', 'Туапсе'];

const LINES = ['day', 'month', 'salon', 'number', 'count', 'surname', 'street', 'phone', 'note', null, 'mountDate', 'house',
  'entrance', 'flat', 'name', 'patronymic', 'city', 'created', 'task', null, 'floor'];

export function newContract(productCount = 0, now = new Date()) {
  return {
    day: pad(now.getDate()), month: pad(now.getMonth() + 1), salon: '000', number: '01', count: pad(productCount), task: pad(productCount),
    surname: '_', name: '_', patronymic: '_', city: '', street: '', house: '', entrance: '', floor: '', flat: '',
    phone: '', mountDate: '', note: '', created: formatDate(now),
    final: false, allInOne: true, joint: false, carton: false, corporate: false, servicePack: true, noPremiumPack: false,
    promo: false, hideDiscount: false, legal: false, tehnolog: '', prodavec: '',
  };
}

export const showsTask = (contract, productCount) => productCount === 1 || contract.allInOne;

const filled = (text) => text !== '' && text !== '_';
const endFix = (text) => text.endsWith(' ') ? text.slice(0, -1) + '_' : text;

export function contractNumber(contract) {
  return filled(contract?.day ?? '') && contract.day !== '0'
    ? [contract.day, contract.month, contract.salon, contract.number, contract.count].join(' ') : '';
}

export function normalizeContract(contract, productCount, now = new Date()) {
  const c = Object.fromEntries(Object.entries(contract).map(([key, value]) => [key, typeof value === 'string' ? endFix(value) : value]));
  for (const key of ['surname', 'name', 'patronymic']) if (!c[key]) c[key] = '_';
  if (c.legal) { c.name = '_'; c.patronymic = '_'; }
  if (!parseDate(c.created)) c.created = formatDate(now);
  c.task = showsTask(c, productCount) && /^\d+$/.test(c.task) && Number(c.task) > 0 ? pad(Number(c.task)) : '0';
  return c;
}

export function contractErrors(contract, productCount) {
  const c = contract;
  const errors = [];
  if (c.day.length !== 2) errors.push('Не верный День');
  if (c.month.length !== 2) errors.push('Не верный Месяц');
  if (c.salon.length !== 3 && c.salon.length !== 4) errors.push('Не верный Код. под.');
  if (c.number.length !== 2) errors.push('Не верный Догов.');
  if (c.count.length !== 2) errors.push('Не верное Кол-во');
  for (const [key, label] of [['day', 'День'], ['month', 'Месяц'], ['salon', 'Код. под.'], ['number', 'Догов.'], ['count', 'Кол-во']]) {
    if (!filled(c[key])) errors.push(label);
  }
  if (showsTask(c, productCount) && /^\d+$/.test(c.count) && /^\d+$/.test(c.task) && Number(c.count) < Number(c.task)) {
    errors.push('Кол-во изделий договора меньше кол-ва изделий в заказе!');
  }
  if (c.final) {
    const required = [['surname', 'Фамилия'], ...(c.legal ? [] : [['name', 'Имя'], ['patronymic', 'Отчество']]), ['street', 'Улица'],
      ['phone', 'Телефон'], ['mountDate', 'Дата монтажа'], ['house', 'Дом'], ['entrance', 'Подъезд'], ['flat', 'Квартира'],
      ['floor', 'Этаж'], ['city', 'Город']];
    for (const [key, label] of required) if (!filled(c[key])) errors.push(label);
    if (!parseDate(c.created)) errors.push('Дата создания');
  }
  return errors;
}

export const contractYear = (contract) => String((parseDate(contract.created) ?? new Date()).getFullYear());

export function contractFolder(contract) {
  const c = contract;
  const count = c.task !== '0' ? c.task : c.count;
  return `${contractYear(c)} ${c.day} ${c.month} ${c.salon} ${c.number} ${count} ${c.surname} ${c.name[0]} ${c.patronymic[0]}`;
}

export function contractLines(contract, { units, cehNumbers, dbVersion, dbDate, now = new Date() }) {
  const c = contract;
  const lines = LINES.map((key) => key ? c[key] : '');
  lines[9] = String(units);
  lines[19] = c.final ? 'Готовый' : 'Временный';
  lines.push(c.allInOne ? 'Объединенный' : 'Обычный', c.tehnolog, c.prodavec, dbDate, dbVersion, contractYear(c) + ' ',
    c.joint ? 'Объединенный договор' : 'Обычный договор', ' ', c.promo ? 'АКЦИЯ' : '-', c.hideDiscount ? 'Не выводить скидку' : '-',
    c.legal ? 'Юр лицо' : 'Физ лицо', formatDate(now), cehNumbers);
  return lines;
}

export function parseContract(lines, productCount) {
  const at = (i) => lines[i] ?? '';
  const c = newContract(productCount);
  LINES.forEach((key, i) => { if (key && i < lines.length) c[key] = at(i); });
  return Object.assign(c, {
    final: at(19) === 'Готовый', allInOne: at(21) === 'Объединенный', tehnolog: at(22), prodavec: at(23),
    joint: at(27) === 'Объединенный договор', promo: at(29) === 'АКЦИЯ', hideDiscount: at(30) === 'Не выводить скидку',
    legal: at(31) === 'Юр лицо',
  });
}

export function cehNumbers(products) {
  const all = products.map((p) => String(p.cutNote ?? '')).filter((n) => n.trim() !== '');
  const text = [...new Set(all)].join(', ');
  const last = all.filter((n) => n !== all[0]).at(-1);
  return last && text.length + 2 > 21 ? `${all[0]} - ${last}` : text;
}