// Forest clearing backdrop, misty distant ridges, green mossy far bank, shoreline stones,
// and static background ferns/grass tufts (that gently sway & shift color with seasons).

import {
  clamp,
  darkenRgb,
  lerp,
  lerpRgb,
  lightenRgb,
  mulberry32,
  rgbToCss,
  sampleQuad,
  valueNoise1D,
  type Point,
  type RGB,
} from './math';
import type { SeasonState } from './seasons';
import {
  buildStroke,
  drawStroke,
  drawWashBlob,
  drawWashPoly,
  type WatercolorStroke,
} from './watercolor';

interface BankStone {
  nx: number; // 0..1
  depth: number; // 0..1 (0 = back of bank, 1 = water edge)
  rx: number; // relative to width
  ry: number;
  seed: number;
  hasMoss: boolean;
}

interface BgTuft {
  nx: number;
  depth: number;
  kind: 'grass' | 'fern' | 'reed';
  scale: number;
  seed: number;
  phase: number;
  strokes: WatercolorStroke[];
}

interface DistantTree {
  nx: number;
  heightFrac: number;
  widthFrac: number;
  seed: number;
  layer: 0 | 1; // 0 = far mist, 1 = mid clearing edge
}

export class ClearingScene {
  width = 1200;
  height = 700;

  private stones: BankStone[] = [];
  private tufts: BgTuft[] = [];
  private distantTrees: DistantTree[] = [];

  // Offscreen static backdrop cache (sky + far hills + bank wash) updated when season shifts visibly
  private backdropCanvas: HTMLCanvasElement;
  private backdropCtx: CanvasRenderingContext2D;
  private hasBackdropCache = false;
  private lastCachedSeasonT = 0;
  private lastCachedW = 0;
  private lastCachedH = 0;

  constructor() {
    this.backdropCanvas = document.createElement('canvas');
    const ctx = this.backdropCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.backdropCtx = ctx;
    this.generateClearingFeatures();
  }

  private generateClearingFeatures(): void {
    const rng = mulberry32(42107);

    // Distant framing forest trees (denser on left & right edges, open clearing in middle)
    this.distantTrees = [];
    for (let i = 0; i < 42; i++) {
      const sideBias = rng();
      let nx: number;
      if (sideBias < 0.38) nx = rng() * 0.24 - 0.03;
      else if (sideBias < 0.76) nx = 0.76 + rng() * 0.27;
      else nx = 0.22 + rng() * 0.56;

      const edgeBoost = Math.max(0, 1 - Math.abs(nx - 0.5) * 2);
      const layer: 0 | 1 = rng() < 0.55 || edgeBoost > 0.55 ? 0 : 1;
      const heightFrac =
        layer === 0
          ? 0.06 + rng() * 0.09 + (1 - edgeBoost) * 0.06
          : 0.09 + rng() * 0.13 + (1 - edgeBoost) * 0.1;

      this.distantTrees.push({
        nx,
        heightFrac,
        widthFrac: 0.024 + rng() * 0.032,
        seed: Math.floor(rng() * 1e6),
        layer,
      });
    }
    this.distantTrees.sort((a, b) => a.layer - b.layer);

    // Smooth mossy rocks nestled along the far shoreline
    this.stones = [];
    const stonePositions = [0.08, 0.17, 0.31, 0.44, 0.62, 0.77, 0.89, 0.95];
    for (const baseNx of stonePositions) {
      const nx = clamp(baseNx + (rng() - 0.5) * 0.04, 0.03, 0.97);
      this.stones.push({
        nx,
        depth: 0.78 + rng() * 0.2,
        rx: 0.011 + rng() * 0.018,
        ry: 0.009 + rng() * 0.012,
        seed: Math.floor(rng() * 1e6),
        hasMoss: rng() > 0.28,
      });
      // Occasional companion pebble
      if (rng() > 0.45) {
        this.stones.push({
          nx: clamp(nx + (rng() > 0.5 ? 1 : -1) * (0.015 + rng() * 0.014), 0.02, 0.98),
          depth: 0.84 + rng() * 0.14,
          rx: 0.006 + rng() * 0.008,
          ry: 0.005 + rng() * 0.006,
          seed: Math.floor(rng() * 1e6),
          hasMoss: rng() > 0.5,
        });
      }
    }

    // Small static background plants (mossy grass tufts, little ferns, shore reeds)
    this.tufts = [];
    for (let i = 0; i < 36; i++) {
      const nx = 0.02 + rng() * 0.96;
      const depth = 0.08 + rng() * 0.84;
      const roll = rng();
      const kind: 'grass' | 'fern' | 'reed' =
        depth > 0.76 && roll < 0.42 ? 'reed' : roll < 0.62 ? 'grass' : 'fern';
      this.tufts.push({
        nx,
        depth,
        kind,
        scale: 0.75 + rng() * 0.65,
        seed: Math.floor(rng() * 1e6),
        phase: rng() * Math.PI * 2,
        strokes: [],
      });
    }
    this.tufts.sort((a, b) => a.depth - b.depth);
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.backdropCanvas.width = Math.max(1, Math.floor(width));
    this.backdropCanvas.height = Math.max(1, Math.floor(height));
    this.lastCachedW = width;
    this.lastCachedH = height;
    this.hasBackdropCache = false;
    this.rebuildTuftStrokes();
  }

  /** Y coordinate of the far pond shoreline at horizontal x. */
  getShoreY(x: number): number {
    const u = clamp(x / Math.max(1, this.width), 0, 1);
    // Gentle cove: slightly recedes in center, curves softly forward on sides
    const cove = -Math.sin(u * Math.PI) * 0.032;
    const ripple = (valueNoise1D(u * 5.2, 117) - 0.5) * 0.02;
    return this.height * (0.605 + cove + ripple);
  }

  /** Y coordinate of the back crest of the plantable far bank at horizontal x. */
  getBankTopY(x: number): number {
    const u = clamp(x / Math.max(1, this.width), 0, 1);
    const hill = (valueNoise1D(u * 4.4, 309) - 0.5) * 0.026;
    const sideRise = Math.pow((u - 0.5) * 2, 2) * 0.026;
    return this.getShoreY(x) - this.height * (0.078 + sideRise + hill);
  }

  /** Convert normalized bank coordinates (nx in 0..1, depth in 0..1) into canvas (x, y). */
  bankPoint(nx: number, depth: number): Point {
    const x = nx * this.width;
    const topY = this.getBankTopY(x);
    const shoreY = this.getShoreY(x);
    return { x, y: lerp(topY, shoreY, clamp(depth, 0, 1)) };
  }

  /** Check whether a canvas point (x, y) is on the far bank (with generous vertical pad above crest). */
  isOnBank(x: number, y: number): boolean {
    const topY = this.getBankTopY(x) - this.height * 0.05;
    const shoreY = this.getShoreY(x) + 4;
    return y >= topY && y <= shoreY;
  }

  /** Check whether a canvas point (x, y) is on the pond water surface. */
  isOnPond(x: number, y: number): boolean {
    return y > this.getShoreY(x);
  }

  /** Clamp a click on/near the bank into a natural planting spot on the far bank. */
  projectToBank(x: number, y: number): { x: number; y: number; nx: number; depth: number } {
    const cx = clamp(x, this.width * 0.04, this.width * 0.96);
    const topY = this.getBankTopY(cx);
    const shoreY = this.getShoreY(cx);
    const depth = clamp((y - topY) / Math.max(8, shoreY - topY), 0.14, 0.88);
    return {
      x: cx,
      y: lerp(topY, shoreY, depth),
      nx: cx / this.width,
      depth,
    };
  }

  private rebuildTuftStrokes(): void {
    const unit = Math.min(this.width, this.height) / 720;
    for (const tuft of this.tufts) {
      const rng = mulberry32(tuft.seed);
      const base = this.bankPoint(tuft.nx, tuft.depth);
      const s = tuft.scale * unit * (0.78 + tuft.depth * 0.32);
      const strokes: WatercolorStroke[] = [];

      if (tuft.kind === 'grass') {
        const count = 4 + Math.floor(rng() * 4);
        for (let i = 0; i < count; i++) {
          const spread = (i / Math.max(1, count - 1) - 0.5) * 1.1 + (rng() - 0.5) * 0.3;
          const h = (12 + rng() * 14) * s;
          const bend = spread * (10 + rng() * 10) * s;
          const pts = sampleQuad(
            { x: base.x + spread * 4 * s, y: base.y },
            { x: base.x + bend * 0.55, y: base.y - h * 0.65 },
            { x: base.x + bend, y: base.y - h },
            7,
          );
          strokes.push(buildStroke(pts, (1.8 + rng() * 1.2) * s, 'blade', tuft.seed + i * 31, 2));
        }
      } else if (tuft.kind === 'reed') {
        const count = 3 + Math.floor(rng() * 4);
        for (let i = 0; i < count; i++) {
          const spread = (i / Math.max(1, count - 1) - 0.5) * 0.85 + (rng() - 0.5) * 0.25;
          const h = (20 + rng() * 18) * s;
          const bend = spread * (12 + rng() * 12) * s;
          const pts = sampleQuad(
            { x: base.x + spread * 5 * s, y: base.y + 2 * s },
            { x: base.x + bend * 0.4, y: base.y - h * 0.58 },
            { x: base.x + bend, y: base.y - h },
            8,
          );
          strokes.push(buildStroke(pts, (2.1 + rng() * 1.1) * s, 'blade', tuft.seed + i * 43, 2));
        }
      } else {
        // Delicate bank fern: 3–4 arching fronds with soft tiny leaflets
        const fronds = 3 + Math.floor(rng() * 2);
        for (let f = 0; f < fronds; f++) {
          const dir = (f / Math.max(1, fronds - 1) - 0.5) * 2 + (rng() - 0.5) * 0.35;
          const h = (14 + rng() * 10) * s;
          const reach = dir * (16 + rng() * 10) * s;
          const pts = sampleQuad(
            { x: base.x, y: base.y },
            { x: base.x + reach * 0.45, y: base.y - h * 0.95 },
            { x: base.x + reach, y: base.y - h * 0.42 },
            7,
          );
          strokes.push(buildStroke(pts, 1.5 * s, 'tip', tuft.seed + f * 71, 2));
        }
      }

      tuft.strokes = strokes;
    }
  }

  /**
   * Ensure cached static backdrop (sky wash, misty mountains, distant trees, mossy bank, stones)
   * is up to date for the current season.
   */
  private ensureBackdropCache(season: SeasonState, paperCanvas: HTMLCanvasElement): void {
    if (
      this.hasBackdropCache &&
      this.lastCachedW === this.width &&
      this.lastCachedH === this.height
    ) {
      const dt = Math.abs(season.t - this.lastCachedSeasonT);
      const wrappedDt = Math.min(dt, 4 - dt);
      if (wrappedDt < 0.012) return;
    }

    this.hasBackdropCache = true;
    this.lastCachedSeasonT = season.t;
    const ctx = this.backdropCtx;
    const w = this.width;
    const h = this.height;
    const p = season.palette;

    ctx.clearRect(0, 0, w, h);

    // 1) Base warm cotton/washi paper sheet
    ctx.drawImage(paperCanvas, 0, 0, w, h);

    // 2) Translucent watercolor sky wash (upper sky -> warm unpainted paper near horizon)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.62);
    skyGrad.addColorStop(0, rgbToCss(p.skyTop, 0.56));
    skyGrad.addColorStop(0.55, rgbToCss(p.skyHorizon, 0.34));
    skyGrad.addColorStop(1, rgbToCss(p.paper, 0.0));
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h * 0.64);

    // Soft layered horizontal sky watercolor blooms (rimless soft washes)
    drawWashBlob(ctx, w * 0.25, h * 0.14, w * 0.34, h * 0.14, p.skyTop, 0.2, 101, -0.05, 2, false);
    drawWashBlob(ctx, w * 0.76, h * 0.18, w * 0.32, h * 0.13, p.skyHorizon, 0.22, 109, 0.04, 2, false);

    // Soft pale sun / winter moon paper glow behind the clearing mist
    const sunX = w * 0.68;
    const sunY = h * 0.21;
    const sunGrad = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, h * 0.24);
    sunGrad.addColorStop(0, rgbToCss(p.paper, 0.68));
    sunGrad.addColorStop(0.42, rgbToCss(p.skyHorizon, 0.26));
    sunGrad.addColorStop(1, rgbToCss(p.paper, 0));
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(sunX, sunY, h * 0.24, 0, Math.PI * 2);
    ctx.fill();

    // 3) Far misty mountain ridge (layer 0)
    const ridge1: Point[] = [{ x: -20, y: h * 0.62 }];
    const steps = 26;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = -20 + u * (w + 40);
      const valleyDip = Math.sin(u * Math.PI) * 0.06;
      const peak =
        0.34 +
        valleyDip +
        (valueNoise1D(u * 4.2, 503) - 0.5) * 0.13 +
        (valueNoise1D(u * 9.5, 521) - 0.5) * 0.04;
      ridge1.push({ x, y: h * peak });
    }
    ridge1.push({ x: w + 20, y: h * 0.62 });
    drawWashPoly(ctx, ridge1, p.farHill, 0.32, 601, 5, 3);

    // Paper-colored bokashi mist band separating far ridge from mid forest
    const mist1 = ctx.createLinearGradient(0, h * 0.34, 0, h * 0.56);
    mist1.addColorStop(0, rgbToCss(p.mist, 0));
    mist1.addColorStop(0.58, rgbToCss(p.mist, 0.56));
    mist1.addColorStop(1, rgbToCss(p.mist, 0.05));
    ctx.fillStyle = mist1;
    ctx.fillRect(0, h * 0.34, w, h * 0.24);

    // 4) Mid distant forest clearing ridge & misty background conifers
    const ridge2: Point[] = [{ x: -20, y: h * 0.63 }];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = -20 + u * (w + 40);
      const clearingDip = Math.sin(u * Math.PI) * 0.055;
      const peak =
        0.435 +
        clearingDip +
        (valueNoise1D(u * 6.5, 719) - 0.5) * 0.075 +
        (valueNoise1D(u * 14, 733) - 0.5) * 0.025;
      ridge2.push({ x, y: h * peak });
    }
    ridge2.push({ x: w + 20, y: h * 0.63 });
    drawWashPoly(ctx, ridge2, p.midForest, 0.28, 743, 4, 3);

    // Distant misty treeline silhouettes (soft watercolor blobs framing the clearing)
    for (const dtTree of this.distantTrees) {
      const tx = dtTree.nx * w;
      const baseY = this.getBankTopY(tx) + h * 0.015;
      const th = dtTree.heightFrac * h;
      const tw = dtTree.widthFrac * w;
      const col = dtTree.layer === 0 ? p.farHill : p.midForest;
      const alpha = dtTree.layer === 0 ? 0.22 : 0.3;
      const rng = mulberry32(dtTree.seed);

      // Subtle trunk wash
      ctx.strokeStyle = rgbToCss(darkenRgb(col, 0.28), alpha * 0.65);
      ctx.lineWidth = Math.max(1.2, tw * 0.14);
      ctx.beginPath();
      ctx.moveTo(tx, baseY);
      ctx.lineTo(tx + (rng() - 0.5) * tw * 0.2, baseY - th * 0.72);
      ctx.stroke();

      // 3-4 soft rimless mist-wash foliage puffs framing the clearing
      const tiers = 3 + Math.floor(rng() * 2);
      for (let k = 0; k < tiers; k++) {
        const frac = k / tiers;
        const cy = baseY - th * (0.24 + frac * 0.62);
        const rx = tw * (1.05 - frac * 0.42) * (0.78 + rng() * 0.45);
        const ry = th * (0.26 - frac * 0.05);
        drawWashBlob(ctx, tx + (rng() - 0.5) * tw * 0.28, cy, rx, ry, col, alpha, dtTree.seed + k * 19, (rng() - 0.5) * 0.2, 2, false);
        if (season.snowCover > 0.2) {
          drawWashBlob(
            ctx,
            tx,
            cy - ry * 0.35,
            rx * 0.72,
            ry * 0.32,
            p.paper,
            season.snowCover * 0.36,
            dtTree.seed + k * 91,
            0,
            1,
            false,
          );
        }
      }
    }

    // Gentle mist softening the foot of the background treeline
    const mist2 = ctx.createLinearGradient(0, h * 0.44, 0, h * 0.58);
    mist2.addColorStop(0, rgbToCss(p.mist, 0));
    mist2.addColorStop(0.65, rgbToCss(p.mist, 0.42));
    mist2.addColorStop(1, rgbToCss(p.mist, 0));
    ctx.fillStyle = mist2;
    ctx.fillRect(0, h * 0.44, w, h * 0.15);

    // 5) Lush green & mossy far bank (where seeds land and grow!)
    const bankPoly: Point[] = [];
    const bankSegs = 40;
    for (let i = 0; i <= bankSegs; i++) {
      const x = -16 + (i / bankSegs) * (w + 32);
      bankPoly.push({ x, y: this.getBankTopY(x) });
    }
    for (let i = bankSegs; i >= 0; i--) {
      const x = -16 + (i / bankSegs) * (w + 32);
      bankPoly.push({ x, y: this.getShoreY(x) + 3 });
    }
    drawWashPoly(ctx, bankPoly, p.bankBase, 0.76, 811, 3.2, 3);

    // Organic dappled moss & rich grassy patches across the bank (rimless soft wet-in-wet blooms)
    const mossRng = mulberry32(8831);
    for (let i = 0; i < 34; i++) {
      const nx = mossRng();
      const depth = 0.12 + mossRng() * 0.78;
      const pt = this.bankPoint(nx, depth);
      const rx = w * (0.028 + mossRng() * 0.06);
      const ry = h * (0.014 + mossRng() * 0.022);
      const col =
        mossRng() < 0.55
          ? p.bankMoss
          : mossRng() < 0.85
            ? lightenRgb(p.bankBase, 0.18)
            : p.bankShade;
      drawWashBlob(ctx, pt.x, pt.y, rx, ry, col, 0.34 + mossRng() * 0.22, 900 + i * 23, (mossRng() - 0.5) * 0.2, 2, false);
    }

    // Soft winter snow blanket accumulating across the mossy bank
    if (season.snowCover > 0.04) {
      const snowRng = mulberry32(9901);
      for (let i = 0; i < 28; i++) {
        const nx = snowRng();
        const depth = 0.06 + snowRng() * 0.72;
        const pt = this.bankPoint(nx, depth);
        const rx = w * (0.035 + snowRng() * 0.08) * (0.55 + season.snowCover * 0.65);
        const ry = h * (0.013 + snowRng() * 0.024) * (0.55 + season.snowCover * 0.65);
        drawWashBlob(
          ctx,
          pt.x,
          pt.y,
          rx,
          ry,
          p.paper,
          season.snowCover * (0.52 + snowRng() * 0.28),
          1400 + i * 17,
          0,
          2,
          false,
        );
      }
    }

    // Damp darker earth-moss rim right along the pond waterline (grounds bank into water)
    const shorePts: Point[] = [];
    for (let i = 0; i <= 36; i++) {
      const x = -10 + (i / 36) * (w + 20);
      shorePts.push({ x, y: this.getShoreY(x) });
    }
    const shoreStroke = buildStroke(shorePts, Math.max(4, h * 0.01), 'brush', 947, 4);
    drawStroke(ctx, shoreStroke, 1, p.bankShade, 0.54, 0, 0.18);

    // 6) Smooth mossy shoreline stones
    for (const stone of this.stones) {
      const pt = this.bankPoint(stone.nx, stone.depth);
      const rx = stone.rx * w;
      const ry = stone.ry * h;
      const stoneBase: RGB = lerpRgb(p.inkWarm, p.farHill, 0.42);
      // Soft ground shadow
      drawWashBlob(ctx, pt.x + 2, pt.y + ry * 0.35, rx * 1.08, ry * 0.52, p.bankShade, 0.36, stone.seed + 3, 0, 1);
      // Stone body
      drawWashBlob(ctx, pt.x, pt.y, rx, ry, stoneBase, 0.74, stone.seed, 0, 2);
      // Sunlit paper highlight on top face
      drawWashBlob(
        ctx,
        pt.x - rx * 0.14,
        pt.y - ry * 0.24,
        rx * 0.62,
        ry * 0.42,
        lightenRgb(stoneBase, 0.46),
        0.44,
        stone.seed + 7,
        -0.1,
        1,
      );
      // Velvet moss cap
      if (stone.hasMoss) {
        drawWashBlob(
          ctx,
          pt.x - rx * 0.08,
          pt.y - ry * 0.32,
          rx * 0.68,
          ry * 0.4,
          p.bankMoss,
          0.55 * (1 - season.snowCover * 0.5),
          stone.seed + 13,
          0.08,
          2,
        );
      }
      // Snow cap in winter
      if (season.snowCover > 0.15) {
        drawWashBlob(
          ctx,
          pt.x,
          pt.y - ry * 0.38,
          rx * 0.72,
          ry * 0.38,
          p.paper,
          season.snowCover * 0.76,
          stone.seed + 29,
          0,
          1,
        );
      }
    }
  }

  /** Draw the complete sky, far forest, mossy far bank, and gently swaying static background tufts. */
  drawUpperScene(
    ctx: CanvasRenderingContext2D,
    season: SeasonState,
    paperCanvas: HTMLCanvasElement,
    time: number,
    windStrength: number,
  ): void {
    this.ensureBackdropCache(season, paperCanvas);
    ctx.drawImage(this.backdropCanvas, 0, 0);

    // Draw gently swaying static background grass tufts, ferns, and reeds on the far bank
    const p = season.palette;
    for (const tuft of this.tufts) {
      const breeze =
        Math.sin(time * 1.1 + tuft.phase + tuft.nx * 5) * 1.6 +
        windStrength * (7 + tuft.scale * 4) * (0.75 + 0.25 * Math.sin(time * 2.7 + tuft.phase));
      const baseCol = tuft.kind === 'fern' ? p.bgFoliageAlt : p.bgFoliage;
      const col = season.snowCover > 0.35 ? lerpRgb(baseCol, p.paper, season.snowCover * 0.38) : baseCol;
      const alpha = tuft.kind === 'reed' ? 0.72 : 0.62;
      for (const stroke of tuft.strokes) {
        drawStroke(ctx, stroke, 1, col, alpha, breeze, 0.15);
      }
    }
  }

  /** Draw subtle seasonal watercolor pond base wash below the shoreline. */
  drawPondWash(ctx: CanvasRenderingContext2D, season: SeasonState): void {
    const w = this.width;
    const h = this.height;
    const p = season.palette;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, this.getShoreY(0));
    const segs = 36;
    for (let i = 1; i <= segs; i++) {
      const x = (i / segs) * w;
      ctx.lineTo(x, this.getShoreY(x));
    }
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.clip();

    const minShore = h * 0.54;
    const grad = ctx.createLinearGradient(0, minShore, 0, h);
    grad.addColorStop(0, rgbToCss(p.pondTop, 0.62));
    grad.addColorStop(0.55, rgbToCss(lerpRgb(p.pondTop, p.pondDeep, 0.52), 0.68));
    grad.addColorStop(1, rgbToCss(p.pondDeep, 0.76));
    ctx.fillStyle = grad;
    ctx.fillRect(0, minShore, w, h - minShore);

    // Subtle rimless horizontal watercolor washes across pond depth
    drawWashBlob(ctx, w * 0.3, h * 0.74, w * 0.42, h * 0.08, p.pondTop, 0.13, 2101, 0, 2, false);
    drawWashBlob(ctx, w * 0.74, h * 0.85, w * 0.4, h * 0.09, p.pondDeep, 0.15, 2113, 0, 2, false);

    ctx.restore();
  }
}
