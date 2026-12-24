// Printing: turning the developed picture the right way up, burning in the orange date
// stamp, and adding a border (white, instant print or a 35 mm film strip).

export type FrameStyle = "none" | "white" | "instant" | "film";
export type DateFormat = "ymd" | "dmy" | "mdy";

export interface StampOptions {
  on: boolean;
  format: DateFormat;
  /** Print the year as '98 instead of this year. */
  retro: boolean;
  color: "orange" | "red" | "yellow";
}

const STAMP_COLORS = {
  orange: { fill: "#ff8f2a", glow: "rgba(255,110,20,0.85)" },
  red: { fill: "#ff4a32", glow: "rgba(255,40,20,0.85)" },
  yellow: { fill: "#ffd23f", glow: "rgba(255,190,40,0.85)" },
};

/** The stamp text for a date, e.g. "'26 12 24". */
export function stampText(d: Date, o: Pick<StampOptions, "format" | "retro">): string {
  const yy = "'" + (o.retro ? "98" : String(d.getFullYear() % 100).padStart(2, "0"));
  const mm = String(d.getMonth() + 1).padStart(2, " ");
  const dd = String(d.getDate()).padStart(2, " ");
  if (o.format === "dmy") return `${dd} ${mm} ${yy}`;
  if (o.format === "mdy") return `${mm} ${dd} ${yy}`;
  return `${yy} ${mm} ${dd}`;
}

// Seven-segment digits: segments a b c d e f g.
const DIGITS: Record<string, string> = {
  "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg",
  "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg",
};

function segment(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, t: number): void {
  // A long hexagon from (x0,y0) to (x1,y1), thickness t.
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy * (t / 2);
  const ny = ux * (t / 2);
  const k = t / 2;
  ctx.moveTo(x0 + ux * 0.15 * k, y0 + uy * 0.15 * k);
  ctx.lineTo(x0 + ux * k + nx, y0 + uy * k + ny);
  ctx.lineTo(x1 - ux * k + nx, y1 - uy * k + ny);
  ctx.lineTo(x1 - ux * 0.15 * k, y1 - uy * 0.15 * k);
  ctx.lineTo(x1 - ux * k - nx, y1 - uy * k - ny);
  ctx.lineTo(x0 + ux * k - nx, y0 + uy * k - ny);
  ctx.closePath();
}

function drawDigit(ctx: CanvasRenderingContext2D, ch: string, x: number, y: number, h: number): void {
  const w = h * 0.52;
  const t = h * 0.13;
  const segs = DIGITS[ch];
  if (!segs) return;
  const m = y + h / 2;
  const pts: Record<string, [number, number, number, number]> = {
    a: [x, y, x + w, y],
    b: [x + w, y, x + w, m],
    c: [x + w, m, x + w, y + h],
    d: [x, y + h, x + w, y + h],
    e: [x, m, x, y + h],
    f: [x, y, x, m],
    g: [x, m, x + w, m],
  };
  for (const s of segs) {
    const [a, b, c, d] = pts[s];
    segment(ctx, a, b, c, d, t);
  }
}

/** Width of the stamp text at digit height `h`. */
function stampWidth(text: string, h: number): number {
  let w = 0;
  for (const ch of text) w += ch === "'" ? h * 0.3 : ch === " " ? h * 0.42 : h * 0.78;
  return w;
}

/** Burns the date stamp into the bottom-right corner of the w x h area at (ox, oy). */
export function drawStamp(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  w: number,
  h: number,
  text: string,
  color: StampOptions["color"],
): void {
  const short = Math.min(w, h);
  const dh = short * 0.042;
  const margin = short * 0.055;
  const tw = stampWidth(text, dh);
  const x0 = ox + w - margin - tw;
  const y0 = oy + h - margin - dh;
  const c = STAMP_COLORS[color];
  ctx.save();
  // A slight forward slant, like the LED stamps of film compacts.
  ctx.transform(1, 0, -0.08, 1, (y0 + dh) * 0.08, 0);
  ctx.beginPath();
  let x = x0;
  for (const ch of text) {
    if (ch === "'") {
      segment(ctx, x + dh * 0.12, y0, x + dh * 0.02, y0 + dh * 0.32, dh * 0.12);
      x += dh * 0.3;
    } else if (ch === " ") {
      x += dh * 0.42;
    } else {
      drawDigit(ctx, ch, x, y0, dh);
      x += dh * 0.78;
    }
  }
  ctx.shadowColor = c.glow;
  ctx.shadowBlur = dh * 0.55;
  ctx.fillStyle = c.fill;
  ctx.globalAlpha = 0.92;
  ctx.fill();
  ctx.shadowBlur = dh * 0.18;
  ctx.globalAlpha = 0.75;
  ctx.fill();
  ctx.restore();
}

/** A copy of the canvas turned by 0, 90 or -90 degrees (positive = clockwise). */
export function rotated(src: HTMLCanvasElement, turn: number): HTMLCanvasElement {
  if (!turn) return src;
  const c = document.createElement("canvas");
  c.width = src.height;
  c.height = src.width;
  const ctx = c.getContext("2d")!;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** A 35 mm strip around a landscape picture: sprocket holes and orange edge print. */
function filmStrip(img: HTMLCanvasElement, filmName: string, frame: number): HTMLCanvasElement {
  const w = img.width;
  const h = img.height;
  const band = Math.round(h * 0.13);
  const side = Math.round(w * 0.018);
  const c = document.createElement("canvas");
  c.width = w + side * 2;
  c.height = h + band * 2;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#121110";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, side, band);
  // Sprocket holes: 8 per frame along each edge, lit from behind like a scan.
  const holeW = c.width / 8 * 0.46;
  const holeH = band * 0.34;
  ctx.fillStyle = "#efe9dc";
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const x = (i + 0.5) * (c.width / 8) - holeW / 2;
    roundRect(ctx, x, band * 0.43, holeW, holeH, holeH * 0.22);
    roundRect(ctx, x, c.height - band * 0.43 - holeH, holeW, holeH, holeH * 0.22);
  }
  ctx.fill();
  // Edge print.
  const fs = band * 0.2;
  ctx.fillStyle = "#ff9a3c";
  ctx.font = `700 ${fs}px "IBM Plex Mono", monospace`;
  ctx.textBaseline = "middle";
  const label = `GRAIN ${filmName.toUpperCase()}`;
  ctx.fillText(label, side + w * 0.04, band * 0.2);
  ctx.fillText(`${frame}`, side + w * 0.62, band * 0.2);
  ctx.fillText(`▶ ${frame}A`, side + w * 0.04, c.height - band * 0.2);
  ctx.fillText(`${frame + 1}`, side + w * 0.62, c.height - band * 0.2);
  return c;
}

/** Adds the chosen border around an upright picture. */
export function framed(img: HTMLCanvasElement, style: FrameStyle, filmName: string, frame: number): HTMLCanvasElement {
  if (style === "none") return img;
  if (style === "film") {
    if (img.width >= img.height) return filmStrip(img, filmName, frame);
    return rotated(filmStrip(rotated(img, -90), filmName, frame), 90);
  }
  const w = img.width;
  const h = img.height;
  const long = Math.max(w, h);
  let left: number, top: number, right: number, bottom: number, paper: string;
  if (style === "white") {
    left = top = right = bottom = Math.round(long * 0.035);
    paper = "#fbfaf6";
  } else {
    left = right = top = Math.round(w * 0.06);
    bottom = Math.round(w * 0.24);
    paper = "#f4f1e8";
  }
  const c = document.createElement("canvas");
  c.width = w + left + right;
  c.height = h + top + bottom;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, left, top);
  if (style === "instant") {
    // A faint shadow where the picture sits in the print.
    ctx.strokeStyle = "rgba(0,0,0,0.08)";
    ctx.lineWidth = Math.max(1, w * 0.002);
    ctx.strokeRect(left, top, w, h);
  }
  return c;
}
