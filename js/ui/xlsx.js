import { SIDE_LABEL } from '../core/geom.js';
import { projectReport, money } from '../core/report.js';
import { contractNumber } from '../core/contract.js';

const WIDTHS = { A: 7.5, B: 60, C: 19, D: 8, E: 8, F: 20, G: 11, H: 11, I: 11, J: 11, K: 7.5, L: 9, M: 12, N: 18 };
const THIN = { style: 'thin' };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const HEAD = ['№', 'Наименование', 'Артикул', 'Разм1', 'Разм2', 'Цвет', 'Доп1', 'Доп2', 'Доп3', 'Доп4', 'Ед Изм', 'Ко-во', 'Цена за единицу измерения', 'Цена'];
const LINE = '_'.repeat(180);
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAACxEAAAsRAX9kX5EAAAT+SURBVFhH7Zb7UxNXFMf9K9ZOf1Cplpe20oeZjrpA0aKA0KAtOlMFGkuFCkytM3bUVqajTjtLh0JAwEiBWggM4aVToNYZLVYKQoBCogyMPE0gYTcJG8Im2TxuZ7npJe6G59gpP/Q754fsOfee88nuuY8N2DrTBr7jv5YHCKwDvTAgtqt7RnzUJE5gO5X82Gr0AoCcT0folM8mtgQioz9Jcz4d4Y9bmdYO9GyKttkdc9JC0gsFGbklcE5ayFjZ8ckZ/swltTogrd5c3tibeL5+e9w1PLFUNaSfy/5BSANtjsgZHKUiU24GxxUkXWj46dZfWr2Zn1GgFQE5nK76u0/iM6sxnIhJqyxv7NVRFhhiOzqFKNDYjk44ZnJ69kZtd3RqBYYT8ZnVNb+qHU7XcwW8tAyQ2w0Udx6LjskwnEi+2NA3qOOPcDiooBAhDRXwOnA4eWP7BnWSrxoxnBAdk1W3qNxuXpzTUkBjWtP76XIMJ0IOFz1QjiG/i6JYZTd6pCWpQiD6xEk0gFV2uygKPbb1Trz14XUMJ2JPyzU6GvmhFgVq653wj5FiOCHOqDLMMNzbMptttQ30cQnpF0j6BSEm5sdyIRBTXAKjDmUP6RdE+gXSxyU2Rb3bzLWRibbCBgiIye9Sa73r+gbqHZjyi8yFf4Kxstxb0WiobTu8Sxp27XWRJADAfq9VCMS2tXOzSNKwa6+3n9q63aXRAABsdkfcae71v3Igt39IvxQQY2VFCVzT+EdLp42e5rXW1AmrGsMPOFRqprhEGGIKrzvUj40RUcKQtaYO5tRRFvgRRAmyufm/7RuoQP4IwwkMJ/IqOqAHAGA+c06Yem1mPnMOpc2r6IC1CuSPoMcHUHhyGRw0OT2LZhp3vytMvTYzvBOO0k6Rs7BWhKQcenwAvRSWjeFEUGwBmgZY1rgnQph6bWbcE+G22VDuwEP5GE68HP49fPQBtDGUQ341Kg/NgUvMnJopzL5aM59KhwsNaXmgsCTPJ0PbMRJTdIPcHCAssxIjNwcwhTJuq/XS5LTnk4UmlkKPDyDpP40m9WpqJPv9Vir4TWG9pY3a8Tbb+gc/FwD5lZ4FhGr5ALIw9pAjRRhObDuYpzfwXxJ33xgeNYZHCqsuZsZ90c7RhY0eSW/wLPs3Pii2MHbo9AEEAOhSazftz+G26cwqluUfSbClVshkDHuP1zRQdtYpzqjCcGLT/hyl12btGwgA8LBn3D+aw0/4omZmdmFRIFkuf4uqGnaKTDHx8Lfp0GHDThEKWS5d5s8EwGyxHz2rgEvnYc+4d2hRIACARkfHpFXCnbS97xkvSid/Sp84yRSXONRPgIu7TtCSVPrjU1zM7XYMDDIlZZzH65SF6lJr4UkQmXJzTGviRZcC4g4jl1ve1P+a+BqGEymXbg2McIcXinmP5N5Z1hVL1hWeEzgXvrhqSJ+SdZu7Phwp+vl2n8vl4/6xDBCUnXVWt6iiUis2hnJdVflLv4m28gctBjTfvPKm/tj5o1ScUVXVrPLZl1ArAkLS6GiZQpl0oSE4rgBPLP38u5ayht677cOqIf3E1MzEkMak0WunzX2Duvudozdqu89m39knKd96MPejL+tkCuVK7terA0Jyu8GIxvjbn8MyhfLr/HsZV5uTLzaIEmSiBFni+fr0q03fFP5eVN3V/GBoTGvyeTNcTGsE+vf0P9Byeg5o/WjdAf0NNeGAol+rifAAAAAASUVORK5CYII=';
const toNum = (text) => { const n = Number(String(text).replace(',', '.')); return text !== '' && Number.isFinite(n) ? n : null; };

export function buildWorkbook(app) {
  const { db, project } = app;
  const report = projectReport(db, project);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('1', { pageSetup: { margins: { left: 0.66, right: 0.66, top: 0.74, bottom: 0.74, header: 0.3, footer: 0.3 } } });
  ws.getRow(1).hidden = true;
  ws.addImage(wb.addImage({ base64: LOGO, extension: 'png' }), { tl: { col: 0, row: 0 }, ext: { width: 48, height: 32 } });
  for (const [col, width] of Object.entries(WIDTHS)) ws.getColumn(col).width = width;
  let y = 3;

  const band = (from, to, text, { size = 12, bold = false, italic = false, align = 'left', border = false, color, height } = {}) => {
    if (from !== to) ws.mergeCells(`${from}${y}:${to}${y}`);
    const cell = ws.getCell(`${from}${y}`);
    cell.value = text;
    cell.font = { name: 'Times New Roman', size, bold, italic, color: color ? { argb: color } : undefined };
    cell.alignment = { horizontal: align, vertical: 'middle', wrapText: border };
    if (border) {
      const a = from.charCodeAt(0);
      const b = to.charCodeAt(0);
      for (let c = a; c <= b; c++) ws.getCell(`${String.fromCharCode(c)}${y}`).border = BORDER;
    }
    if (height) ws.getRow(y).height = height;
    return cell;
  };

  const info = project.info ?? {};
  const text = (...parts) => parts.filter((part) => part && part !== '_').join(' ');
  band('A', 'N', `НОМЕР ДОГОВОРА: ${contractNumber(info)}`, { size: 14, bold: true, align: 'center' }); y++;
  for (const [label, value] of [['Адрес', text(info.city, info.street, info.house && `д. ${info.house}`, info.flat && `кв. ${info.flat}`)],
    ['Телефон', text(info.phone)], ['Контактное лицо', text(info.surname, info.name, info.patronymic)],
    ['Менеджер компании', text(info.prodavec)], ['Дополнительно', text(info.note)]]) {
    band('A', 'N', `${label} ___________${value}${LINE}`, { size: 14, bold: true, italic: true }); y++;
  }
  y++;
  const detailsHeader = () => {
    band('A', 'N', 'Детали', { bold: true, align: 'center', height: 25 }); y++;
    HEAD.forEach((text, i) => band(String.fromCharCode(65 + i), String.fromCharCode(65 + i), text, { align: 'center', border: true }));
    y++;
  };
  const detailRow = ({ cells, type, operations = [] }) => {
    const [num, name, art, s1, s2, color, unit, qty, price] = cells;
    const sub = type === 'sub';
    const style = { size: sub ? 10 : 12, italic: sub, border: true };
    const weight = unit === 'кг' && toNum(s1) != null;
    const q = weight ? toNum(qty) * toNum(s1) : toNum(qty);
    const p = toNum(price);
    band('A', 'A', !sub && /^\d+$/.test(num) ? Number(num) : num, { ...style, align: sub ? 'right' : 'center' });
    band('B', 'B', sub ? name.split('Паз ')[0] : name, { ...style });
    band('C', 'C', art, { ...style });
    band('D', 'D', weight ? '' : toNum(s1) ?? s1, { ...style, align: 'right' });
    band('E', 'E', toNum(s2) ?? s2, { ...style, align: 'right' });
    band('F', 'F', color, { ...style, align: 'center' });
    [...'GHIJ'].forEach((c, i) => band(c, c, operations[i] ?? '', { ...style, align: 'center' }));
    band('K', 'K', !sub && unit === 'к-т' ? 'шт.' : unit, { ...style, align: 'center' });
    band('L', 'L', q ?? qty, { ...style, align: 'right' });
    band('M', 'M', q && p != null ? Math.round(p / q) : '', { ...style, align: 'right' });
    band('N', 'N', p ?? price, { ...style, align: 'right' }).numFmt = '0.00';
    y++;
  };
  const totalRow = (label, value, color) => {
    band('A', 'M', label, { bold: true, align: 'right', color });
    band('N', 'N', value, { bold: true, align: 'right', color });
    y += 2;
  };

  for (const block of report.blocks) {
    if (!block.rows.length) continue;
    detailsHeader();
    for (const row of block.rows) {
      if (row.type === 'sub' && row.cells[8] === '0,00') continue;
      detailRow(row);
    }
    totalRow('СТОИМОСТЬ МАТЕРИАЛА', `${money(block.total)} руб.`);
  }
  totalRow('ИТОГО: ', `${money(report.total)} руб.`, 'FFFF0000');
  function drillingSheet(key, title, conflicts = false) {
    const ops = report.blocks.flatMap(block => (block[key] ?? []).map(row => ({ product: block.product, row })));
    if (!ops.length) return;
    if (conflicts) band('A', 'N', 'Внимание: операции с конфликтами не включены в присадку и её стоимость. См. лист «Конфликты присадки».',
      { bold: true, color: 'FF9C5700' });
    const sheet = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      ['№ изделия', 12], ['Изделие', 28], ['ID детали', 12], ['Деталь', 32], ['Грань', 12],
      ['U, мм', 12], ['V, мм', 12], ['Ø, мм', 12], ['Глубина, мм', 16], ['Сквозное', 12], ['Источник', 36], ['Количество', 15],
      ...(conflicts ? [['Причина исключения', 60]] : []), ['Позиция', 14],
    ].map(([header, width]) => ({ header, width }));
    sheet.getRow(1).font = { bold: true };
    sheet.autoFilter = conflicts ? 'A1:N1' : 'A1:M1';
    for (const { product, row } of ops) sheet.addRow([product.num, product.title, row.partId, row.title,
      SIDE_LABEL[row.face] ?? row.face, row.u, row.v, row.diameter, row.depth, row.through ? 'Да' : 'Нет',
      row.source ?? (row.manual ? 'Вручную' : ''), row.qty, ...(conflicts ? [row.reason] : []), row.position ?? '']);
  }
  drillingSheet('drilling', 'Присадка');
  drillingSheet('drillingConflicts', 'Конфликты присадки', true);
  return wb;
}

export async function exportReport(app, download) {
  if (!app.project.products.length) { app.toast('В проекте нет изделий'); return; }
  try {
    const data = await buildWorkbook(app).xlsx.writeBuffer();
    const number = contractNumber(app.project.info);
    download(`${number ? number + ' - ' : ''}ДЕТАЛИРОВКА.xlsx`, new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  } catch (error) { app.toast(`Не удалось сформировать деталировку Excel: ${error.message}`); }
}
