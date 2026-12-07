// Reactive pond water ripples, soft watercolor reflections, falling & floating leaves,
// wind-blown seeds, visible breeze wisps, and winter snowfall.

import { clamp, darkenRgb, lerp, rgbToCss, smoothstep, type RGB } from './math';
import { KoiSchool } from './koi';
import {
  drawBotanicalLeaf,
  SPECIES_LIST,
  type FallingKind,
  type ShedLeafEvent,
  type SpeciesId,
} from './plants';
import type { ClearingScene } from './scene';
import type { SeasonState } from './seasons';
import { drawWashBlob } from './watercolor';

export interface Ripple {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  maxRadius: number;
  strength: number;
  rings: number;
  tint?: RGB;
}

interface FallingLeaf {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetY: number;
  angle: number;
  spin: number;
  flutterPhase: number;
  flutterAmp: number;
  size: number;
  kind: FallingKind;
  color: RGB;
}

interface FloatingLeaf {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  size: number;
  kind: FallingKind;
  color: RGB;
  age: number;
  maxAge: number;
}

interface DriftingSeed {
  species: SpeciesId;
  x: number;
  y: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  targetNx: number;
  targetDepth: number;
  t: number;
  duration: number;
  arcHeight: number;
  wobblePhase: number;
  isPondSkimmer: boolean;
}

interface WindWisp {
  x: number;
  y: number;
  vx: number;
  length: number;
  amp: number;
  freq: number;
  phase: number;
  age: number;
  maxAge: number;
  alpha: number;
}

interface Snowflake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetY: number;
  size: number;
  phase: number;
  landsOnPond: boolean;
}

export interface PondCallbacks {
  onWaterContact: (intensity: number, xNorm: number) => void;
  onSeedLanded: (species: SpeciesId, nx: number, depth: number) => void;
}

export class PondWorld {
  ripples: Ripple[] = [];
  private fallingLeaves: FallingLeaf[] = [];
  private floatingLeaves: FloatingLeaf[] = [];
  private seeds: DriftingSeed[] = [];
  private wisps: WindWisp[] = [];
  private snowflakes: Snowflake[] = [];
  private koi = new KoiSchool();

  /** Smooth current wind strength (0 = calm, ~1 = gentle gust) */
  windStrength = 0;
  windDir = 1; // 1 = left->right, -1 = right->left
  private targetWind = 0;
  private windDecayTimer = 0;
  private snowAccumulator = 0;

  // Offscreen reflection snapshot of the upper world (scaled to 0.5x for silky soft watercolor blur & performance)
  private reflCanvas: HTMLCanvasElement;
  private reflCtx: CanvasRenderingContext2D;
  private reflScale = 0.5;

  constructor() {
    this.reflCanvas = document.createElement('canvas');
    const ctx = this.reflCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.reflCtx = ctx;
  }

  resize(scene: ClearingScene): void {
    this.reflCanvas.width = Math.max(1, Math.floor(scene.width * this.reflScale));
    this.reflCanvas.height = Math.max(1, Math.floor(scene.height * this.reflScale));
    this.koi.resize(scene);
  }

  onPointerTouch(x: number, y: number, strength = 0.88): void {
    this.addRipple(x, y, strength);
    if (strength >= 0.5) {
      this.koi.onPondInterest(x, y, false);
    }
  }

  clearDynamic(): void {
    this.fallingLeaves = [];
    this.floatingLeaves = [];
    this.seeds = [];
  }

  addRipple(x: number, y: number, strength = 0.65, tint?: RGB): void {
    if (this.ripples.length > 48) {
      this.ripples.shift();
    }
    const s = clamp(strength, 0.15, 1.25);
    this.ripples.push({
      x,
      y,
      age: 0,
      maxAge: 2.6 + s * 2.2,
      maxRadius: 34 + s * 96,
      strength: s,
      rings: s > 0.55 ? 3 : 2,
      tint,
    });
  }

  spawnShedLeaf(ev: ShedLeafEvent, scene: ClearingScene): void {
    if (this.fallingLeaves.length > 75) return;
    const shoreY = scene.getShoreY(ev.x);
    const pondSpan = Math.max(40, scene.height - shoreY);
    // Natural landing distribution across the still pond
    const landFrac = 0.06 + Math.pow(Math.random(), 1.15) * 0.78;
    const targetY = clamp(shoreY + pondSpan * landFrac, shoreY + 10, scene.height - 16);

    this.fallingLeaves.push({
      x: ev.x,
      y: ev.y,
      vx: this.windDir * (8 + this.windStrength * 34) + (Math.random() - 0.5) * 14,
      vy: 14 + Math.random() * 14,
      targetY,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 2.2,
      flutterPhase: Math.random() * Math.PI * 2,
      flutterAmp: 12 + Math.random() * 16,
      size: ev.size,
      kind: ev.kind,
      color: ev.color,
    });
  }

  /** Drop a user-selected seed gently onto a chosen far-bank spot. */
  dropManualSeed(species: SpeciesId, targetNx: number, targetDepth: number, scene: ClearingScene): void {
    const pt = scene.bankPoint(targetNx, targetDepth);
    this.seeds.push({
      species,
      x: pt.x + (Math.random() - 0.5) * 18,
      y: Math.max(20, pt.y - 54 - Math.random() * 28),
      startX: pt.x + (Math.random() - 0.5) * 18,
      startY: Math.max(20, pt.y - 54 - Math.random() * 28),
      targetX: pt.x,
      targetY: pt.y,
      targetNx,
      targetDepth,
      t: 0,
      duration: 0.95 + Math.random() * 0.35,
      arcHeight: 8,
      wobblePhase: Math.random() * Math.PI * 2,
      isPondSkimmer: false,
    });
  }

  /** Summon a serene breeze that carries 2–4 random seeds onto the far bank! */
  triggerWind(scene: ClearingScene, existingPlantNxs: number[], direction?: 1 | -1): void {
    this.windDir = direction ?? (Math.random() < 0.72 ? 1 : -1);
    this.targetWind = 0.85 + Math.random() * 0.35;
    this.windDecayTimer = 3.2;

    // Spawn 5–7 delicate visible watercolor wind wisps gliding across the clearing
    const wispCount = 5 + Math.floor(Math.random() * 3);
    for (let i = 0; i < wispCount; i++) {
      const startX = this.windDir > 0 ? -120 - Math.random() * 180 : scene.width + 120 + Math.random() * 180;
      const y = scene.height * (0.14 + Math.random() * 0.48);
      this.wisps.push({
        x: startX,
        y,
        vx: this.windDir * (145 + Math.random() * 95),
        length: 85 + Math.random() * 110,
        amp: 6 + Math.random() * 12,
        freq: 0.02 + Math.random() * 0.015,
        phase: Math.random() * Math.PI * 2,
        age: 0,
        maxAge: 2.8 + Math.random() * 1.8,
        alpha: 0.22 + Math.random() * 0.2,
      });
    }

    // Blow in 2–3 random Japanese seeds gently landing on well-spaced bank spots!
    const seedCount = 2 + (Math.random() < 0.55 ? 1 : 0);
    const takenNxs = [...existingPlantNxs];

    for (let i = 0; i < seedCount; i++) {
      const species = SPECIES_LIST[Math.floor(Math.random() * SPECIES_LIST.length)]!.id;

      // Pick a pleasant open spot on the far bank (gentle spacing away from existing plants)
      let bestNx = 0.1 + Math.random() * 0.8;
      let bestScore = -1;
      for (let attempt = 0; attempt < 8; attempt++) {
        const cand = 0.08 + Math.random() * 0.84;
        let minDist = 1;
        for (const ox of takenNxs) {
          minDist = Math.min(minDist, Math.abs(cand - ox));
        }
        if (minDist > bestScore) {
          bestScore = minDist;
          bestNx = cand;
        }
      }
      takenNxs.push(bestNx);

      const depth = species === 'susuki' ? 0.58 + Math.random() * 0.3 : 0.18 + Math.random() * 0.65;
      const targetPt = scene.bankPoint(bestNx, depth);
      const startX = this.windDir > 0 ? -24 - i * 55 : scene.width + 24 + i * 55;
      const startY = scene.height * (0.12 + Math.random() * 0.24);

      this.seeds.push({
        species,
        x: startX,
        y: startY,
        startX,
        startY,
        targetX: targetPt.x,
        targetY: targetPt.y,
        targetNx: bestNx,
        targetDepth: depth,
        t: 0,
        duration: 2.8 + i * 0.65 + Math.random() * 1.1,
        arcHeight: 28 + Math.random() * 36,
        wobblePhase: Math.random() * Math.PI * 2,
        isPondSkimmer: false,
      });
    }

    // 1 bonus seed gently drifts onto the pond surface to wake calm ripples!
    const pondX = scene.width * (0.2 + Math.random() * 0.6);
    const shoreY = scene.getShoreY(pondX);
    const pondY = shoreY + (scene.height - shoreY) * (0.18 + Math.random() * 0.42);
    const skimStartX = this.windDir > 0 ? -30 : scene.width + 30;
    const skimStartY = scene.height * (0.22 + Math.random() * 0.2);
    this.seeds.push({
      species: 'sakura',
      x: skimStartX,
      y: skimStartY,
      startX: skimStartX,
      startY: skimStartY,
      targetX: pondX,
      targetY: pondY,
      targetNx: pondX / scene.width,
      targetDepth: 1,
      t: 0,
      duration: 2.5 + Math.random() * 1.0,
      arcHeight: 22,
      wobblePhase: Math.random() * Math.PI * 2,
      isPondSkimmer: true,
    });
  }

  update(dt: number, scene: ClearingScene, season: SeasonState, time: number, cb: PondCallbacks): void {
    // 1) Calm wind envelope
    if (this.windDecayTimer > 0) {
      this.windDecayTimer -= dt;
      if (this.windDecayTimer <= 0) this.targetWind = 0;
    }
    const windRate = this.targetWind > this.windStrength ? 2.4 : 0.65;
    this.windStrength = lerp(this.windStrength, this.targetWind, clamp(dt * windRate, 0, 1));

    // 2) Update expanding ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i]!;
      r.age += dt;
      if (r.age >= r.maxAge) {
        this.ripples.splice(i, 1);
      }
    }

    // 3) Update visible wind wisps
    for (let i = this.wisps.length - 1; i >= 0; i--) {
      const w = this.wisps[i]!;
      w.age += dt;
      w.x += w.vx * dt;
      w.y += Math.sin(time * 2.2 + w.phase) * 10 * dt;
      if (w.age >= w.maxAge) {
        this.wisps.splice(i, 1);
      }
    }

    // 4) Update drifting seeds (both manual drops & wind-blown wild seeds)
    for (let i = this.seeds.length - 1; i >= 0; i--) {
      const sd = this.seeds[i]!;
      sd.t += dt / sd.duration;
      const u = clamp(sd.t, 0, 1);
      const ease = u * u * (3 - 2 * u);
      const arc = Math.sin(u * Math.PI) * sd.arcHeight;
      const flutter = Math.sin(u * Math.PI * 3.5 + sd.wobblePhase) * (1 - u) * 14;
      sd.x = lerp(sd.startX, sd.targetX, ease) + flutter * 0.5;
      sd.y = lerp(sd.startY, sd.targetY, ease) - arc + Math.cos(u * Math.PI * 2.5 + sd.wobblePhase) * (1 - u) * 6;

      if (sd.t >= 1) {
        this.seeds.splice(i, 1);
        if (sd.isPondSkimmer) {
          this.addRipple(sd.targetX, sd.targetY, 0.58, season.palette.paper);
          cb.onWaterContact(0.42, clamp(sd.targetX / Math.max(1, scene.width), 0, 1));
        } else {
          cb.onSeedLanded(sd.species, sd.targetNx, sd.targetDepth);
        }
      }
    }

    // 5) Update falling leaves & petals -> touch pond surface -> ripple + float!
    for (let i = this.fallingLeaves.length - 1; i >= 0; i--) {
      const lf = this.fallingLeaves[i]!;
      lf.flutterPhase += dt * 2.6;
      const windPush = this.windDir * this.windStrength * 52;
      lf.vx = lerp(lf.vx, windPush + Math.sin(lf.flutterPhase) * lf.flutterAmp, clamp(dt * 1.8, 0, 1));
      lf.x += lf.vx * dt;
      lf.y += (lf.vy + Math.cos(lf.flutterPhase * 0.8) * 4) * dt;
      lf.angle += (lf.spin + Math.sin(lf.flutterPhase) * 1.2) * dt;

      if (lf.y >= lf.targetY) {
        this.fallingLeaves.splice(i, 1);
        const onPond = lf.x >= 0 && lf.x <= scene.width && scene.isOnPond(lf.x, lf.y);
        if (onPond) {
          this.addRipple(lf.x, lf.y, lf.kind === 'maple_leaf' || lf.kind === 'ginkgo_leaf' ? 0.52 : 0.38, lf.color);
          this.koi.onPondInterest(lf.x, lf.y, true);
          cb.onWaterContact(0.32, clamp(lf.x / Math.max(1, scene.width), 0, 1));
          if (this.floatingLeaves.length > 68) this.floatingLeaves.shift();
          this.floatingLeaves.push({
            x: lf.x,
            y: lf.y,
            vx: lf.vx * 0.14,
            vy: (Math.random() - 0.5) * 1.8,
            angle: lf.angle,
            spin: (Math.random() - 0.5) * 0.18,
            size: lf.size,
            kind: lf.kind,
            color: lf.color,
            age: 0,
            maxAge: 26 + Math.random() * 16,
          });
        }
      }
    }

    // 6) Update floating leaves on the pond (gently nudged by expanding ripples & breeze!)
    for (let i = this.floatingLeaves.length - 1; i >= 0; i--) {
      const fl = this.floatingLeaves[i]!;
      fl.age += dt;
      if (fl.age >= fl.maxAge) {
        this.floatingLeaves.splice(i, 1);
        continue;
      }

      // Gentle push from passing ripple crests
      for (const r of this.ripples) {
        const curRad = r.maxRadius * Math.pow(r.age / r.maxAge, 0.74);
        const dx = fl.x - r.x;
        const dy = (fl.y - r.y) * 2.8;
        const dist = Math.hypot(dx, dy);
        if (dist > 3 && Math.abs(dist - curRad) < 12) {
          const push = (1 - r.age / r.maxAge) * r.strength * 24 * dt;
          fl.vx += (dx / dist) * push;
          fl.vy += (dy / dist) * push * 0.32;
        }
      }

      fl.vx += (this.windDir * this.windStrength * 9 - fl.vx * 1.4) * dt;
      fl.vy += (-fl.vy * 1.6) * dt;
      fl.x += fl.vx * dt;
      fl.y = clamp(fl.y + fl.vy * dt, scene.getShoreY(fl.x) + 6, scene.height - 8);
      fl.angle += fl.spin * dt;
    }

    // 7) Update underwater koi school — calm swimming & occasional surface breaks waking ripples!
    this.koi.update(dt, scene, season, (ev) => {
      this.addRipple(ev.x, ev.y, ev.strength, ev.tint);
      cb.onWaterContact(ev.strength * 0.58, clamp(ev.x / Math.max(1, scene.width), 0, 1));
    });

    // 8) Gentle winter snowfall -> cold delicate ripples when flakes kiss the water!
    if (season.snowfall > 0.04) {
      this.snowAccumulator += dt * season.snowfall * 14;
      while (this.snowAccumulator >= 1 && this.snowflakes.length < 72) {
        this.snowAccumulator -= 1;
        const x = Math.random() * scene.width;
        const shoreY = scene.getShoreY(x);
        const landsOnPond = Math.random() < 0.65;
        const targetY = landsOnPond
          ? shoreY + 12 + Math.random() * Math.max(20, scene.height - shoreY - 20)
          : shoreY - Math.random() * scene.height * 0.08;
        this.snowflakes.push({
          x,
          y: -10 - Math.random() * 30,
          vx: this.windDir * (6 + this.windStrength * 28) + (Math.random() - 0.5) * 10,
          vy: 20 + Math.random() * 18,
          targetY,
          size: 1.4 + Math.random() * 2.4,
          phase: Math.random() * Math.PI * 2,
          landsOnPond,
        });
      }
    } else {
      this.snowAccumulator = 0;
    }

    for (let i = this.snowflakes.length - 1; i >= 0; i--) {
      const fl = this.snowflakes[i]!;
      fl.phase += dt * 1.8;
      fl.x += (fl.vx + Math.sin(fl.phase) * 9 + this.windDir * this.windStrength * 36) * dt;
      fl.y += fl.vy * dt;
      if (fl.y >= fl.targetY || fl.y > scene.height + 10) {
        this.snowflakes.splice(i, 1);
        if (fl.landsOnPond && fl.x > 0 && fl.x < scene.width && scene.isOnPond(fl.x, fl.y)) {
          this.addRipple(fl.x, fl.y, 0.22, season.palette.paper);
          if (Math.random() < 0.22) {
            cb.onWaterContact(0.16, clamp(fl.x / Math.max(1, scene.width), 0, 1));
          }
        }
      }
    }
  }

  /**
   * Capture a soft half-resolution mirror of the upper canvas (sky, far hills, mossy bank, & living plants)
   * and render it into the pond with gentle watercolor wave-slice distortion driven by active ripples!
   */
  drawPondReflectionAndWater(
    ctx: CanvasRenderingContext2D,
    sourceCanvas: HTMLCanvasElement,
    scene: ClearingScene,
    season: SeasonState,
    time: number,
  ): void {
    const w = scene.width;
    const h = scene.height;
    const rw = this.reflCanvas.width;
    const rh = this.reflCanvas.height;

    // Copy current upper canvas downsampled into reflCanvas (gives authentic soft wet-paper reflection)
    this.reflCtx.clearRect(0, 0, rw, rh);
    this.reflCtx.drawImage(sourceCanvas, 0, 0, sourceCanvas.width, sourceCanvas.height, 0, 0, rw, rh);

    // Clip strictly to the pond region below the organic shoreline
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, scene.getShoreY(0));
    const segs = 36;
    for (let i = 1; i <= segs; i++) {
      const x = (i / segs) * w;
      ctx.lineTo(x, scene.getShoreY(x));
    }
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.clip();

    // Draw inverted sky + trees reflection in calm horizontal watercolor strips
    const avgShoreY = h * 0.585;
    const pondH = h - avgShoreY + 30;
    const stripH = 4;

    ctx.save();
    ctx.globalAlpha = 0.56;
    for (let dy = -26; dy < pondH; dy += stripH) {
      const destY = avgShoreY + dy;
      if (destY + stripH < h * 0.52 || destY > h) continue;
      // Source Y mirrored upward from shoreline
      const mirrorSrcY = clamp(avgShoreY - dy * 0.94, 0, h - 4);
      const srcYpx = mirrorSrcY * this.reflScale;
      const srcHpx = Math.max(1, stripH * this.reflScale);

      // Gentle ambient pond breathing + ripple distortion at this depth!
      const depthFrac = clamp(dy / Math.max(1, pondH), 0, 1);
      let waveX =
        Math.sin(time * 1.15 + dy * 0.085) * (1.2 + depthFrac * 2.2) +
        Math.sin(time * 0.65 - dy * 0.04) * 0.8 +
        this.windStrength * Math.sin(time * 3.8 + dy * 0.14) * 3.5;

      // Active ripples subtly wobble reflected trees passing through their rings
      for (const r of this.ripples) {
        const yDiff = destY - r.y;
        const aspectY = 0.29 + depthFrac * 0.13;
        const curRad = r.maxRadius * Math.pow(r.age / r.maxAge, 0.74);
        const yRadius = curRad * aspectY;
        const ringBand = Math.abs(Math.abs(yDiff) - yRadius);
        if (ringBand < 10) {
          const fade = (1 - r.age / r.maxAge) * r.strength * (1 - ringBand / 10);
          waveX += Math.sin(yDiff * 0.65 - r.age * 7) * fade * 5.2;
        }
      }

      ctx.drawImage(
        this.reflCanvas,
        0,
        srcYpx,
        rw,
        srcHpx,
        waveX - 6,
        destY,
        w + 12,
        stripH + 0.6,
      );
    }
    ctx.restore();

    // Glaze translucent seasonal watercolor pond wash over the reflection
    scene.drawPondWash(ctx, season);

    // Subtle underwater koi gliding beneath the surface (deep fish muted, rising fish clearer)
    this.koi.draw(ctx, scene, season);

    // Soft darkened shoreline water-edge reflection shadow
    ctx.beginPath();
    ctx.moveTo(0, scene.getShoreY(0));
    for (let i = 1; i <= segs; i++) {
      const x = (i / segs) * w;
      ctx.lineTo(x, scene.getShoreY(x));
    }
    ctx.strokeStyle = rgbToCss(season.palette.bankShade, 0.34);
    ctx.lineWidth = 7;
    ctx.stroke();

    // Draw concentric watercolor ripples on the still water surface
    this.drawRipples(ctx, scene, season);

    // Draw floating petals & leaves resting gently on the water
    this.drawFloatingLeaves(ctx, season);

    ctx.restore();
  }

  private drawRipples(ctx: CanvasRenderingContext2D, scene: ClearingScene, season: SeasonState): void {
    const p = season.palette;
    for (const r of this.ripples) {
      const u = clamp(r.age / r.maxAge, 0, 1);
      const easeOut = Math.pow(u, 0.74);
      const fade = Math.pow(1 - u, 1.55) * smoothstep(0, 0.06, u);
      if (fade <= 0.008) continue;

      const shoreY = scene.getShoreY(r.x);
      const depthFrac = clamp((r.y - shoreY) / Math.max(40, scene.height - shoreY), 0, 1);
      const aspectY = 0.27 + depthFrac * 0.14;

      for (let ring = 0; ring < r.rings; ring++) {
        const ringDelay = ring * 0.14;
        const ru = clamp((u - ringDelay) / (1 - ringDelay), 0, 1);
        if (ru <= 0) continue;
        const rx = r.maxRadius * Math.pow(ru, 0.74) * (1 - ring * 0.12);
        const ry = rx * aspectY;
        const ringFade = fade * (1 - ring * 0.28) * r.strength;

        // Outer delicate sumi-indigo water crest
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = rgbToCss(p.rippleInk, ringFade * 0.42);
        ctx.lineWidth = Math.max(0.7, (2.1 - ru * 1.1) * (1 - ring * 0.2));
        ctx.stroke();

        // Inner paper-light highlight ring (catches the sky light like calm water!)
        if (rx > 4) {
          ctx.beginPath();
          ctx.ellipse(r.x, r.y + 0.8, rx * 0.94, ry * 0.94, 0, 0, Math.PI * 2);
          ctx.strokeStyle = rgbToCss(p.paper, ringFade * 0.56);
          ctx.lineWidth = Math.max(0.55, 1.35 - ru * 0.7);
          ctx.stroke();
        }
      }

      // Faint colored bloom right at point of contact when a blossom petal or maple leaf lands
      if (r.tint && u < 0.35) {
        const bloomFade = (1 - u / 0.35) * 0.22 * r.strength;
        drawWashBlob(ctx, r.x, r.y, 6 + easeOut * 18, (6 + easeOut * 18) * aspectY, r.tint, bloomFade, Math.floor(r.x * 13), 0, 1);
      }
    }
  }

  private drawFloatingLeaves(ctx: CanvasRenderingContext2D, season: SeasonState): void {
    for (const fl of this.floatingLeaves) {
      const lifeFade =
        smoothstep(0, 0.4, fl.age) * (1 - smoothstep(fl.maxAge - 5.5, fl.maxAge, fl.age));
      if (lifeFade <= 0.01) continue;

      // Tiny underwater shadow/reflection directly beneath floating leaf
      ctx.save();
      ctx.translate(fl.x, fl.y + 2.4);
      ctx.scale(1, 0.48);
      drawBotanicalLeaf(ctx, fl.kind, 0, 0, fl.size * 1.05, fl.angle, darkenRgb(season.palette.pondDeep, 0.25), lifeFade * 0.28);
      ctx.restore();

      // Foreshortened floating leaf resting on surface
      ctx.save();
      ctx.translate(fl.x, fl.y);
      ctx.scale(1, 0.54);
      drawBotanicalLeaf(ctx, fl.kind, 0, 0, fl.size, fl.angle, fl.color, lifeFade * 0.88);
      ctx.restore();
    }
  }

  /** Draw airborne falling leaves, wind wisps, drifting seeds, and winter snowflakes over the whole scene. */
  drawAtmosphere(ctx: CanvasRenderingContext2D, season: SeasonState, time: number): void {
    const p = season.palette;

    // 1) Graceful watercolor wind ribbons
    for (const w of this.wisps) {
      const u = clamp(w.age / w.maxAge, 0, 1);
      const fade = Math.sin(u * Math.PI) * w.alpha;
      if (fade <= 0.005) continue;

      ctx.save();
      ctx.beginPath();
      const segs = 16;
      for (let i = 0; i <= segs; i++) {
        const f = i / segs;
        const px = w.x - this.windDir * f * w.length;
        const py = w.y + Math.sin(px * w.freq + w.phase + time * 1.5) * w.amp;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = rgbToCss(p.paper, fade * 1.45);
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.strokeStyle = rgbToCss(p.rippleInk, fade * 0.35);
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.restore();
    }

    // 2) Drifting seeds (fluffy pappus / winged samaras settling onto the far bank)
    for (const sd of this.seeds) {
      const u = clamp(sd.t, 0, 1);
      const fade = smoothstep(0, 0.08, u) * (1 - smoothstep(0.92, 1, u) * 0.3);
      ctx.save();
      ctx.translate(sd.x, sd.y);
      const tilt = Math.sin(time * 5 + sd.wobblePhase) * 0.35 + this.windDir * 0.25;
      ctx.rotate(tilt);

      // Pale floating pappus silk filaments
      ctx.strokeStyle = rgbToCss(p.paper, fade * 0.9);
      ctx.lineWidth = 0.9;
      for (let k = -2; k <= 2; k++) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(k * 2.6, -7.5 + Math.abs(k) * 0.8);
        ctx.stroke();
      }
      // Subtle luminous halo
      drawWashBlob(ctx, 0, -4, 6.5, 5, p.paper, fade * 0.45, Math.floor(sd.wobblePhase * 100), 0, 1);
      // Warm ink-brown seed kernel
      ctx.fillStyle = rgbToCss(p.inkWarm, fade * 0.9);
      ctx.beginPath();
      ctx.ellipse(0, 1.5, 2.0, 3.0, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3) Airborne fluttering petals & leaves
    for (const lf of this.fallingLeaves) {
      drawBotanicalLeaf(ctx, lf.kind, lf.x, lf.y, lf.size, lf.angle, lf.color, 0.88);
    }

    // 4) Gentle winter snowflakes (warm paper dots — never harsh sterile white)
    for (const fl of this.snowflakes) {
      ctx.fillStyle = rgbToCss(p.paper, 0.84);
      ctx.beginPath();
      ctx.arc(fl.x, fl.y, fl.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
