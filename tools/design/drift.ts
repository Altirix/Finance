/* Runs inside the browser page: Playwright sends each function's source, so none uses another. */

/** The PNG as WebP, both base64. */
export async function toWebp(png: string): Promise<string> {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext('2d')?.drawImage(image, 0, 0);
  return canvas.toDataURL('image/webp', 0.85).split(',')[1] ?? '';
}

/**
 * How much of two pictures differs, in percent, as Balance measures it: the share of 6-pixel
 * cells with a pixel that has no close match within one pixel in the other picture. So smooth
 * edges do not count, and a part that moved by two pixels does.
 */
export async function driftOf(pictures: { app: string; board: string }): Promise<number> {
  const CELL = 6;
  const CLOSE = 40;
  const load = async (png: string) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('No canvas');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  };
  const [app, board] = [await load(pictures.app), await load(pictures.board)];
  const { width, height } = board;
  if (app.width !== width || app.height !== height) return 100;
  const matched = (from: ImageData, to: ImageData, x: number, y: number) => {
    const i = (y * width + x) * 4;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy += 1) {
      for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx += 1) {
        const j = (yy * width + xx) * 4;
        const off = [0, 1, 2].some(
          (c) => Math.abs((from.data[i + c] ?? 0) - (to.data[j + c] ?? 0)) > CLOSE,
        );
        if (!off) return true;
      }
    }
    return false;
  };
  const cells = new Set<number>();
  const across = Math.ceil(width / CELL);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const cell = Math.floor(y / CELL) * across + Math.floor(x / CELL);
      if (cells.has(cell)) continue;
      if (!matched(app, board, x, y) || !matched(board, app, x, y)) cells.add(cell);
    }
  }
  return Math.round((1000 * cells.size) / (across * Math.ceil(height / CELL))) / 10;
}

/** The screen as it stands, as the markup of a board: nothing runs in it. */
export function markupNow(): string {
  for (const input of document.querySelectorAll('input')) {
    input.setAttribute('value', input.value);
    input.toggleAttribute('checked', input.checked);
    input.removeAttribute('autofocus');
  }
  const body = document.body.cloneNode(true) as HTMLElement;
  for (const gone of body.querySelectorAll('script, link, .boot')) gone.remove();
  return body.innerHTML;
}

/** Every style the app has loaded. */
export function stylesNow(): string {
  return [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
    .join('\n');
}
