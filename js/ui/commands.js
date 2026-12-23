import { download } from './download.js';
import { drillingDialog } from './drilling-dialog.js';
import { canDrill } from '../core/drilling.js';
import { confirmDialog, h } from './dialogs.js';
import { DRAG_STEP, rootPart } from '../core/move.js';
import { canLockPart, KIND, POSTS } from '../core/model.js';
import { AXIS_SIDES } from '../core/geom.js';
import { isRoomLamp, roomAxisFixed, roomElementBox } from '../core/room.js';
import { bindTouchGestures } from './touch.js';
import { contractDialog } from './contract-dialog.js';
import { exportNpProject } from '../core/np-export.js';
import { NpImportError, importNpProject } from '../core/np-import.js';

const ARROWS = {
  ArrowLeft: ['x', -1], ArrowRight: ['x', 1],
  ArrowUp: ['y', 1], ArrowDown: ['y', -1],
};

export function bindCommands(app, viewport, panels) {
  const toast = document.getElementById('toast');
  let timer = 0;
  app.addEventListener('toast', (e) => {
    toast.textContent = e.detail;
    toast.classList.add('show');
    clearTimeout(timer);
    timer = setTimeout(() => toast.classList.remove('show'), 4500);
  });

  const fileInput = document.getElementById('file-open');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const { project, skipped, warnings } = importNpProject(new Uint8Array(await file.arrayBuffer()), app.db);
      app.loadProject(project);
      if (skipped) warnings.push(`Не загружено элементов: ${skipped}`);
      if (warnings.length) app.toast(warnings.join(' '));
    } catch (e) {
      if (!(e instanceof NpImportError)) console.error(e);
      app.toast(e instanceof NpImportError ? e.message : 'Файл проекта не прочитан: ' + e.message);
    }
  });
  const saveProject = async () => {
    if (!app.project.room) { app.toast('В проекте нет комнаты'); return; }
    const contract = await contractDialog(app.project.info, app.project.products.length);
    if (!contract) return;
    try {
      const saved = exportNpProject(app.project, app.db, contract);
      app.mutate(() => { app.project.info = saved.contract; });
      if (saved.webOnly) app.toast('Правки автоматических схем и конфликтные отверстия доступны только в Web. Для проверки используйте отчёт Excel.');
      download(saved.name, new Blob([saved.bytes], { type: 'application/zip' }));
    } catch (e) {
      console.error(e);
      app.toast('Не удалось сохранить проект: ' + e.message);
    }
  };

  const removeProduct = async (product = app.product) => {
    if (product && await confirmDialog('Удалить изделие', `Удалить изделие «${product.num}. ${product.title}»?`)) app.removeProduct(product);
  };
  const removeOtherProducts = async (product) => {
    const title = 'Удалить все изделия, кроме активного';
    if (await confirmDialog(title, `В комнате останется изделие «${product.num}. ${product.title}». Продолжить?`)) app.removeOtherProducts(product);
  };
  const outlineButton = document.getElementById('part-outline');
  const updateOutlineButton = () => {
    const { color, label } = viewport.partOutlineMode;
    outlineButton.title = `Обводка деталей · ${label}`;
    outlineButton.setAttribute('aria-pressed', String(color !== null));
    outlineButton.setAttribute('aria-label', outlineButton.title);
  };
  updateOutlineButton();
  const commands = {
    new: async () => { if (await confirmDialog('Новый проект', 'Текущий проект будет очищен.\nПродолжить?')) app.newProject(); },
    save: saveProject,
    open: () => fileInput.click(),
    undo: () => app.undo(),
    redo: () => app.redo(),
    delete: () => app.deleteSelected(),
    settings: () => panels.editProduct(),
    'remove-product': () => removeProduct(),
    'view-front': () => viewport.view('front'),
    'view-top': () => viewport.view('top'),
    'view-iso': () => viewport.view('iso'),
    'boundary-color': () => viewport.cycleBoundaryColor(),
    'part-outline': () => { viewport.cyclePartOutline(); updateOutlineButton(); },
    'part-drilling': () => drillingDialog(app, app.selected),
    'toggle-drilling': () => { viewport.showDrilling = !viewport.showDrilling; viewport.sync(); updateDrilling(); },
    'toggle-doors':  () => viewport.toggleDoors(),
    'toggle-walls': () => { viewport.showWalls = !viewport.showWalls; viewport.sync(); },
    'report-xlsx': async () => {
      const { exportReport } = await import('./xlsx.js');
      await exportReport(app, download);
    },
  };
  document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => commands[b.dataset.cmd]?.()));
  const editMenu = document.querySelector('#menubar [data-cmd="part-drilling"]');
  const marksMenu = document.querySelector('#menubar [data-cmd="toggle-drilling"]');
  const marksCheck = document.getElementById('drilling-marks');
  function updateDrilling() {
    editMenu.disabled = app.mode !== 'product' || !!app.placement || !canDrill(app.selected);
    marksCheck.checked = viewport.showDrilling;
    marksMenu.setAttribute('aria-pressed', String(viewport.showDrilling));
    marksMenu.textContent = viewport.showDrilling ? 'Скрыть метки присадки в 3D' : 'Показать метки присадки в 3D';
  }
  for (const event of ['change', 'mode', 'select', 'placement']) app.addEventListener(event, updateDrilling);
  updateDrilling();
  const undoButtons = document.querySelectorAll('[data-cmd="undo"]');
  const redoButtons = document.querySelectorAll('[data-cmd="redo"]');
  const updateHistory = () => {
    undoButtons.forEach((button) => { button.disabled = !app.canUndo; });
    redoButtons.forEach((button) => { button.disabled = !app.canRedo; });
  };
  for (const event of ['change', 'history', 'placement']) app.addEventListener(event, updateHistory);
  updateHistory();

  const menu = document.getElementById('context-menu');
  const canvas = viewport.renderer.domElement;
  bindTouchGestures(canvas, viewport);
  const closeMenu = () => { menu.hidden = true; menu.replaceChildren(); };
  const openMenu = (event, items) => {
    menu.replaceChildren(...items.map(([label, action, { checked, disabled } = {}]) => h('button', {
      role: checked == null ? 'menuitem' : 'menuitemcheckbox', ariaLabel: checked == null ? null : label,
      ariaChecked: checked == null ? null : String(checked),
      type: 'button', disabled,
      onclick: () => { closeMenu(); action(); },
    }, label)));
    menu.hidden = false;
    menu.style.left = Math.max(0, Math.min(event.clientX, window.innerWidth - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(0, Math.min(event.clientY, window.innerHeight - menu.offsetHeight)) + 'px';
    menu.querySelector('button:enabled')?.focus({ preventScroll: true });
  };
  const productMenu = (event, product) => openMenu(event, [
    ['Настройки изделия…', () => panels.editProduct(product)],
    ['Переместить в комнате', () => { app.activate(product.id, 'room'); app.setMoveMode(true); canvas.focus(); }],
    ['Удалить изделие…', () => removeProduct(product)],
  ]);
  document.addEventListener('contextmenu', (e) => {
    const target = e.target;
    if (target === document.activeElement && target.matches('input:not(:read-only), textarea:not(:read-only)')) return;
    e.preventDefault();
  }, { capture: true });
  app.addEventListener('scene-context', ({ detail: e }) => {
    const { target } = e;
    if (target?.roomId && app.editingRoom) {
      app.selectRoom(target.roomId);
      const element = app.roomSelected;
      if (!element) return;
      const lamp = app.project.room.activeLamp === element.id;
      openMenu(e, [
        ['Размеры и положение', () => panels.showPartPanel()],
        ...(isRoomLamp(element) ? [[lamp ? 'Выключить лампочку' : 'Включить лампочку', () => app.toggleRoomLamp(element)]] : []),
        ['Удалить элемент комнаты', commands.delete],
      ]);
      return;
    }
    const product = app.project.products.find((p) => p.id === target?.productId);
    if (!product) { closeMenu(); return; }
    const part = product.parts.get(target.partId);
    if (app.mode === 'room' || !part) { productMenu(e, product); return; }
    if (app.product !== product) return;
    if (!app.selectedIds.has(part.id)) app.select(part.id);
    const root = rootPart(product, part);
    const caption = app.selectedRoots.length > 1 ? 'Удалить выделенное' : root.kind === KIND.DOOR_ZONE ? 'Удалить дверь'
      : root !== part || root.children.length > 0 ? 'Удалить комплект' : 'Удалить деталь';
    const locks = canLockPart(part) ? part.stenDver === -1 ? [
      ['Блокировать частично', () => app.setPartLock(0)],
      ['Блокировать полностью', () => app.setPartLock(-9)],
    ] : [[part.stenDver === -9 ? 'Разблокировать [полностью]' : 'Разблокировать', () => app.setPartLock(-1)]] : [];
    openMenu(e, [
      ['Крепления и размеры', () => panels.showPartPanel()],
      ...(canDrill(part) ? [['Присадка детали…', () => drillingDialog(app, part)]] : []),
      ...(POSTS.has(root.kind) ? [['Добавить настенную колонну / трубу', () => app.addWallBracket(root)]] : []),
      ...locks,
      ...(root.kind === KIND.DOOR_ZONE ? [['Скрыть дверь', () => viewport.hideDoor(root)]] : []),
      [caption, commands.delete],
    ]);
  });
  const tabMenu = (event, product) => openMenu(event, [
      ['Сквозное изделие', () => app.setProductThrough(product, !product.through), { checked: product.through }],
      ['Настройки изделия…', () => panels.editProduct(product)],
      ['Копировать изделие', () => app.copyProduct(product)],
      ['Удалить изделие…', () => removeProduct(product)],
      ['Удалить все изделия, кроме активного', () => removeOtherProducts(product), { disabled: app.project.products.length < 2 }],
  ]);
  const tabContext = (e) => {
    const tab = e.target.closest('[data-product]');
    if (!tab) return;
    const id = Number(tab.dataset.product);
    const product = app.project.products.find((p) => p.id === id);
    if (!product || app.placement) { closeMenu(); return; }
    if (app.product !== product || app.mode !== 'product') app.activate(id);
    tabMenu(e, product);
  };
  document.getElementById('tabs').addEventListener('contextmenu', tabContext);
  document.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !menu.contains(e.target)) closeMenu();
  });
  window.addEventListener('resize', closeMenu);

  document.addEventListener('keydown', (e) => {
    if (!menu.hidden) {
      const buttons = [...menu.querySelectorAll('button:enabled')];
      const index = buttons.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        buttons[(index + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
      }
      return;
    }
    if (e.target.matches('input, select, textarea') || document.getElementById('modal-root').childElementCount) return;
    if (e.key === 'Delete') commands.delete();
    else if (e.key === 'Escape') app.cancelPlacement();
    else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyZ') {
      e.preventDefault();
      if (e.shiftKey) commands.redo();
      else commands.undo();
    }
    else if (e.target === viewport.renderer.domElement && Object.hasOwn(ARROWS, e.key) && !e.ctrlKey && !e.metaKey && !e.isComposing) {
      e.preventDefault();
      const [axis, direction] = ARROWS[e.key];
      const step = e.altKey ? 1 : DRAG_STEP;
      if (app.editingRoom) {
        const element = app.roomSelected;
        if (!element) return;
        const move = axis === 'x' && roomAxisFixed(element, 'x') || axis === 'y' && (e.shiftKey || roomAxisFixed(element, 'y')) ? 'z' : axis;
        const box = roomElementBox(app.project.room, element);
        app.moveRoomElement({ [move]: box[AXIS_SIDES[move][0]] + step * (axis === 'y' && move === 'z' ? -direction : direction) });
      } else if (app.mode === 'room' || app.moveMode) app.nudgeProduct(axis === 'y' && !e.shiftKey ? 'z' : axis, (axis === 'y' && !e.shiftKey ? -direction : direction) * step);
      else if (axis === 'y' && e.shiftKey) app.nudgeSelected('z', -direction * step);
      else app.nudgeSelected(axis, direction * step);
    }
  });
}
