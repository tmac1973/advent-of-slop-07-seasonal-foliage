// Serene underwater Japanese koi (Nishikigoi) painted in translucent watercolor washes.
// Swim slowly beneath the pond surface with sinuous spine motion, occasionally rising
// to gently kiss/break the water surface and wake calm concentric ripples.

import { clamp, darkenRgb, hexToRgb, lerp, lerpRgb, mulberry32, rgbToCss, smoothstep, type RGB } from './math';
import type { ClearingScene } from './scene';
import type { SeasonState } from './seasons';

type KoiVariety = 'kohaku' | 'sanke' | 'ogon' | 'benigoi' | 'sumi';

interface KoiPatch {
  /** 0.1..0.75 along body from nose to tail */
  t: number;
  side: number; // -0.5..0.5
  rx: number;
  ry: number;
  color: RGB;
}

interface KoiFish {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  speed: number;
  baseSpeed: number;
  /** 0 = breaking water surface, 1 = deep beneath the pond */
  depth: number;
  targetDepth: number;
  length: number;
  width: number;
  swimPhase: number;
  variety: KoiVariety;
  baseColor: RGB;
  finColor: RGB;
  patches: KoiPatch[];
  /** Current wandering target inside pond */
  goalX: number;
  goalY: number;
  goalTimer: number;
  /** Surface-break cycle */
  surfaceCooldown: number;
  surfacingState: 'cruise' | 'rising' | 'kissing' | 'diving';
  surfaceTimer: number;
  didTriggerSurfaceRipple: boolean;
  /** Smooth articulated spine history for fluid S-curve turns */
  spine: Array<{ x: number; y: number }>;
  seed: number;
}

const KOI_PAL = {
  ivory: hexToRgb('#f0e5d2'),
  vermilion: hexToRgb('#c94a30'),
  persimmon: hexToRgb('#d86b42'),
  gold: hexToRgb('#d9a94c'),
  sumi: hexToRgb('#343235'),
  slate: hexToRgb('#5f6d78'),
  finPearl: hexToRgb('#efe7d8'),
};

export interface KoiSurfaceEvent {
  x: number;
  y: number;
  strength: number;
  tint: RGB;
}

export class KoiSchool {
  private fishes: KoiFish[] = [];
  private initialized = false;

  private init(scene: ClearingScene): void {
    this.initialized = true;
    const rng = mulberry32(77319);
    const varieties: KoiVariety[] = ['kohaku', 'ogon', 'sanke', 'benigoi', 'sumi', 'kohaku'];
    this.fishes = [];

    for (let i = 0; i < varieties.length; i++) {
      const variety = varieties[i]!;
      const x = scene.width * (0.14 + (i / varieties.length) * 0.72 + (rng() - 0.5) * 0.08);
      const shoreY = scene.getShoreY(x);
      const usablePondH = Math.max(70, scene.height - shoreY - 82);
      const y = shoreY + 18 + usablePondH * (0.12 + rng() * 0.72);
      const angle = rng() * Math.PI * 2;
      const length = 36 + rng() * 16;
      const width = length * (0.27 + rng() * 0.04);
      const baseSpeed = 14 + rng() * 9;

      const { baseColor, finColor, patches } = this.createPattern(variety, rng);
      const spine: Array<{ x: number; y: number }> = [];
      const segLen = length / 7;
      for (let s = 0; s < 8; s++) {
        spine.push({
          x: x - Math.cos(angle) * segLen * s,
          y: y - Math.sin(angle) * segLen * s,
        });
      }

      const depth = 0.45 + rng() * 0.42;
      this.fishes.push({
        x,
        y,
        vx: Math.cos(angle) * baseSpeed,
        vy: Math.sin(angle) * baseSpeed,
        angle,
        speed: baseSpeed,
        baseSpeed,
        depth,
        targetDepth: depth,
        length,
        width,
        swimPhase: rng() * Math.PI * 2,
        variety,
        baseColor,
        finColor,
        patches,
        goalX: x + (rng() - 0.5) * 240,
        goalY: y + (rng() - 0.5) * 90,
        goalTimer: 2 + rng() * 5,
        surfaceCooldown: 2.5 + i * 3.0 + rng() * 5,
        surfacingState: 'cruise',
        surfaceTimer: 0,
        didTriggerSurfaceRipple: false,
        spine,
        seed: Math.floor(rng() * 1e6),
      });
    }
  }

  private createPattern(
    variety: KoiVariety,
    rng: () => number,
  ): { baseColor: RGB; finColor: RGB; patches: KoiPatch[] } {
    const patches: KoiPatch[] = [];
    if (variety === 'kohaku') {
      const count = 2 + (rng() < 0.4 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        patches.push({
          t: 0.16 + i * 0.24 + (rng() - 0.5) * 0.08,
          side: (rng() - 0.5) * 0.35,
          rx: 0.14 + rng() * 0.08,
          ry: 0.38 + rng() * 0.16,
          color: KOI_PAL.vermilion,
        });
      }
      return { baseColor: KOI_PAL.ivory, finColor: KOI_PAL.finPearl, patches };
    }
    if (variety === 'sanke') {
      patches.push({ t: 0.2, side: 0.08, rx: 0.14, ry: 0.42, color: KOI_PAL.vermilion });
      patches.push({ t: 0.5, side: -0.1, rx: 0.12, ry: 0.36, color: KOI_PAL.vermilion });
      patches.push({ t: 0.34, side: -0.18, rx: 0.06, ry: 0.24, color: KOI_PAL.sumi });
      patches.push({ t: 0.62, side: 0.16, rx: 0.05, ry: 0.22, color: KOI_PAL.sumi });
      return { baseColor: KOI_PAL.ivory, finColor: KOI_PAL.finPearl, patches };
    }
    if (variety === 'ogon') {
      patches.push({ t: 0.3, side: 0, rx: 0.2, ry: 0.35, color: lerpRgb(KOI_PAL.gold, KOI_PAL.ivory, 0.35) });
      return { baseColor: KOI_PAL.gold, finColor: lerpRgb(KOI_PAL.gold, KOI_PAL.ivory, 0.5), patches };
    }
    if (variety === 'benigoi') {
      patches.push({ t: 0.28, side: 0, rx: 0.22, ry: 0.36, color: KOI_PAL.vermilion });
      return { baseColor: KOI_PAL.persimmon, finColor: lerpRgb(KOI_PAL.persimmon, KOI_PAL.ivory, 0.45), patches };
    }
    // Sumi / Asagi quiet dark shadow koi
    patches.push({ t: 0.22, side: 0.1, rx: 0.12, ry: 0.32, color: KOI_PAL.vermilion });
    return { baseColor: KOI_PAL.slate, finColor: lerpRgb(KOI_PAL.slate, KOI_PAL.ivory, 0.35), patches };
  }

  resize(scene: ClearingScene): void {
    if (!this.initialized) {
      this.init(scene);
      return;
    }
    for (const f of this.fishes) {
      f.x = clamp(f.x, 40, Math.max(50, scene.width - 40));
      const minY = scene.getShoreY(f.x) + 22;
      const maxY = Math.max(minY + 16, scene.height - 82);
      f.y = clamp(f.y, minY, maxY);
    }
  }

  /** Gently notify koi of a water disturbance (a strong splash near them makes them lazily glide deeper/away;
   *  a gentle falling leaf nearby can peacefully draw a curious koi toward the surface!). */
  onPondInterest(x: number, y: number, isGentleLeaf: boolean): void {
    for (const f of this.fishes) {
      const dx = x - f.x;
      const dy = (y - f.y) * 1.9;
      const dist = Math.hypot(dx, dy);
      if (!isGentleLeaf && dist < 95) {
        // Calm graceful turn away & glide slightly deeper
        const awayAng = Math.atan2(f.y - y, f.x - x);
        f.goalX = f.x + Math.cos(awayAng) * 140;
        f.goalY = f.y + Math.sin(awayAng) * 65;
        f.goalTimer = 3.5;
        f.speed = Math.min(f.baseSpeed * 2.0, f.speed + 14);
        f.targetDepth = clamp(f.depth + 0.32, 0.58, 0.92);
        if (f.surfacingState === 'rising') f.surfacingState = 'diving';
      } else if (isGentleLeaf && dist > 24 && dist < 175 && f.surfacingState === 'cruise' && f.surfaceCooldown < 12) {
        // Curious koi drifts slowly toward a newly fallen petal/leaf!
        if (Math.random() < 0.35) {
          f.goalX = x;
          f.goalY = y;
          f.goalTimer = 5.5;
          f.surfaceCooldown = Math.min(f.surfaceCooldown, 2.2);
        }
      }
    }
  }

  update(
    dt: number,
    scene: ClearingScene,
    season: SeasonState,
    onSurfaceBreak: (ev: KoiSurfaceEvent) => void,
  ): void {
    if (!this.initialized) this.init(scene);

    // Koi move even more calmly and stay slightly deeper in winter chill
    const winterChill = season.winterness;
    const speedMult = lerp(1.0, 0.56, winterChill);

    for (const f of this.fishes) {
      // 1) Pick serene wandering targets inside the pond
      f.goalTimer -= dt;
      const distToGoal = Math.hypot(f.goalX - f.x, (f.goalY - f.y) * 1.8);
      if (f.goalTimer <= 0 || distToGoal < 36) {
        const marginX = Math.min(95, scene.width * 0.08);
        f.goalX = marginX + Math.random() * Math.max(40, scene.width - marginX * 2);
        const shoreY = scene.getShoreY(f.goalX);
        const usablePondSpan = Math.max(50, scene.height - shoreY - 82);
        f.goalY = shoreY + 18 + usablePondSpan * (0.08 + Math.random() * 0.82);
        f.goalTimer = 5 + Math.random() * 8;
      }

      // 2) Occasional calm surfacing behavior (break surface -> wake ripple -> dive gently back)
      if (f.surfacingState === 'cruise') {
        f.surfaceCooldown -= dt * lerp(1.0, 0.35, winterChill);
        if (f.surfaceCooldown <= 0) {
          f.surfacingState = 'rising';
          f.targetDepth = 0.02;
          f.surfaceTimer = 0;
          f.didTriggerSurfaceRipple = false;
        }
      } else if (f.surfacingState === 'rising') {
        f.targetDepth = 0.0;
        if (f.depth <= 0.09) {
          f.surfacingState = 'kissing';
          f.surfaceTimer = 0.55 + Math.random() * 0.55;
          if (!f.didTriggerSurfaceRipple) {
            f.didTriggerSurfaceRipple = true;
            const noseX = f.x + Math.cos(f.angle) * f.length * 0.25;
            const noseY = f.y + Math.sin(f.angle) * f.length * 0.14;
            onSurfaceBreak({
              x: noseX,
              y: noseY,
              strength: 0.62 + Math.random() * 0.22,
              tint: f.baseColor,
            });
          }
        }
      } else if (f.surfacingState === 'kissing') {
        f.surfaceTimer -= dt;
        // Subtle second delicate tail/dorsal ripple as it turns downward
        if (f.surfaceTimer <= 0) {
          f.surfacingState = 'diving';
          f.targetDepth = 0.5 + Math.random() * 0.36;
          f.surfaceCooldown = 10 + Math.random() * 14;
          onSurfaceBreak({
            x: f.x,
            y: f.y,
            strength: 0.44,
            tint: f.baseColor,
          });
        }
      } else if (f.surfacingState === 'diving') {
        if (Math.abs(f.depth - f.targetDepth) < 0.08) {
          f.surfacingState = 'cruise';
        }
      }

      // Smooth vertical diving/rising
      const depthRate = f.surfacingState === 'rising' ? 0.55 : f.surfacingState === 'diving' ? 0.42 : 0.22;
      f.depth = lerp(f.depth, f.targetDepth, clamp(dt * depthRate, 0, 1));

      // 3) Smooth steering toward goal (perspective-aware horizontal preference so swimming looks natural across pond!)
      const desiredAngle = Math.atan2((f.goalY - f.y) * 1.45, f.goalX - f.x);
      let angleDiff = desiredAngle - f.angle;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

      const turnRate = 0.68 + (f.speed / f.baseSpeed) * 0.25;
      f.angle += clamp(angleDiff, -turnRate * dt, turnRate * dt);

      // Gentle speed relaxation (slightly slower when kissing the surface)
      const desiredSpeed =
        f.baseSpeed * speedMult * (f.surfacingState === 'kissing' ? 0.58 : 1.0);
      f.speed = lerp(f.speed, desiredSpeed, clamp(dt * 1.2, 0, 1));

      // Perspective foreshortening on vertical swimming velocity
      const yScale = 0.54;
      f.vx = Math.cos(f.angle) * f.speed;
      f.vy = Math.sin(f.angle) * f.speed * yScale;
      f.x += f.vx * dt;
      f.y += f.vy * dt;

      // Soft invisible pond boundary keep-in (never clips onto far bank or off screen)
      const minX = 30;
      const maxX = Math.max(40, scene.width - 30);
      if (f.x < minX) {
        f.x = minX;
        f.goalX = minX + 140;
      } else if (f.x > maxX) {
        f.x = maxX;
        f.goalX = maxX - 140;
      }
      const shoreY = scene.getShoreY(f.x) + 20;
      const maxY = Math.max(shoreY + 20, scene.height - 80);
      if (f.y < shoreY) {
        f.y = shoreY;
        f.goalY = shoreY + 60;
      } else if (f.y > maxY) {
        f.y = maxY;
        f.goalY = maxY - 55;
      }

      // 4) Update sinuous spine chain with subtle tail-beat wave
      f.swimPhase += dt * (2.6 + (f.speed / 16) * 2.1);
      const head = f.spine[0]!;
      head.x = f.x;
      head.y = f.y;

      const shoreAtFish = scene.getShoreY(f.x);
      const pondFrac = clamp((f.y - shoreAtFish) / Math.max(60, scene.height - shoreAtFish), 0, 1);
      const perspScale = lerp(0.68, 1.18, pondFrac);
      const segLen = (f.length * perspScale) / (f.spine.length - 1);

      for (let s = 1; s < f.spine.length; s++) {
        const prev = f.spine[s - 1]!;
        const cur = f.spine[s]!;
        let dx = cur.x - prev.x;
        let dy = cur.y - prev.y;
        const d = Math.hypot(dx, dy) || 1;
        dx /= d;
        dy /= d;

        // Lateral sinusoidal swimming wave grows gently from mid-body to tail
        const waveAmp = (s / f.spine.length) * (s / f.spine.length) * 0.24 * segLen;
        const wave = Math.sin(f.swimPhase - s * 0.72) * waveAmp;
        const nx = -dy;
        const ny = dx;

        cur.x = prev.x + dx * segLen + nx * wave * 0.35;
        cur.y = prev.y + dy * segLen + ny * wave * 0.22;
      }
    }
  }

  /** Draw all koi submerged softly beneath the pond glaze (deep fish first, surfacing fish on top!). */
  draw(ctx: CanvasRenderingContext2D, scene: ClearingScene, season: SeasonState): void {
    if (!this.initialized || this.fishes.length === 0) return;

    // Sort deepest first so rising koi gracefully glide over deeper companions
    const sorted = [...this.fishes].sort((a, b) => b.depth - a.depth);
    const pondTint = lerpRgb(season.palette.pondTop, season.palette.pondDeep, 0.58);
    const shadowCol = darkenRgb(season.palette.pondDeep, 0.34);

    for (const f of sorted) {
      const shoreY = scene.getShoreY(f.x);
      const pondFrac = clamp((f.y - shoreY) / Math.max(60, scene.height - shoreY), 0, 1);
      const perspScale = lerp(0.68, 1.18, pondFrac);

      // Depth water veiling: deeper koi blend softly into pond watercolor wash;
      // surfacing koi emerge clearer & brighter!
      const veil = clamp(f.depth * 0.76, 0.05, 0.78);
      const bodyAlpha = lerp(0.84, 0.32, f.depth);
      const bodyCol = lerpRgb(f.baseColor, pondTint, veil * 0.65);
      const finCol = lerpRgb(f.finColor, pondTint, veil * 0.72);

      // Compute spine tangent/normals and organic teardrop koi profile widths
      const n = f.spine.length;
      const halfWidths: number[] = [];
      const normals: Array<{ x: number; y: number }> = [];

      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        const prev = f.spine[Math.max(0, i - 1)]!;
        const next = f.spine[Math.min(n - 1, i + 1)]!;
        let tx = next.x - prev.x;
        let ty = next.y - prev.y;
        const tl = Math.hypot(tx, ty) || 1;
        tx /= tl;
        ty /= tl;
        normals.push({ x: -ty, y: tx });

        // Classic graceful koi profile: rounded nose -> broad shoulders at u≈0.26 -> slender peduncle
        const profile =
          u < 0.25
            ? Math.sin((u / 0.25) * Math.PI * 0.5)
            : Math.pow(1 - (u - 0.25) / 0.78, 1.35);
        halfWidths.push(Math.max(0.8, f.width * 0.5 * perspScale * profile));
      }

      // 1) Soft deeper-water shadow slightly offset downward (creates instant depth beneath surface!)
      const shadowOffsetY = lerp(7.5, 2.2, f.depth) * perspScale;
      const shadowOffsetX = lerp(3.5, 1.0, f.depth) * perspScale;
      ctx.save();
      ctx.translate(shadowOffsetX, shadowOffsetY);
      this.traceBodyPath(ctx, f.spine, normals, halfWidths, 1.08);
      ctx.fillStyle = rgbToCss(shadowCol, lerp(0.22, 0.1, f.depth));
      ctx.fill();
      ctx.restore();

      // 2) Flowing translucent pectoral fins at shoulder (segment 2)
      const p2 = f.spine[2]!;
      const n2 = normals[2]!;
      const finRow = Math.sin(f.swimPhase * 0.85) * 0.28;
      const headDir = Math.atan2(f.spine[0]!.y - f.spine[2]!.y, f.spine[0]!.x - f.spine[2]!.x);
      const finLen = f.width * 0.92 * perspScale;
      const finWid = f.width * 0.36 * perspScale;
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(p2.x + n2.x * halfWidths[2]! * side * 0.65, p2.y + n2.y * halfWidths[2]! * side * 0.65);
        ctx.rotate(headDir + side * (1.88 + finRow * side));
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(finLen * 0.45, -finWid * side, finLen, 0);
        ctx.quadraticCurveTo(finLen * 0.4, finWid * 0.45 * side, 0, 0);
        ctx.closePath();
        ctx.fillStyle = rgbToCss(finCol, bodyAlpha * 0.55);
        ctx.fill();
        ctx.restore();
      }

      // 3) Translucent silk-brush tail fin trailing behind the peduncle
      const tailBase = f.spine[n - 1]!;
      const tailPrev = f.spine[n - 2]!;
      const tailAng = Math.atan2(tailBase.y - tailPrev.y, tailBase.x - tailPrev.x);
      const tailWave = Math.sin(f.swimPhase - 3.6) * 0.28;
      const tailLen = f.length * 0.34 * perspScale;
      const tailSpread = f.width * 0.56 * perspScale;

      ctx.save();
      ctx.translate(tailBase.x, tailBase.y);
      ctx.rotate(tailAng + tailWave);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(tailLen * 0.55, -tailSpread * 0.85, tailLen, -tailSpread * 0.58);
      ctx.quadraticCurveTo(tailLen * 0.72, 0, tailLen, tailSpread * 0.58);
      ctx.quadraticCurveTo(tailLen * 0.55, tailSpread * 0.85, 0, 0);
      ctx.closePath();
      ctx.fillStyle = rgbToCss(finCol, bodyAlpha * 0.62);
      ctx.fill();
      ctx.restore();

      // 4) Soft watercolor body wash (two slightly layered passes for authentic wet pigment depth)
      this.traceBodyPath(ctx, f.spine, normals, halfWidths, 1.0);
      ctx.fillStyle = rgbToCss(bodyCol, bodyAlpha);
      ctx.fill();

      // Clip organic Nishikigoi markings (vermilion / sumi spots) cleanly inside the koi silhouette!
      ctx.save();
      this.traceBodyPath(ctx, f.spine, normals, halfWidths, 0.96);
      ctx.clip();

      for (const pt of f.patches) {
        const idxF = pt.t * (n - 1);
        const idx = clamp(Math.floor(idxF), 0, n - 2);
        const frac = idxF - idx;
        const a = f.spine[idx]!;
        const b = f.spine[idx + 1]!;
        const px = lerp(a.x, b.x, frac);
        const py = lerp(a.y, b.y, frac);
        const norm = normals[idx]!;
        const hw = halfWidths[idx]!;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);

        const pCol = lerpRgb(pt.color, pondTint, veil * 0.62);
        ctx.save();
        ctx.translate(px + norm.x * hw * pt.side, py + norm.y * hw * pt.side);
        ctx.rotate(ang);
        ctx.fillStyle = rgbToCss(pCol, bodyAlpha * 0.88);
        ctx.beginPath();
        ctx.ellipse(0, 0, f.length * pt.rx * perspScale, hw * pt.ry * 1.45, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Faint subtle dorsal ridge watercolor highlight when rising close to the surface
      const surfaceGlow = smoothstep(0.4, 0.0, f.depth);
      if (surfaceGlow > 0.05) {
        const p1 = f.spine[1]!;
        const p3 = f.spine[3]!;
        ctx.strokeStyle = rgbToCss(season.palette.paper, surfaceGlow * 0.48);
        ctx.lineWidth = Math.max(1.0, halfWidths[2]! * 0.45);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p3.x, p3.y);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private traceBodyPath(
    ctx: CanvasRenderingContext2D,
    spine: Array<{ x: number; y: number }>,
    normals: Array<{ x: number; y: number }>,
    halfWidths: number[],
    scale: number,
  ): void {
    const n = spine.length;
    ctx.beginPath();
    const nose = spine[0]!;
    const p1 = spine[1]!;
    const noseDirX = nose.x - p1.x;
    const noseDirY = nose.y - p1.y;
    const nl = Math.hypot(noseDirX, noseDirY) || 1;
    const tipX = nose.x + (noseDirX / nl) * halfWidths[1]! * 0.55;
    const tipY = nose.y + (noseDirY / nl) * halfWidths[1]! * 0.55;

    ctx.moveTo(tipX, tipY);
    for (let i = 1; i < n; i++) {
      const p = spine[i]!;
      const nm = normals[i]!;
      const w = halfWidths[i]! * scale;
      ctx.lineTo(p.x + nm.x * w, p.y + nm.y * w);
    }
    const tail = spine[n - 1]!;
    ctx.lineTo(tail.x, tail.y);
    for (let i = n - 1; i >= 1; i--) {
      const p = spine[i]!;
      const nm = normals[i]!;
      const w = halfWidths[i]! * scale;
      ctx.lineTo(p.x - nm.x * w, p.y - nm.y * w);
    }
    ctx.closePath();
  }
}
