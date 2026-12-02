/**
 * Pixel metrics for one rendered slide picture, the half of the quality gate that looks at what a person sees: how much of
 * the content area is blank, the largest blank rectangle, how dense the content is, and whether text runs against the slide
 * edge or the footer line. Pure Node, no dependency; the picture comes from PowerPoint (render-deck-png.ps1).
 *
 * A grid cell is "ink" when enough of its pixels differ strongly from the cell's own dominant color (text and lines do; a flat
 * fill, a soft card border, or a gradient does not). A cell is "blank" when it is flat and either the page color or white (an
 * empty card is as blank as empty page). Flat bands, circles, and dark panels are decoration, so they are neither.
 */

export const PX = { cellIn: 0.125, inkFraction: 0.02, inkDistance: 90, blankDistance: 30, whiteLuma: 238 };

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

/** The grid of cells for a picture: each cell's dominant color and whether it holds ink. */
export function cellGrid(image, { cellIn = PX.cellIn } = {}) {
  const ppi = image.width / 13.333;
  const cell = Math.max(4, Math.round(cellIn * ppi));
  const cols = Math.floor(image.width / cell);
  const rows = Math.floor(image.height / cell);
  const cells = new Array(rows * cols);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const counts = new Map();
      for (let y = row * cell; y < (row + 1) * cell; y += 1) {
        for (let x = col * cell; x < (col + 1) * cell; x += 1) {
          const i = (y * image.width + x) * 3;
          const key = ((image.data[i] >> 3) << 10) | ((image.data[i + 1] >> 3) << 5) | (image.data[i + 2] >> 3);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
      }
      let bestKey = 0;
      let best = -1;
      for (const [key, n] of counts) if (n > best) { best = n; bestKey = key; }
      const mode = [((bestKey >> 10) & 31) << 3, ((bestKey >> 5) & 31) << 3, (bestKey & 31) << 3];
      let far = 0;
      for (let y = row * cell; y < (row + 1) * cell; y += 1) {
        for (let x = col * cell; x < (col + 1) * cell; x += 1) {
          const i = (y * image.width + x) * 3;
          const d = Math.abs(image.data[i] - mode[0]) + Math.abs(image.data[i + 1] - mode[1]) + Math.abs(image.data[i + 2] - mode[2]);
          if (d > PX.inkDistance) far += 1;
        }
      }
      cells[row * cols + col] = { mode, ink: far / (cell * cell) >= PX.inkFraction };
    }
  }
  return { cells, cols, rows, cell, ppi };
}

/** The largest all-true rectangle of a boolean grid (rows x cols), by the histogram method; returns its cell count. */
export function largestRectangle(flags, cols, rows) {
  const heights = new Array(cols).fill(0);
  let best = 0;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) heights[col] = flags[row * cols + col] ? heights[col] + 1 : 0;
    const stack = [];
    for (let col = 0; col <= cols; col += 1) {
      const h = col === cols ? 0 : heights[col];
      let start = col;
      while (stack.length && stack[stack.length - 1].h >= h) {
        const top = stack.pop();
        best = Math.max(best, top.h * (col - top.start));
        start = top.start;
      }
      stack.push({ h, start });
    }
  }
  return best;
}

/**
 * Measure one slide picture. `box` is the content area in inches (left, right, top, bottom); `first` marks the cover, which is
 * full-bleed by design and so is not held to the edge rule.
 */
export function analyzeSlide(image, { first = false, box = { left: 0.6, right: 12.73, top: 1.45, bottom: 6.9 }, footerGap = [7.03, 7.1] } = {}) {
  const grid = cellGrid(image);
  const { cells, cols, rows, ppi, cell } = grid;
  const toCol = (inches) => Math.max(0, Math.min(cols, Math.round((inches * ppi) / cell)));
  const toRow = (inches) => Math.max(0, Math.min(rows, Math.round((inches * ppi) / cell)));
  const c0 = toCol(box.left);
  const c1 = toCol(box.right);
  const r0 = toRow(box.top);
  const r1 = toRow(box.bottom);
  const w = c1 - c0;
  const h = r1 - r0;

  // The page color: the most common flat color inside the content area.
  const tally = new Map();
  for (let r = r0; r < r1; r += 1) {
    for (let c = c0; c < c1; c += 1) {
      const cellAt = cells[r * cols + c];
      if (cellAt.ink) continue;
      const key = cellAt.mode.join(",");
      tally.set(key, (tally.get(key) || 0) + 1);
    }
  }
  let page = [255, 255, 255];
  let most = -1;
  for (const [key, n] of tally) if (n > most) { most = n; page = key.split(",").map(Number); }
  const near = (a, b, d) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= d;

  const blank = new Array(w * h).fill(false);
  let inkCells = 0;
  let blankCells = 0;
  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      const cellAt = cells[(r0 + r) * cols + (c0 + c)];
      if (cellAt.ink) inkCells += 1;
      else if (near(cellAt.mode, page, PX.blankDistance) || luma(...cellAt.mode) >= PX.whiteLuma) {
        blank[r * w + c] = true;
        blankCells += 1;
      }
    }
  }
  const total = Math.max(1, w * h);

  // Ink against the slide edge (not the cover, not a dark full-bleed slide) and in the gap above the footer line.
  const dark = luma(...page) < 90;
  let edgeInk = 0;
  if (!first && !dark) {
    const edge = Math.max(1, Math.round((0.28 * ppi) / cell));
    const top = Math.max(1, Math.round((0.15 * ppi) / cell));
    for (let r = top; r < rows - 1; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if ((c < edge || c >= cols - edge) && cells[r * cols + c].ink) edgeInk += 1;
      }
    }
  }
  let footerInk = 0;
  if (!dark) {
    // Pixel rows, not cells: a callout stripe may end just above the footer text, but nothing may run into its band.
    const y0 = Math.round(footerGap[0] * ppi);
    const y1 = Math.round(footerGap[1] * ppi);
    for (let y = y0; y < y1 && y < image.height; y += 1) {
      let differing = 0;
      for (let x = Math.round(box.left * ppi); x < Math.round(box.right * ppi); x += 1) {
        const i = (y * image.width + x) * 3;
        if (Math.abs(image.data[i] - page[0]) + Math.abs(image.data[i + 1] - page[1]) + Math.abs(image.data[i + 2] - page[2]) > PX.inkDistance) differing += 1;
      }
      if (differing >= 4) footerInk += 1;
    }
  }

  return {
    density: inkCells / total,
    blank: blankCells / total,
    largestBlank: largestRectangle(blank, w, h) / total,
    edgeInk,
    footerInk,
    page,
    dark,
  };
}

/**
 * The verdict for a deck from its slides' metrics (`{ number, density, blank, largestBlank, edgeInk, footerInk, dark }`).
 * The numbers are in `reference/deck-profile.json` under `visual`, measured from the reference decks' rendered pictures.
 */
export function judgeDeck(slides, profile) {
  const v = profile.visual;
  const body = slides.filter((s) => !s.first);
  const reasons = [];
  const failing = [];
  for (const s of body) {
    const why = [];
    if (s.largestBlank > v.maxLargestBlank) why.push(`a blank block takes ${Math.round(s.largestBlank * 100)}% of the content area (limit ${Math.round(v.maxLargestBlank * 100)}%)`);
    if (s.density < v.minDensity && !s.dark) why.push(`content density ${s.density.toFixed(2)} is under ${v.minDensity}`);
    if (s.edgeInk > 0) why.push("text or lines touch the slide edge");
    if (s.footerInk > 0) why.push("content runs into the footer line");
    if (why.length) {
      failing.push(s.number);
      reasons.push(`slide ${s.number}: ${why.join("; ")}`);
    }
  }
  const avg = (key) => (body.length ? body.reduce((a, s) => a + s[key], 0) / body.length : 0);
  const summary = { density: avg("density"), blank: avg("blank"), largestBlank: avg("largestBlank") };
  if (summary.largestBlank > v.maxAverageLargestBlank) reasons.push(`on average the largest blank block takes ${Math.round(summary.largestBlank * 100)}% of the content area (limit ${Math.round(v.maxAverageLargestBlank * 100)}%)`);
  if (summary.density < v.minAverageDensity) reasons.push(`average content density ${summary.density.toFixed(2)} is under ${v.minAverageDensity}`);
  if (summary.blank > v.maxAverageBlank) reasons.push(`${Math.round(summary.blank * 100)}% of the content area is blank on average (limit ${Math.round(v.maxAverageBlank * 100)}%)`);
  return { pass: reasons.length === 0, reasons, failing, summary };
}
