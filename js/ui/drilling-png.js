const MAX_SIDE = 8192, MAX_PIXELS = 16 * 1024 * 1024;

// Render the complete SVG viewBox, independently of the scrolled dialog and screen DPI.
export async function sheetPng(svg) {
  const box = svg?.viewBox?.baseVal;
  const w = Math.ceil(box?.width), h = Math.ceil(box?.height);
  if (!(w > 0 && h > 0 && w <= MAX_SIDE && h <= MAX_SIDE && w * h <= MAX_PIXELS))
    throw new Error('Недопустимый размер чертежа. Уменьшите зум и повторите экспорт.');
  const scale = Math.min(2, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w*h)));
  const width = Math.floor(w * scale), height = Math.floor(h * scale);
  const copy = svg.cloneNode(true);
  copy.removeAttribute('style');
  copy.querySelector?.('[data-cnc-anchors]')?.remove();
  copy.setAttribute('width', width);
  copy.setAttribute('height', height);
  const xml = new XMLSerializer().serializeToString(copy);
  const image = new Image();
  const url = URL.createObjectURL(new Blob([xml], {type:'image/svg+xml;charset=utf-8'}));
  let canvas;
  try {
    await new Promise((ok, fail) => {
      image.onload = ok;
      image.onerror = () => fail(new Error('Браузер не смог прочитать чертёж.'));
      image.src = url;
    });
    canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Браузер не поддерживает рисование на холсте.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png?.size || png.type !== 'image/png') throw new Error('Браузер не смог сформировать PNG.');
    return png;
  } finally {
    URL.revokeObjectURL(url);
    image.onload = image.onerror = null;
    if (canvas) canvas.width = canvas.height = 0;
  }
}
