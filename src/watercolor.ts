// Authentic Japanese watercolor rendering engine inspired by lemomo-ai/lemo-opuscar:
// - Pre-generated cold-press cotton/washi paper texture with fibers & vignette
// - Variable-width dry-brush strokes with value-noise edge roughness & "flying white" bristle tracks
// - Multi-pass jittered watercolor washes with pooled wet edges

import {
  clamp,
  darkenRgb,
  fbm2D,
  mulberry32,
  rgbToCss,
  valueNoise1D,
  type Point,
  type RGB,
} from './math';

export type StrokeProfile = 'brush' | 'trunk' | 'branch' | 'bamboo' | 'leaf' | 'tip' | 'blade';

export interface BristleTrack {
  /** -0.85..0.85 relative offset across stroke width */
  offset: number;
  widthRatio: number;
  opacity: number;
  startFrac: number;
  endFrac: number;
  dashOn: number;
  dashOff: number;
  dashPhase: number;
}

export interface WatercolorStroke {
  points: Point[];
  widths: number[];
  left: Point[];
  right: Point[];
  bristles: BristleTrack[];
  seed: number;
}

function profileWidth(profile: StrokeProfile, u: number): number {
  switch (profile) {
    case 'trunk':
      // Broad root flare tapering organically upward
      return Math.pow(1 - u * 0.72, 1.15) * (1 + 0.16 * Math.exp(-u * 8));
    case 'branch':
      return Math.pow(1 - u * 0.85, 0.9);
    case 'bamboo':
      // Slightly pinched near ends (internode feel), steady through shaft
      return 0.88 + 0.16 * Math.sin(u * Math.PI);
    case 'leaf':
      // Classic pointed botanical leaf / brush press-and-lift
      return Math.sin(Math.pow(u, 0.78) * Math.PI);
    case 'blade':
      // Grass blade tapering smoothly to a fine point
      return Math.pow(1 - u, 1.1) * (0.25 + 0.75 * Math.sin(Math.min(1, u * 4.5) * Math.PI * 0.5));
    case 'tip':
      return (1 - u * 0.92) * Math.sin(Math.min(1, u * 6) * Math.PI * 0.5);
    case 'brush':
    default:
      return 0.35 + 0.65 * Math.sin(u * Math.PI);
  }
}

export function buildStroke(
  points: Point[],
  baseWidth: number,
  profile: StrokeProfile,
  seed: number,
  bristleCount = 5,
): WatercolorStroke {
  const n = points.length;
  const left: Point[] = new Array(n);
  const right: Point[] = new Array(n);
  const widths: number[] = new Array(n);

  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0;
    const prev = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(n - 1, i + 1)]!;
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    const nx = -ty;
    const ny = tx;

    // ±22% value-noise roughness along the ribbon edges (lemo-opuscar watercolor grammar)
    const roughL = 0.78 + valueNoise1D(u * 6.5, seed + 13) * 0.44;
    const roughR = 0.78 + valueNoise1D(u * 6.5, seed + 47) * 0.44;
    const w = Math.max(0.45, baseWidth * profileWidth(profile, u));
    widths[i] = w;
    const p = points[i]!;
    left[i] = { x: p.x + nx * (w * 0.5 * roughL), y: p.y + ny * (w * 0.5 * roughL) };
    right[i] = { x: p.x - nx * (w * 0.5 * roughR), y: p.y - ny * (w * 0.5 * roughR) };
  }

  const rng = mulberry32(seed ^ 0x51a3f2);
  const bristles: BristleTrack[] = [];
  for (let b = 0; b < bristleCount; b++) {
    const lane = bristleCount > 1 ? -0.75 + (b / (bristleCount - 1)) * 1.5 : 0;
    bristles.push({
      offset: clamp(lane + (rng() - 0.5) * 0.22, -0.82, 0.82),
      widthRatio: 0.08 + rng() * 0.13,
      opacity: 0.28 + rng() * 0.48,
      startFrac: rng() * 0.12,
      endFrac: 0.62 + rng() * 0.38, // early end = flying white!
      dashOn: 4 + rng() * 14,
      dashOff: 1.5 + rng() * 6,
      dashPhase: rng() * 12,
    });
  }

  return { points, widths, left, right, bristles, seed };
}

/**
 * Draw a dry-brush watercolor stroke up to `progress` (0..1), with optional horizontal sway
 * proportional to height along the stroke (`swayAtEnd`).
 */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: WatercolorStroke,
  progress: number,
  color: RGB,
  alpha = 0.72,
  swayOffsetX = 0,
  edgeDarken = 0.18,
): void {
  const prog = clamp(progress, 0, 1);
  if (prog <= 0.01 || stroke.points.length < 2) return;

  const n = stroke.points.length;
  const maxIdxFloat = prog * (n - 1);
  const maxIdx = Math.min(n - 1, Math.ceil(maxIdxFloat));
  const frac = maxIdxFloat - Math.floor(maxIdxFloat);

  const sway = (i: number): number => {
    const u = i / (n - 1);
    return swayOffsetX * u * u;
  };

  // 1) Translucent pigment wash body (~58% of target alpha when bristles add texture)
  ctx.beginPath();
  const l0 = stroke.left[0]!;
  ctx.moveTo(l0.x + sway(0), l0.y);
  for (let i = 1; i <= maxIdx; i++) {
    let lx = stroke.left[i]!.x;
    let ly = stroke.left[i]!.y;
    if (i === maxIdx && frac > 0 && i > 0 && maxIdxFloat < n - 1) {
      const prev = stroke.left[i - 1]!;
      lx = prev.x + (lx - prev.x) * frac;
      ly = prev.y + (ly - prev.y) * frac;
    }
    ctx.lineTo(lx + sway(i), ly);
  }
  for (let i = maxIdx; i >= 0; i--) {
    let rx = stroke.right[i]!.x;
    let ry = stroke.right[i]!.y;
    if (i === maxIdx && frac > 0 && i > 0 && maxIdxFloat < n - 1) {
      const prev = stroke.right[i - 1]!;
      rx = prev.x + (rx - prev.x) * frac;
      ry = prev.y + (ry - prev.y) * frac;
    }
    ctx.lineTo(rx + sway(i), ry);
  }
  ctx.closePath();

  const bodyAlpha = stroke.bristles.length > 0 ? alpha * 0.62 : alpha;
  ctx.fillStyle = rgbToCss(color, bodyAlpha);
  ctx.fill();

  // Subtle pooled darker watercolor edge along one side
  if (edgeDarken > 0 && stroke.widths[0]! > 1.8) {
    ctx.strokeStyle = rgbToCss(darkenRgb(color, edgeDarken), alpha * 0.28);
    ctx.lineWidth = Math.max(0.6, Math.min(1.8, stroke.widths[0]! * 0.14));
    ctx.stroke();
  }

  // 2) Dry-brush bristle tracks ("flying white" kasure texture)
  if (stroke.bristles.length > 0) {
    const bristleColor = darkenRgb(color, 0.12);
    ctx.lineCap = 'round';
    for (const br of stroke.bristles) {
      const bStart = br.startFrac;
      const bEnd = Math.min(prog, br.endFrac);
      if (bEnd <= bStart + 0.04) continue;

      const iStart = Math.floor(bStart * (n - 1));
      const iEnd = Math.min(n - 1, Math.ceil(bEnd * (n - 1)));
      if (iEnd <= iStart) continue;

      ctx.beginPath();
      let started = false;
      for (let i = iStart; i <= iEnd; i++) {
        const l = stroke.left[i]!;
        const r = stroke.right[i]!;
        const mix = (br.offset + 1) * 0.5;
        const bx = r.x + (l.x - r.x) * mix + sway(i);
        const by = r.y + (l.y - r.y) * mix;
        if (!started) {
          ctx.moveTo(bx, by);
          started = true;
        } else {
          ctx.lineTo(bx, by);
        }
      }
      ctx.setLineDash([br.dashOn, br.dashOff]);
      ctx.lineDashOffset = br.dashPhase;
      ctx.strokeStyle = rgbToCss(bristleColor, alpha * br.opacity * 0.72);
      const midW = stroke.widths[Math.floor((iStart + iEnd) * 0.5)] ?? 2;
      ctx.lineWidth = Math.max(0.45, midW * br.widthRatio);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
}

/**
 * Multi-pass jittered watercolor polygon wash with darkened pooled edges.
 */
export function drawWashPoly(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  color: RGB,
  alpha: number,
  seed: number,
  jitter = 4.5,
  passes = 3,
): void {
  if (points.length < 3 || alpha <= 0.005) return;
  const rng = mulberry32(seed);
  const passAlpha = alpha / passes;

  for (let p = 0; p < passes; p++) {
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const pt = points[i]!;
      const jx = (rng() - 0.5) * jitter * (1 + p * 0.25);
      const jy = (rng() - 0.5) * jitter * (1 + p * 0.25);
      if (i === 0) ctx.moveTo(pt.x + jx, pt.y + jy);
      else ctx.lineTo(pt.x + jx, pt.y + jy);
    }
    ctx.closePath();
    ctx.fillStyle = rgbToCss(color, passAlpha);
    ctx.fill();

    if (p === passes - 1) {
      // Subtle pooled watercolor rim where drying pigment gathers
      ctx.strokeStyle = rgbToCss(darkenRgb(color, 0.22), alpha * 0.22);
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
  }
}

/**
 * Soft organic watercolor blotch (blossom cluster, foliage cloud, moss patch, snow cushion).
 */
export function drawWashBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: RGB,
  alpha: number,
  seed: number,
  rotation = 0,
  passes = 2,
  rimmed = true,
): void {
  if (rx <= 0.4 || ry <= 0.4 || alpha <= 0.005) return;
  const rng = mulberry32(seed);
  const segs = 10;
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);

  for (let p = 0; p < passes; p++) {
    const pts: Point[] = [];
    const scale = 0.92 + p * 0.12;
    const ox = (rng() - 0.5) * rx * 0.16;
    const oy = (rng() - 0.5) * ry * 0.16;
    for (let i = 0; i < segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      const wobble = 0.78 + rng() * 0.42;
      const lx = Math.cos(ang) * rx * scale * wobble;
      const ly = Math.sin(ang) * ry * scale * wobble;
      pts.push({
        x: cx + ox + lx * cosR - ly * sinR,
        y: cy + oy + lx * sinR + ly * cosR,
      });
    }

    ctx.beginPath();
    const last = pts[segs - 1]!;
    const first = pts[0]!;
    ctx.moveTo((last.x + first.x) * 0.5, (last.y + first.y) * 0.5);
    for (let i = 0; i < segs; i++) {
      const cur = pts[i]!;
      const nxt = pts[(i + 1) % segs]!;
      ctx.quadraticCurveTo(cur.x, cur.y, (cur.x + nxt.x) * 0.5, (cur.y + nxt.y) * 0.5);
    }
    ctx.closePath();

    ctx.fillStyle = rgbToCss(color, alpha / passes);
    ctx.fill();

    if (rimmed && p === passes - 1 && rx > 3.5) {
      ctx.strokeStyle = rgbToCss(darkenRgb(color, 0.25), alpha * 0.22);
      ctx.lineWidth = Math.min(1.4, rx * 0.08 + 0.4);
      ctx.stroke();
    }
  }
}

/**
 * Pre-generate warm fibrous cold-press cotton / washi paper canvas (drawn first every frame).
 * Matches lemo-opuscar's paper recipe: warm base, 3 octaves of smooth noise ±3.5%,
 * thousands of short curved fibers, fine grain, and soft warm edge vignette.
 */
export function createPaperCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(width));
  canvas.height = Math.max(1, Math.floor(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const w = canvas.width;
  const h = canvas.height;
  const img = ctx.createImageData(w, h);
  const data = img.data;

  // Base warm washi cream (#f4ede0)
  const baseR = 244;
  const baseG = 237;
  const baseB = 224;

  // Compute smooth 3-octave noise on a 1/4 grid and bilinearly sample for fast crisp generation
  const scale = 4;
  const gw = Math.ceil(w / scale) + 2;
  const gh = Math.ceil(h / scale) + 2;
  const grid = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      grid[gy * gw + gx] = fbm2D(gx * 0.045, gy * 0.045, 3, 701);
    }
  }

  const rng = mulberry32(90210);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxDist = Math.hypot(cx, cy) || 1;

  for (let y = 0; y < h; y++) {
    const sy = y / scale;
    const iy = Math.floor(sy);
    const fy = sy - iy;
    const dy = (y - cy) / maxDist;
    for (let x = 0; x < w; x++) {
      const sx = x / scale;
      const ix = Math.floor(sx);
      const fx = sx - ix;
      const n00 = grid[iy * gw + ix]!;
      const n10 = grid[iy * gw + ix + 1]!;
      const n01 = grid[(iy + 1) * gw + ix]!;
      const n11 = grid[(iy + 1) * gw + ix + 1]!;
      const n = (n00 * (1 - fx) + n10 * fx) * (1 - fy) + (n01 * (1 - fx) + n11 * fx) * fy;

      const dx = (x - cx) / maxDist;
      const vig = clamp(1 - (dx * dx + dy * dy) * 0.11, 0.86, 1.0);
      const fine = (rng() - 0.5) * 7.5;
      const smoothDelta = (n - 0.5) * 19; // ±3.8% cotton tooth

      const idx = (y * w + x) * 4;
      data[idx] = clamp(Math.round((baseR + smoothDelta + fine) * vig), 0, 255);
      data[idx + 1] = clamp(Math.round((baseG + smoothDelta * 0.96 + fine) * vig), 0, 255);
      data[idx + 2] = clamp(Math.round((baseB + smoothDelta * 0.88 + fine) * vig), 0, 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Subtle curved cotton/mulberry washi paper fibers
  const fiberCount = Math.min(2800, Math.floor((w * h) / 480));
  ctx.lineCap = 'round';
  for (let i = 0; i < fiberCount; i++) {
    const fx = rng() * w;
    const fy = rng() * h;
    const len = 4 + rng() * 14;
    const ang = rng() * Math.PI * 2;
    const bend = (rng() - 0.5) * 0.9;
    const mx = fx + Math.cos(ang + bend) * len * 0.5;
    const my = fy + Math.sin(ang + bend) * len * 0.5;
    const ex = fx + Math.cos(ang) * len;
    const ey = fy + Math.sin(ang) * len;

    const isLight = rng() > 0.62;
    ctx.strokeStyle = isLight
      ? `rgba(255, 252, 244, ${(0.12 + rng() * 0.14).toFixed(3)})`
      : `rgba(155, 136, 110, ${(0.045 + rng() * 0.065).toFixed(3)})`;
    ctx.lineWidth = 0.45 + rng() * 0.65;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
  }

  return canvas;
}
