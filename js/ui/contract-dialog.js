import { h, openModal } from './dialogs.js';
import { CITIES, FORBIDDEN_CHARS, contractErrors, formatDate, newContract, showsTask } from '../core/contract.js';

const NUMBER_FIELDS = [['day', 'День', 2], ['month', 'Месяц', 2], ['salon', 'Код. под.', 4], ['number', 'Догов.', 2], ['count', 'Кол-во', 2]];
const FLAGS = [
  ['allInOne', 'Объединенные пакеты отчетов'], ['joint', 'Объединенный договор'], ['carton', 'Упаковывать в картон', 'promo', 'Проект по акции'],
  ['corporate', 'Корпоративный', 'noPremiumPack', 'Без прем. упаковки'], ['servicePack', 'Сервис пакет', 'hideDiscount', 'Не выводить скидку'],
];

export function contractDialog(contract, productCount) {
  return new Promise((resolve) => {
    const fresh = newContract(productCount);
    const c = { ...fresh, ...contract };
    if (c.day === '0') c.count = fresh.count;
    if (!(Number(c.task) >= 1)) c.task = fresh.task;
    const updates = [];
    const refresh = () => { for (const update of updates) update(); };
    const error = h('div', { class: 'error', role: 'alert', hidden: true });

    const input = (key, { date = false, maxLength, list, label } = {}) => {
      const control = h('input', { type: 'text', value: c[key], maxLength, ariaLabel: label, oninput: () => {
        if (!date) control.value = control.value.replace(FORBIDDEN_CHARS, '');
        c[key] = control.value;
        if (key === 'day' || key === 'month') c.created = formatDate(new Date());
        refresh();
      } });
      if (list) control.setAttribute('list', list);
      updates.push(() => { if (document.activeElement !== control) control.value = c[key]; });
      return control;
    };
    const row = (label, ...controls) => h('label', { class: 'contract-row' }, h('span', {}, label), ...controls);
    const check = (key, label) => {
      if (!key) return h('span');
      const box = h('input', { type: 'checkbox', onchange: () => {
        c[key] = box.checked;
        if (key === 'joint' && c.joint) c.allInOne = true;
        if (key === 'allInOne' && !c.allInOne) c.joint = false;
        refresh();
      } });
      updates.push(() => { box.checked = c[key]; });
      return h('label', { class: 'contract-flag' }, box, label);
    };
    const toggle = (caption, active, onclick) => {
      const button = h('button', { type: 'button', onclick: () => { onclick(); refresh(); } }, caption);
      updates.push(() => { button.classList.toggle('active', active()); button.setAttribute('aria-pressed', String(active())); });
      return button;
    };

    const status = h('button', { type: 'button', class: 'contract-status', title: 'Временный / готовый договор',
      onclick: () => { c.final = !c.final; refresh(); } });
    updates.push(() => {
      status.textContent = c.final ? 'ДОГОВОР ГОТОВЫЙ' : 'ДОГОВОР ВРЕМЕННЫЙ';
      status.classList.toggle('final', c.final);
    });
    const mirrors = NUMBER_FIELDS.slice(0, 4).map(([key, label]) => {
      const mirror = h('input', { type: 'text', readOnly: true, tabIndex: -1, ariaLabel: `Задание: ${label}` });
      updates.push(() => { mirror.value = c[key]; });
      return mirror;
    });
    const task = h('div', { class: 'contract-row contract-numbers' }, h('span', {}, 'Задание №:'), mirrors,
      input('task', { maxLength: 2, label: 'Задание: кол-во' }));
    updates.push(() => { task.hidden = !showsTask(c, productCount); });
    const surname = h('span');
    const address = h('h3');
    const personal = [row('Имя', input('name')), row('Отчество', input('patronymic'))];
    updates.push(() => {
      surname.textContent = c.legal ? 'Назв. оргонизации' : 'Фамилия';
      address.textContent = c.legal ? 'Адрес установки' : 'Адрес';
      for (const item of personal) item.hidden = c.legal;
    });

    const body = h('div', { class: 'contract-form' },
      h('div', { class: 'contract-flags' }, FLAGS.flatMap(([a, aLabel, b, bLabel]) => [check(a, aLabel), check(b, bLabel)])),
      status,
      h('div', { class: 'contract-row contract-numbers contract-captions' }, h('span'), NUMBER_FIELDS.map(([, label]) => h('span', {}, label))),
      h('div', { class: 'contract-row contract-numbers' }, h('span', {}, 'Договор №:'),
        NUMBER_FIELDS.map(([key, label, maxLength]) => input(key, { maxLength, label }))),
      task,
      h('div', { class: 'contract-row' }, h('span', {}, 'Заказчик'),
        h('div', { class: 'contract-person' },
          toggle('Физ. лицо', () => !c.legal, () => { c.legal = false; }),
          toggle('Юр. лицо', () => c.legal, () => { c.legal = true; c.name = '_'; c.patronymic = '_'; }))),
      h('label', { class: 'contract-row' }, surname, input('surname')),
      personal,
      address,
      row('Город', input('city', { list: 'contract-cities' }), h('datalist', { id: 'contract-cities' }, CITIES.map((city) => h('option', { value: city })))),
      row('Улица', input('street')),
      h('div', { class: 'contract-pair' }, row('Дом', input('house')), row('Подъезд', input('entrance'))),
      h('div', { class: 'contract-pair' }, row('Этаж', input('floor')), row('Квартира', input('flat'))),
      row('Телефон', input('phone')),
      row('Дата монтажа', input('mountDate', { date: true })),
      row('Дополнительно', input('note')),
      row('Дата создания', input('created', { date: true })),
      error);
    refresh();
    openModal({
      className: 'contract-modal', title: 'Договор', body, onClose: (result) => resolve(result ?? null),
      footer: (close) => h('button', { class: 'primary', onclick: () => {
        const errors = contractErrors(c, productCount);
        if (!errors.length) { close(c); return; }
        error.textContent = 'Заданы не все позиции! Необходимо задать:\n' + errors.join('\n');
        error.hidden = false;
        error.scrollIntoView({ block: 'nearest' });
      } }, 'Сохранить'),
    });
    body.querySelector('input[type=text]:not([readonly])')?.focus();
  });
}
