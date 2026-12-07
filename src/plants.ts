// Organic procedural growth simulation for 7 Japanese plant species rendered in watercolor brush strokes.
// Every seed grows dynamically with randomized branching, cambial thickening, seasonal foliage/blooming,
// winter dormancy & snow cover, spring re-budding, and real-time leaf/petal detachment.

import {
  clamp,
  darkenRgb,
  hexToRgb,
  lerp,
  lerpRgb,
  mulberry32,
  rgbToCss,
  sampleQuad,
  smoothstep,
  type Point,
  type RGB,
  type Rng,
} from './math';
import type { ClearingScene } from './scene';
import type { SeasonState } from './seasons';
import {
  buildStroke,
  drawStroke,
  drawWashBlob,
  type WatercolorStroke,
} from './watercolor';

export type SpeciesId = 'sakura' | 'momiji' | 'take' | 'matsu' | 'icho' | 'yanagi' | 'susuki';

export interface SpeciesInfo {
  id: SpeciesId;
  kanji: string;
  name: string;
  subtitle: string;
  swatch: string;
  evergreen: boolean;
}

export const SPECIES_LIST: ReadonlyArray<SpeciesInfo> = [
  { id: 'sakura', kanji: '桜', name: 'Sakura', subtitle: 'Mountain cherry', swatch: '#df9bab', evergreen: false },
  { id: 'momiji', kanji: '紅葉', name: 'Momiji', subtitle: 'Japanese maple', swatch: '#c9432e', evergreen: false },
  { id: 'take', kanji: '竹', name: 'Take', subtitle: 'Bamboo grove', swatch: '#658c56', evergreen: true },
  { id: 'matsu', kanji: '松', name: 'Matsu', subtitle: 'Bonsai pine', swatch: '#3f634f', evergreen: true },
  { id: 'icho', kanji: '銀杏', name: 'Ichō', subtitle: 'Golden ginkgo', swatch: '#dfb23a', evergreen: false },
  { id: 'yanagi', kanji: '柳', name: 'Yanagi', subtitle: 'Weeping willow', swatch: '#7fa15b', evergreen: false },
  { id: 'susuki', kanji: '芒', name: 'Susuki', subtitle: 'Silver grass', swatch: '#c2ac74', evergreen: false },
];

export type FallingKind = 'sakura_petal' | 'maple_leaf' | 'ginkgo_leaf' | 'bamboo_leaf' | 'pine_needle' | 'willow_leaf' | 'grass_plume';

export interface ShedLeafEvent {
  x: number;
  y: number;
  kind: FallingKind;
  color: RGB;
  size: number;
}

interface BranchNode {
  id: number;
  parentId: number | null;
  order: number;
  /** Local coordinates relative to plant root (in normalized unit space, scaled by plant.unitScale) */
  start: Point;
  ctrl: Point;
  end: Point;
  baseWidth: number;
  maxWidth: number;
  angle: number;
  length: number;
  /** 0..1 elongation progress */
  progress: number;
  growthSpeed: number;
  spawnThreshold: number;
  hasSpawned: boolean;
  seed: number;
  profile: 'trunk' | 'branch' | 'bamboo' | 'blade' | 'tip';
  isWeepingCurtain?: boolean;
  isBambooNode?: boolean;
  culmIndex?: number;
  stroke: WatercolorStroke | null;
  strokeWidthSnapshot: number;
  /** Foliage puffs attached along or at tip of this branch */
  clusters: FoliageCluster[];
}

interface FoliageCluster {
  tOnBranch: number; // 0..1 along branch
  offsetX: number;
  offsetY: number;
  radius: number;
  growth: number; // 0..1 organic emergence
  seed: number;
  hueJitter: number; // -1..1
  /** Individual leaf offsets/angles pre-seeded for crisp watercolor leaf details */
  leaves: Array<{ dx: number; dy: number; ang: number; size: number; tone: number }>;
}

interface BambooShootSpec {
  offsetX: number;
  delayAge: number;
  spawned: boolean;
  maxNodes: number;
  lean: number;
  thickness: number;
  seed: number;
}

export interface Plant {
  id: number;
  species: SpeciesId;
  nx: number;
  depth: number;
  seed: number;
  rng: Rng;
  age: number;
  /** 0..1 seed germination before first shoot appears */
  germination: number;
  /** Overall scale multiplier (individual genetic vigor) */
  vigor: number;
  /** Horizontal lean preference (-1..1) */
  leanBias: number;
  /** Maximum branching depth for this individual */
  maxOrder: number;
  /** Cached world root position */
  rootX: number;
  rootY: number;
  unitScale: number;
  phase: number;
  branches: BranchNode[];
  nextBranchId: number;
  bambooShoots: BambooShootSpec[];
  shedCooldown: number;
  /** Per-plant foliage fullness (tracks seasonal leafing/shedding smoothly) */
  seasonalLeafLevel: number;
}

// Traditional Japanese watercolor pigment palette per species
const PAL = {
  sakuraBark: hexToRgb('#40322b'),
  sakuraBud: hexToRgb('#d87d92'),
  sakuraPink1: hexToRgb('#efc0ca'),
  sakuraPink2: hexToRgb('#e298aa'),
  sakuraPink3: hexToRgb('#f6dce2'),
  sakuraSummer1: hexToRgb('#6d9157'),
  sakuraSummer2: hexToRgb('#87a86a'),
  sakuraAutumn1: hexToRgb('#c57b45'),
  sakuraAutumn2: hexToRgb('#b3593a'),

  momijiBark: hexToRgb('#4e362c'),
  momijiSpring1: hexToRgb('#97b55e'),
  momijiSpring2: hexToRgb('#b7c873'),
  momijiSummer1: hexToRgb('#4c7a4f'),
  momijiSummer2: hexToRgb('#64915a'),
  momijiAutumn1: hexToRgb('#c73828'),
  momijiAutumn2: hexToRgb('#df5930'),
  momijiAutumn3: hexToRgb('#d98732'),

  bambooCulm1: hexToRgb('#6c8d55'),
  bambooCulm2: hexToRgb('#84a164'),
  bambooNode: hexToRgb('#3d5434'),
  bambooLeaf1: hexToRgb('#4f7848'),
  bambooLeaf2: hexToRgb('#6f9659'),
  bambooDry: hexToRgb('#bfa668'),

  pineBark: hexToRgb('#493b31'),
  pineNeedle1: hexToRgb('#345443'),
  pineNeedle2: hexToRgb('#486e56'),
  pineNeedle3: hexToRgb('#284237'),

  ginkgoBark: hexToRgb('#685b4d'),
  ginkgoSpring: hexToRgb('#8ab060'),
  ginkgoSummer: hexToRgb('#699453'),
  ginkgoGold1: hexToRgb('#e3b434'),
  ginkgoGold2: hexToRgb('#f0cb56'),
  ginkgoGold3: hexToRgb('#ca9126'),

  willowBark: hexToRgb('#554839'),
  willowSpring: hexToRgb('#8fb05f'),
  willowSummer: hexToRgb('#648a53'),
  willowAutumn: hexToRgb('#c8b358'),

  grassSpring: hexToRgb('#7a9b5a'),
  grassSummer: hexToRgb('#5f834a'),
  grassAutumn: hexToRgb('#b89d5e'),
  grassWinter: hexToRgb('#afa185'),
  plumeCream: hexToRgb('#eee3cc'),
  plumeWarm: hexToRgb('#d8c4a0'),
};

export function drawBotanicalLeaf(
  ctx: CanvasRenderingContext2D,
  kind: FallingKind,
  x: number,
  y: number,
  size: number,
  angle: number,
  color: RGB,
  alpha: number,
): void {
  if (alpha <= 0.01 || size <= 0.4) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  const edgeCol = rgbToCss(darkenRgb(color, 0.22), alpha * 0.45);
  ctx.fillStyle = rgbToCss(color, alpha);
  ctx.strokeStyle = edgeCol;
  ctx.lineWidth = Math.max(0.4, size * 0.08);

  if (kind === 'sakura_petal') {
    // Classic notched cherry blossom petal
    ctx.beginPath();
    ctx.moveTo(0, size * 0.55);
    ctx.bezierCurveTo(-size * 0.65, size * 0.15, -size * 0.55, -size * 0.55, -size * 0.15, -size * 0.55);
    ctx.lineTo(0, -size * 0.32);
    ctx.lineTo(size * 0.15, -size * 0.55);
    ctx.bezierCurveTo(size * 0.55, -size * 0.55, size * 0.65, size * 0.15, 0, size * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'maple_leaf') {
    // 5-lobed Japanese momiji palmate star leaf
    ctx.beginPath();
    const lobes = [-1.45, -0.72, 0, 0.72, 1.45];
    const lengths = [0.58, 0.88, 1.08, 0.88, 0.58];
    ctx.moveTo(0, size * 0.35);
    for (let i = 0; i < lobes.length; i++) {
      const a = lobes[i]! - Math.PI * 0.5;
      const r = size * lengths[i]!;
      const tipX = Math.cos(a) * r;
      const tipY = Math.sin(a) * r;
      const aPrev = a - 0.32;
      const aNext = a + 0.32;
      ctx.lineTo(Math.cos(aPrev) * r * 0.34, Math.sin(aPrev) * r * 0.34);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(Math.cos(aNext) * r * 0.34, Math.sin(aNext) * r * 0.34);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'ginkgo_leaf') {
    // Iconic bilobed ginkgo fan
    ctx.beginPath();
    ctx.moveTo(0, size * 0.55);
    ctx.quadraticCurveTo(-size * 0.45, 0, -size * 0.78, -size * 0.32);
    ctx.quadraticCurveTo(-size * 0.45, -size * 0.72, -size * 0.08, -size * 0.48);
    ctx.lineTo(0, -size * 0.25);
    ctx.lineTo(size * 0.08, -size * 0.48);
    ctx.quadraticCurveTo(size * 0.45, -size * 0.72, size * 0.78, -size * 0.32);
    ctx.quadraticCurveTo(size * 0.45, 0, 0, size * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'bamboo_leaf' || kind === 'willow_leaf') {
    // Slender pointed calligraphic lance leaf
    const w = kind === 'willow_leaf' ? size * 0.24 : size * 0.28;
    const l = size * 1.15;
    ctx.beginPath();
    ctx.moveTo(-l * 0.5, 0);
    ctx.quadraticCurveTo(0, -w, l * 0.5, 0);
    ctx.quadraticCurveTo(0, w, -l * 0.5, 0);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'pine_needle') {
    // Pair of delicate pine needles
    ctx.strokeStyle = rgbToCss(color, alpha);
    ctx.lineWidth = Math.max(0.7, size * 0.14);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, size * 0.4);
    ctx.lineTo(-size * 0.25, -size * 0.55);
    ctx.moveTo(0, size * 0.4);
    ctx.lineTo(size * 0.22, -size * 0.52);
    ctx.stroke();
  } else {
    // Feathery silver grass plume tuft
    ctx.strokeStyle = rgbToCss(color, alpha);
    ctx.lineWidth = Math.max(0.6, size * 0.13);
    ctx.lineCap = 'round';
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.moveTo(0, size * 0.35);
      ctx.quadraticCurveTo(k * size * 0.14, 0, k * size * 0.26, -size * 0.48);
      ctx.stroke();
    }
  }

  ctx.restore();
}

export class PlantGarden {
  plants: Plant[] = [];
  private nextPlantId = 1;
  private maxPlants = 22;

  clear(): void {
    this.plants = [];
  }

  plantSeed(species: SpeciesId, nx: number, depth: number, scene: ClearingScene): Plant {
    // Keep garden serene and performant; if over cap, softly retire oldest tiny grass or oldest plant
    if (this.plants.length >= this.maxPlants) {
      this.plants.shift();
    }

    const seed = Math.floor(Math.random() * 1e9) ^ (this.nextPlantId * 2654435761);
    const rng = mulberry32(seed);
    const pt = scene.bankPoint(nx, depth);
    const unitScale = (Math.min(scene.width, scene.height) / 720) * (0.76 + depth * 0.32);

    // Slight bias to lean gently toward the open center of the pond clearing
    const centerPull = (0.5 - nx) * 0.45;
    const leanBias = clamp(centerPull + (rng() - 0.5) * 0.65, -0.75, 0.75);
    const vigor = 0.84 + rng() * 0.36;

    const plant: Plant = {
      id: this.nextPlantId++,
      species,
      nx,
      depth,
      seed,
      rng,
      age: 0,
      germination: 0,
      vigor,
      leanBias,
      maxOrder: species === 'susuki' ? 1 : species === 'take' ? 6 : species === 'matsu' ? 3 : 4,
      rootX: pt.x,
      rootY: pt.y,
      unitScale,
      phase: rng() * Math.PI * 2,
      branches: [],
      nextBranchId: 1,
      bambooShoots: [],
      shedCooldown: 1.5 + rng() * 3,
      seasonalLeafLevel: 1,
    };

    this.initRootShoots(plant);
    this.plants.push(plant);
    // Depth-sort plants so closer-to-shore plants naturally render in front of back-bank plants
    this.plants.sort((a, b) => a.depth - b.depth);
    return plant;
  }

  resize(scene: ClearingScene): void {
    for (const plant of this.plants) {
      const pt = scene.bankPoint(plant.nx, plant.depth);
      plant.rootX = pt.x;
      plant.rootY = pt.y;
      plant.unitScale = (Math.min(scene.width, scene.height) / 720) * (0.76 + plant.depth * 0.32);
      for (const b of plant.branches) {
        b.stroke = null; // Rebuild strokes cleanly at new resolution
      }
    }
  }

  private initRootShoots(plant: Plant): void {
    const rng = plant.rng;
    const v = plant.vigor;

    if (plant.species === 'take') {
      // Primary bamboo shoot + 2–3 staggered companion rhizome shoots
      const shootCount = 3 + Math.floor(rng() * 2);
      for (let i = 0; i < shootCount; i++) {
        const offsetX = i === 0 ? 0 : (i % 2 === 0 ? 1 : -1) * (9 + i * 7 + rng() * 10);
        plant.bambooShoots.push({
          offsetX,
          delayAge: i === 0 ? 0 : 6 + i * 6.5 + rng() * 5,
          spawned: false,
          maxNodes: Math.floor((6 + rng() * 4) * (i === 0 ? 1.05 : 0.72 + rng() * 0.35)),
          lean: plant.leanBias * 0.14 + (rng() - 0.5) * 0.18 + offsetX * 0.004,
          thickness: (5.6 - i * 0.5 + rng() * 1.4) * v,
          seed: Math.floor(rng() * 1e7),
        });
      }
      return;
    }

    if (plant.species === 'susuki') {
      // Clump of 10–14 organically arching silver-grass blades + 3–5 feathery stalks
      const blades = 10 + Math.floor(rng() * 5);
      for (let i = 0; i < blades; i++) {
        const fan = (i / Math.max(1, blades - 1) - 0.5) * 2;
        const angle = -Math.PI * 0.5 + fan * (0.62 + rng() * 0.18) + (rng() - 0.5) * 0.15;
        const isPlumeStalk = i % 3 === 1;
        const len = (isPlumeStalk ? 58 + rng() * 34 : 36 + rng() * 28) * v;
        const bend = fan * len * (0.45 + rng() * 0.35);
        const start = { x: fan * 6, y: 0 };
        const end = { x: start.x + Math.cos(angle) * len + bend * 0.55, y: start.y + Math.sin(angle) * len };
        const ctrl = { x: start.x + Math.cos(angle) * len * 0.45, y: start.y + Math.sin(angle) * len * 0.72 };

        const clusters: FoliageCluster[] = [];
        if (isPlumeStalk) {
          clusters.push(this.createCluster(0.95, 0, 0, (12 + rng() * 6) * v, 'susuki', rng));
        }

        plant.branches.push({
          id: plant.nextBranchId++,
          parentId: null,
          order: 0,
          start,
          ctrl,
          end,
          baseWidth: (isPlumeStalk ? 2.4 : 2.9) * v,
          maxWidth: (isPlumeStalk ? 2.8 : 3.4) * v,
          angle,
          length: len,
          progress: 0,
          growthSpeed: (0.048 + rng() * 0.025) * (isPlumeStalk ? 0.85 : 1.0),
          spawnThreshold: 1.5,
          hasSpawned: true,
          seed: Math.floor(rng() * 1e7),
          profile: 'blade',
          stroke: null,
          strokeWidthSnapshot: 0,
          clusters,
        });
      }
      return;
    }

    // Woody trees: sakura, momiji, matsu, icho, yanagi
    let trunkLen = 52 * v;
    let trunkWidth = 9.5 * v;
    let trunkAngle = -Math.PI * 0.5 + plant.leanBias * 0.24;
    let curveX = (rng() - 0.5) * 20;
    let growthSpeed = 0.036;

    if (plant.species === 'sakura') {
      trunkLen = (54 + rng() * 18) * v;
      trunkWidth = (10 + rng() * 2.5) * v;
      trunkAngle = -Math.PI * 0.5 + plant.leanBias * 0.26;
      curveX = plant.leanBias * 18 + (rng() - 0.5) * 16;
      growthSpeed = 0.034;
    } else if (plant.species === 'momiji') {
      // Lower, gracefully crooked bonsai-like maple trunk
      trunkLen = (36 + rng() * 14) * v;
      trunkWidth = (8.5 + rng() * 2.2) * v;
      trunkAngle = -Math.PI * 0.5 + plant.leanBias * 0.34;
      curveX = plant.leanBias * 22 + (rng() - 0.5) * 14;
      growthSpeed = 0.036;
    } else if (plant.species === 'matsu') {
      // Sculptural winding wind-swept bonsai pine
      trunkLen = (44 + rng() * 16) * v;
      trunkWidth = (11.5 + rng() * 2.8) * v;
      trunkAngle = -Math.PI * 0.5 + plant.leanBias * 0.42;
      curveX = -plant.leanBias * 20 + (rng() - 0.5) * 18;
      growthSpeed = 0.026; // Pines grow most calmly and meditatively
    } else if (plant.species === 'icho') {
      // Noble upright ginkgo
      trunkLen = (62 + rng() * 18) * v;
      trunkWidth = (9.5 + rng() * 2.0) * v;
      trunkAngle = -Math.PI * 0.5 + plant.leanBias * 0.1;
      curveX = (rng() - 0.5) * 10;
      growthSpeed = 0.032;
    } else if (plant.species === 'yanagi') {
      // Arching willow leaning slightly toward the water
      trunkLen = (58 + rng() * 18) * v;
      trunkWidth = (10.5 + rng() * 2.5) * v;
      trunkAngle = -Math.PI * 0.5 + plant.leanBias * 0.32;
      curveX = plant.leanBias * 18;
      growthSpeed = 0.04;
    }

    const start = { x: 0, y: 0 };
    const end = {
      x: Math.cos(trunkAngle) * trunkLen,
      y: Math.sin(trunkAngle) * trunkLen,
    };
    const ctrl = {
      x: end.x * 0.48 + curveX,
      y: end.y * 0.52,
    };

    plant.branches.push({
      id: plant.nextBranchId++,
      parentId: null,
      order: 0,
      start,
      ctrl,
      end,
      baseWidth: trunkWidth * 0.42,
      maxWidth: trunkWidth,
      angle: trunkAngle,
      length: trunkLen,
      progress: 0,
      growthSpeed,
      spawnThreshold: 0.78 + rng() * 0.14,
      hasSpawned: false,
      seed: Math.floor(rng() * 1e7),
      profile: 'trunk',
      stroke: null,
      strokeWidthSnapshot: 0,
      clusters: [],
    });
  }

  private createCluster(
    tOnBranch: number,
    offsetX: number,
    offsetY: number,
    radius: number,
    species: SpeciesId,
    rng: Rng,
  ): FoliageCluster {
    const leafCount =
      species === 'momiji'
        ? 6 + Math.floor(rng() * 5)
        : species === 'icho'
          ? 6 + Math.floor(rng() * 5)
          : species === 'sakura'
            ? 7 + Math.floor(rng() * 5)
            : species === 'matsu'
              ? 8 + Math.floor(rng() * 5)
              : species === 'take'
                ? 5 + Math.floor(rng() * 4)
                : species === 'yanagi'
                  ? 7 + Math.floor(rng() * 4)
                  : 6;

    const leaves: FoliageCluster['leaves'] = [];
    for (let i = 0; i < leafCount; i++) {
      const a = rng() * Math.PI * 2;
      const dist = Math.pow(rng(), 0.65) * radius;
      leaves.push({
        dx: Math.cos(a) * dist * (species === 'matsu' ? 1.35 : 1.05),
        dy: Math.sin(a) * dist * (species === 'matsu' ? 0.58 : 0.82),
        ang: (rng() - 0.5) * Math.PI * 2,
        size: (species === 'momiji' ? 5.8 : species === 'icho' ? 6.2 : species === 'sakura' ? 4.8 : 5.5) * (0.75 + rng() * 0.55),
        tone: rng(),
      });
    }

    return {
      tOnBranch,
      offsetX,
      offsetY,
      radius,
      growth: 0,
      seed: Math.floor(rng() * 1e7),
      hueJitter: (rng() - 0.5) * 2,
      leaves,
    };
  }

  private spawnBambooNode(plant: Plant, parent: BranchNode | null, shoot: BambooShootSpec, nodeIdx: number, culmIndex: number): void {
    const rng = plant.rng;
    const start = parent ? { ...parent.end } : { x: shoot.offsetX, y: 0 };
    const taper = Math.pow(0.92, nodeIdx);
    const segLen = (18 + rng() * 9) * plant.vigor * (0.75 + 0.35 * Math.sin((nodeIdx / shoot.maxNodes) * Math.PI));
    const angle =
      (parent ? parent.angle : -Math.PI * 0.5) +
      shoot.lean * (0.16 + nodeIdx * 0.055) +
      (rng() - 0.5) * 0.08;
    const end = {
      x: start.x + Math.cos(angle) * segLen,
      y: start.y + Math.sin(angle) * segLen,
    };
    const ctrl = {
      x: (start.x + end.x) * 0.5 + (rng() - 0.5) * 1.4,
      y: (start.y + end.y) * 0.5,
    };

    const clusters: FoliageCluster[] = [];
    // Bamboo leaf fans sprout organically from upper nodes
    if (nodeIdx >= Math.max(2, Math.floor(shoot.maxNodes * 0.42))) {
      const sideCount = nodeIdx >= shoot.maxNodes - 2 ? 2 : rng() < 0.72 ? 1 : 2;
      for (let s = 0; s < sideCount; s++) {
        const dir = s === 0 ? (rng() < 0.5 ? -1 : 1) : -1;
        clusters.push(
          this.createCluster(
            0.96,
            dir * (9 + rng() * 11),
            -2 + rng() * 6,
            12 + rng() * 6,
            'take',
            rng,
          ),
        );
      }
    }

    plant.branches.push({
      id: plant.nextBranchId++,
      parentId: parent ? parent.id : null,
      order: nodeIdx,
      start,
      ctrl,
      end,
      baseWidth: shoot.thickness * taper * 0.85,
      maxWidth: shoot.thickness * taper,
      angle,
      length: segLen,
      progress: 0,
      growthSpeed: 0.085 + rng() * 0.03,
      spawnThreshold: 0.94,
      hasSpawned: nodeIdx >= shoot.maxNodes - 1,
      seed: Math.floor(rng() * 1e7),
      profile: 'bamboo',
      isBambooNode: true,
      culmIndex,
      stroke: null,
      strokeWidthSnapshot: 0,
      clusters,
    });
  }

  private spawnChildBranches(plant: Plant, parent: BranchNode): void {
    const rng = plant.rng;
    const sp = plant.species;

    if (sp === 'take' && parent.culmIndex !== undefined) {
      const shoot = plant.bambooShoots[parent.culmIndex];
      if (shoot && parent.order + 1 < shoot.maxNodes) {
        this.spawnBambooNode(plant, parent, shoot, parent.order + 1, parent.culmIndex);
      }
      return;
    }

    if (parent.order >= plant.maxOrder) return;
    const nextOrder = parent.order + 1;

    // Weeping willow upper branches sprout lush cascading curtains!
    if (sp === 'yanagi' && nextOrder >= 3) {
      const curtainCount = 3 + Math.floor(rng() * 3);
      for (let i = 0; i < curtainCount; i++) {
        const tAnchor = 0.28 + (i / Math.max(1, curtainCount - 1)) * 0.7;
        const anchor = this.pointOnBranch(parent, clamp(tAnchor, 0.25, 1));
        const dropLen = (54 + rng() * 58) * plant.vigor;
        const driftX = (rng() - 0.5) * 20 + plant.leanBias * 10;
        const end = { x: anchor.x + driftX, y: Math.min(-4, anchor.y + dropLen) };
        const ctrl = { x: anchor.x + driftX * 0.35, y: (anchor.y + end.y) * 0.45 };

        const clusters: FoliageCluster[] = [];
        const nodes = 4 + Math.floor(rng() * 2);
        for (let k = 0; k < nodes; k++) {
          clusters.push(this.createCluster((k + 0.35) / nodes, 0, 0, 11 + rng() * 6, 'yanagi', rng));
        }

        plant.branches.push({
          id: plant.nextBranchId++,
          parentId: parent.id,
          order: nextOrder,
          start: anchor,
          ctrl,
          end,
          baseWidth: 1.25,
          maxWidth: 1.45,
          angle: Math.PI * 0.5,
          length: dropLen,
          progress: 0,
          growthSpeed: 0.045 + rng() * 0.025,
          spawnThreshold: 1.5,
          hasSpawned: true,
          seed: Math.floor(rng() * 1e7),
          profile: 'tip',
          isWeepingCurtain: true,
          stroke: null,
          strokeWidthSnapshot: 0,
          clusters,
        });
      }
      return;
    }

    // Determine organic child count and spread per species
    let childCount = 2;
    if (sp === 'sakura') childCount = parent.order === 0 ? 2 + (rng() < 0.6 ? 1 : 0) : rng() < 0.72 ? 2 : 3;
    else if (sp === 'momiji') childCount = parent.order <= 1 ? 3 : 2;
    else if (sp === 'matsu') childCount = parent.order === 0 ? 2 + (rng() < 0.65 ? 1 : 0) : 2;
    else if (sp === 'icho') childCount = parent.order === 0 ? 3 : rng() < 0.6 ? 2 : 3;
    else if (sp === 'yanagi') childCount = parent.order === 0 ? 3 : 2;

    for (let i = 0; i < childCount; i++) {
      const side = childCount === 1 ? 0 : (i / (childCount - 1) - 0.5) * 2;
      const tAttach = parent.order === 0 ? 0.72 + (i / Math.max(1, childCount)) * 0.28 : 0.62 + rng() * 0.36;
      const start = this.pointOnBranch(parent, clamp(tAttach, 0.52, 1));

      let angle = parent.angle;
      let lenScale = 0.72;
      let widthScale = 0.64;

      if (sp === 'sakura') {
        // Wide graceful arching cherry boughs
        const spread = (0.42 + rng() * 0.38) * side + (rng() - 0.5) * 0.22;
        angle = parent.angle + spread;
        // Outer twigs gently arch outward/slightly drooping
        if (nextOrder >= 3) angle += side * 0.18;
        angle = clamp(angle, -Math.PI + 0.25, -0.18);
        lenScale = 0.68 + rng() * 0.22;
        widthScale = 0.62;
      } else if (sp === 'momiji') {
        // Low spreading sculptural tiers
        const spread = (0.48 + rng() * 0.36) * side + (rng() - 0.5) * 0.24;
        angle = parent.angle + spread;
        angle = clamp(angle, -Math.PI + 0.14, -0.1);
        lenScale = 0.72 + rng() * 0.2;
        widthScale = 0.63;
      } else if (sp === 'matsu') {
        // Classic horizontal cantilevered bonsai pine limbs
        const horiz = side < 0 ? -Math.PI + 0.22 + rng() * 0.42 : -0.22 - rng() * 0.42;
        angle = i === 1 && childCount === 3 ? -Math.PI * 0.5 + (rng() - 0.5) * 0.38 : lerp(parent.angle, horiz, 0.68);
        lenScale = 0.66 + rng() * 0.24;
        widthScale = 0.62;
      } else if (sp === 'icho') {
        // Upward-angled noble ginkgo boughs
        const spread = (0.32 + rng() * 0.26) * side + (rng() - 0.5) * 0.16;
        angle = lerp(parent.angle + spread, -Math.PI * 0.5, 0.25);
        lenScale = 0.68 + rng() * 0.22;
        widthScale = 0.6;
      } else if (sp === 'yanagi') {
        const spread = (0.38 + rng() * 0.32) * side + (rng() - 0.5) * 0.2;
        angle = clamp(parent.angle + spread, -Math.PI + 0.25, -0.25);
        lenScale = 0.72 + rng() * 0.2;
        widthScale = 0.62;
      }

      const len = Math.max(11, parent.length * lenScale);
      const end = {
        x: start.x + Math.cos(angle) * len,
        y: start.y + Math.sin(angle) * len,
      };
      const bend = (rng() - 0.5) * len * 0.34;
      const nx = -Math.sin(angle);
      const ny = Math.cos(angle);
      const ctrl = {
        x: (start.x + end.x) * 0.5 + nx * bend,
        y: (start.y + end.y) * 0.5 + ny * bend - (sp === 'sakura' && nextOrder >= 2 ? 3 : 0),
      };

      const clusters: FoliageCluster[] = [];
      const getsFoliage =
        (sp === 'matsu' && nextOrder >= 2) ||
        (sp === 'sakura' && nextOrder >= 2) ||
        (sp === 'momiji' && nextOrder >= 2) ||
        (sp === 'icho' && nextOrder >= 2) ||
        (sp === 'yanagi' && nextOrder === 2);

      if (getsFoliage) {
        const count = nextOrder >= plant.maxOrder ? 2 : 1;
        for (let c = 0; c < count; c++) {
          const radBase =
            sp === 'matsu'
              ? 18 + rng() * 10
              : sp === 'sakura'
                ? 16 + rng() * 9
                : sp === 'momiji'
                  ? 15 + rng() * 9
                  : sp === 'icho'
                    ? 14 + rng() * 8
                    : 13 + rng() * 6;
          clusters.push(
            this.createCluster(
              c === 0 ? 0.96 : 0.62,
              (rng() - 0.5) * 8,
              (rng() - 0.5) * 6,
              radBase * plant.vigor * (nextOrder >= plant.maxOrder ? 1.0 : 0.82),
              sp,
              rng,
            ),
          );
        }
      }

      plant.branches.push({
        id: plant.nextBranchId++,
        parentId: parent.id,
        order: nextOrder,
        start,
        ctrl,
        end,
        baseWidth: Math.max(0.9, parent.maxWidth * widthScale * 0.45),
        maxWidth: Math.max(1.1, parent.maxWidth * widthScale),
        angle,
        length: len,
        progress: 0,
        growthSpeed: (0.032 + rng() * 0.022) * (sp === 'matsu' ? 0.78 : 1.0),
        spawnThreshold: 0.7 + rng() * 0.22,
        hasSpawned: nextOrder >= plant.maxOrder,
        seed: Math.floor(rng() * 1e7),
        profile: nextOrder >= plant.maxOrder ? 'tip' : 'branch',
        stroke: null,
        strokeWidthSnapshot: 0,
        clusters,
      });
    }
  }

  private pointOnBranch(b: BranchNode, t: number): Point {
    const it = 1 - t;
    return {
      x: it * it * b.start.x + 2 * it * t * b.ctrl.x + t * t * b.end.x,
      y: it * it * b.start.y + 2 * it * t * b.ctrl.y + t * t * b.end.y,
    };
  }

  update(
    dt: number,
    season: SeasonState,
    time: number,
    windStrength: number,
    onShedLeaf: (ev: ShedLeafEvent) => void,
  ): void {
    const growthDt = dt * season.growthRate;

    for (const plant of this.plants) {
      plant.age += dt;

      // Smoothly track seasonal foliage fullness for deciduous species
      const targetLeaf = this.isEvergreen(plant.species)
        ? 1
        : plant.species === 'sakura'
          ? clamp(Math.max(season.deciduousFoliage, season.sakuraBloom * 1.1), 0, 1)
          : season.deciduousFoliage;
      plant.seasonalLeafLevel = lerp(plant.seasonalLeafLevel, targetLeaf, clamp(dt * 1.4, 0, 1));

      // 1) Seed germination phase (~2.2s calm pause in moss before sprouting)
      if (plant.germination < 1) {
        plant.germination = Math.min(1, plant.germination + dt * 0.48);
        continue;
      }

      // Bamboo rhizome companion shoots emerge organically over time
      if (plant.species === 'take') {
        for (let i = 0; i < plant.bambooShoots.length; i++) {
          const sh = plant.bambooShoots[i]!;
          if (!sh.spawned && plant.age >= sh.delayAge) {
            sh.spawned = true;
            this.spawnBambooNode(plant, null, sh, 0, i);
          }
        }
      }

      // 2) Grow all active branches & foliage clusters organically
      const newlyBorn: BranchNode[] = [];
      let matureClusters = 0;

      for (const b of plant.branches) {
        if (b.progress < 1) {
          b.progress = Math.min(1, b.progress + growthDt * b.growthSpeed);
        }

        // Gradual cambial thickening as plant matures
        const targetW = lerp(b.baseWidth, b.maxWidth, smoothstep(0, 55, plant.age));
        if (!b.stroke || Math.abs(targetW - b.strokeWidthSnapshot) > 0.45) {
          this.rebuildBranchStroke(plant, b, targetW);
        }

        // Fork child branches when parent reaches threshold
        if (!b.hasSpawned && b.progress >= b.spawnThreshold) {
          b.hasSpawned = true;
          newlyBorn.push(b);
        }

        // Grow foliage clusters once branch reaches cluster attachment point
        for (const cl of b.clusters) {
          if (b.progress >= cl.tOnBranch * 0.88 && cl.growth < 1) {
            // Deciduous trees bud briskly in spring/summer, wait quietly in winter
            const budSpeed = this.isEvergreen(plant.species)
              ? 0.09
              : 0.075 + season.springness * 0.14;
            cl.growth = Math.min(1, cl.growth + dt * budSpeed * (0.35 + season.growthRate * 0.65));
          }
          if (cl.growth > 0.45) matureClusters++;
        }
      }

      for (const parent of newlyBorn) {
        this.spawnChildBranches(plant, parent);
      }

      // 3) Organic shedding of petals, autumn leaves, willow leaves, bamboo leaves, pine needles onto the pond
      if (matureClusters > 0) {
        const windBoost = 1 + windStrength * 4.2;
        const speciesShedMult = this.getSpeciesShedMultiplier(plant.species, season);
        const densityScale = Math.min(2.2, 0.5 + matureClusters * 0.09);
        plant.shedCooldown -= dt * season.shedRate * windBoost * speciesShedMult * densityScale;

        if (plant.shedCooldown <= 0) {
          plant.shedCooldown = 1.6 + plant.rng() * 3.2;
          this.emitFallingLeaf(plant, season, time, windStrength, onShedLeaf);
        }
      }
    }
  }

  private isEvergreen(sp: SpeciesId): boolean {
    return sp === 'take' || sp === 'matsu';
  }

  private getSpeciesShedMultiplier(sp: SpeciesId, season: SeasonState): number {
    if (sp === 'sakura') {
      // Hanafubuki petal snow in spring, russet leaves in autumn
      return 0.15 + season.sakuraBloom * 1.9 + season.autumnness * 1.1 * season.deciduousFoliage;
    }
    if (sp === 'momiji' || sp === 'icho' || sp === 'yanagi') {
      if (season.deciduousFoliage < 0.06) return 0;
      return 0.14 + season.autumnness * 1.75;
    }
    if (sp === 'susuki') {
      return 0.1 + season.autumnness * 0.95;
    }
    // Evergreen bamboo & pine shed calmly and sparingly year-round
    return 0.22;
  }

  private emitFallingLeaf(
    plant: Plant,
    season: SeasonState,
    time: number,
    windStrength: number,
    onShedLeaf: (ev: ShedLeafEvent) => void,
  ): void {
    const candidates: Array<{ b: BranchNode; cl: FoliageCluster }> = [];
    for (const b of plant.branches) {
      for (const cl of b.clusters) {
        if (cl.growth > 0.45) candidates.push({ b, cl });
      }
    }
    if (candidates.length === 0) return;

    const pick = candidates[Math.floor(plant.rng() * candidates.length)]!;
    const pt = this.pointOnBranch(pick.b, pick.cl.tOnBranch);
    const heightNorm = clamp(-pt.y / 140, 0, 1.8);
    const sway = this.computeSway(plant, heightNorm, time, windStrength);

    const worldX = plant.rootX + (pt.x + pick.cl.offsetX) * plant.unitScale + sway;
    const worldY = plant.rootY + (pt.y + pick.cl.offsetY) * plant.unitScale;
    const { color, kind } = this.getShedAppearance(plant.species, season, plant.rng);

    onShedLeaf({
      x: worldX + (plant.rng() - 0.5) * 10,
      y: worldY + (plant.rng() - 0.5) * 8,
      kind,
      color,
      size: (kind === 'maple_leaf' || kind === 'ginkgo_leaf' ? 6.5 : 5.2) * (0.8 + plant.rng() * 0.45),
    });
  }

  private getShedAppearance(species: SpeciesId, season: SeasonState, rng: Rng): { color: RGB; kind: FallingKind } {
    switch (species) {
      case 'sakura':
        if (season.sakuraBloom > 0.25) {
          return {
            kind: 'sakura_petal',
            color: rng() < 0.5 ? PAL.sakuraPink1 : rng() < 0.8 ? PAL.sakuraPink2 : PAL.sakuraPink3,
          };
        }
        return {
          kind: 'sakura_petal',
          color: lerpRgb(PAL.sakuraSummer1, PAL.sakuraAutumn1, season.autumnColor),
        };
      case 'momiji': {
        const autumnCol = rng() < 0.45 ? PAL.momijiAutumn1 : rng() < 0.8 ? PAL.momijiAutumn2 : PAL.momijiAutumn3;
        return {
          kind: 'maple_leaf',
          color: lerpRgb(PAL.momijiSummer1, autumnCol, Math.max(0.25, season.autumnColor)),
        };
      }
      case 'icho': {
        const goldCol = rng() < 0.5 ? PAL.ginkgoGold1 : PAL.ginkgoGold2;
        return {
          kind: 'ginkgo_leaf',
          color: lerpRgb(PAL.ginkgoSummer, goldCol, Math.max(0.3, season.autumnColor)),
        };
      }
      case 'take':
        return {
          kind: 'bamboo_leaf',
          color: rng() < 0.65 ? PAL.bambooDry : PAL.bambooLeaf2,
        };
      case 'matsu':
        return {
          kind: 'pine_needle',
          color: rng() < 0.5 ? PAL.pineNeedle1 : PAL.bambooDry,
        };
      case 'yanagi':
        return {
          kind: 'willow_leaf',
          color: lerpRgb(PAL.willowSummer, PAL.willowAutumn, season.autumnColor),
        };
      case 'susuki':
      default:
        return {
          kind: 'grass_plume',
          color: PAL.plumeCream,
        };
    }
  }

  private rebuildBranchStroke(plant: Plant, b: BranchNode, width: number): void {
    const s = plant.unitScale;
    const steps = b.profile === 'trunk' ? 10 : b.isWeepingCurtain ? 9 : 7;
    const pts = sampleQuad(
      { x: b.start.x * s, y: b.start.y * s },
      { x: b.ctrl.x * s, y: b.ctrl.y * s },
      { x: b.end.x * s, y: b.end.y * s },
      steps,
    );
    const bristles = b.profile === 'trunk' ? 6 : b.profile === 'bamboo' ? 4 : b.profile === 'branch' ? 4 : 2;
    b.stroke = buildStroke(pts, width * s, b.profile, b.seed, bristles);
    b.strokeWidthSnapshot = width;
  }

  private computeSway(plant: Plant, heightNorm: number, time: number, windStrength: number): number {
    const flex =
      plant.species === 'take'
        ? 1.55
        : plant.species === 'susuki'
          ? 1.7
          : plant.species === 'yanagi'
            ? 1.35
            : plant.species === 'matsu'
              ? 0.45
              : 0.85;
    const ambient =
      Math.sin(time * 1.05 + plant.phase + plant.nx * 4.5) * 1.8 +
      Math.sin(time * 2.15 + plant.phase * 1.7) * 0.65;
    const gust =
      windStrength *
      (16 + Math.sin(time * 2.8 - plant.nx * 5.2 + plant.phase) * 5.5);
    return (ambient + gust) * flex * heightNorm * heightNorm * plant.unitScale;
  }

  private getBarkColor(species: SpeciesId, season: SeasonState): RGB {
    switch (species) {
      case 'sakura':
        return PAL.sakuraBark;
      case 'momiji':
        return PAL.momijiBark;
      case 'take':
        return lerpRgb(PAL.bambooCulm1, PAL.bambooCulm2, season.springness * 0.4 + season.summerness * 0.3);
      case 'matsu':
        return PAL.pineBark;
      case 'icho':
        return PAL.ginkgoBark;
      case 'yanagi':
        return PAL.willowBark;
      case 'susuki':
        return lerpRgb(
          lerpRgb(PAL.grassSpring, PAL.grassSummer, season.summerness),
          lerpRgb(PAL.grassAutumn, PAL.grassWinter, season.winterness),
          clamp(season.autumnness + season.winterness, 0, 1),
        );
    }
  }

  private getFoliageColors(species: SpeciesId, season: SeasonState, jitter: number): { main: RGB; alt: RGB; alpha: number } {
    const j = (jitter + 1) * 0.5;
    switch (species) {
      case 'sakura': {
        // Spring cherry blossom -> summer green -> autumn russet
        const leafCol = lerpRgb(
          lerpRgb(PAL.sakuraSummer1, PAL.sakuraSummer2, j),
          lerpRgb(PAL.sakuraAutumn1, PAL.sakuraAutumn2, j),
          season.autumnColor,
        );
        const blossomCol = lerpRgb(PAL.sakuraPink1, PAL.sakuraPink2, j);
        const main = lerpRgb(leafCol, blossomCol, season.sakuraBloom);
        const alt = lerpRgb(darkenRgb(leafCol, 0.1), PAL.sakuraPink3, season.sakuraBloom);
        return { main, alt, alpha: 0.72 };
      }
      case 'momiji': {
        const springCol = lerpRgb(PAL.momijiSpring1, PAL.momijiSpring2, j);
        const summerCol = lerpRgb(PAL.momijiSummer1, PAL.momijiSummer2, j);
        const autumnCol = j < 0.5 ? lerpRgb(PAL.momijiAutumn1, PAL.momijiAutumn2, j * 2) : lerpRgb(PAL.momijiAutumn2, PAL.momijiAutumn3, (j - 0.5) * 2);
        const base = lerpRgb(summerCol, springCol, season.springness * 0.8);
        const main = lerpRgb(base, autumnCol, season.autumnColor);
        return { main, alt: darkenRgb(main, 0.16), alpha: 0.78 };
      }
      case 'take': {
        const main = lerpRgb(PAL.bambooLeaf1, PAL.bambooLeaf2, j);
        return {
          main: lerpRgb(main, PAL.bambooDry, season.autumnness * 0.16),
          alt: darkenRgb(main, 0.14),
          alpha: 0.76,
        };
      }
      case 'matsu': {
        const main = lerpRgb(PAL.pineNeedle1, PAL.pineNeedle2, j);
        return { main, alt: PAL.pineNeedle3, alpha: 0.82 };
      }
      case 'icho': {
        const green = lerpRgb(PAL.ginkgoSummer, PAL.ginkgoSpring, season.springness * 0.75);
        const gold = j < 0.5 ? lerpRgb(PAL.ginkgoGold3, PAL.ginkgoGold1, j * 2) : lerpRgb(PAL.ginkgoGold1, PAL.ginkgoGold2, (j - 0.5) * 2);
        const main = lerpRgb(green, gold, season.autumnColor);
        return { main, alt: darkenRgb(main, 0.12), alpha: 0.78 };
      }
      case 'yanagi': {
        const green = lerpRgb(PAL.willowSummer, PAL.willowSpring, season.springness * 0.85);
        const main = lerpRgb(green, PAL.willowAutumn, season.autumnColor * 0.92);
        return { main, alt: darkenRgb(main, 0.14), alpha: 0.7 };
      }
      case 'susuki':
      default: {
        const main = lerpRgb(PAL.plumeWarm, PAL.plumeCream, j);
        return { main, alt: PAL.plumeWarm, alpha: 0.78 };
      }
    }
  }

  /** Draw all living plants on the far bank (also reused for pond reflections when `isReflection` is true!). */
  drawAll(
    ctx: CanvasRenderingContext2D,
    season: SeasonState,
    time: number,
    windStrength: number,
    isReflection = false,
  ): void {
    for (const plant of this.plants) {
      this.drawPlant(ctx, plant, season, time, windStrength, isReflection);
    }
  }

  private drawPlant(
    ctx: CanvasRenderingContext2D,
    plant: Plant,
    season: SeasonState,
    time: number,
    windStrength: number,
    isReflection: boolean,
  ): void {
    ctx.save();
    ctx.translate(plant.rootX, plant.rootY);

    const s = plant.unitScale;
    const barkColor = this.getBarkColor(plant.species, season);

    // Subtle mossy soil/root shadow grounding the plant onto the bank
    if (!isReflection) {
      const shadowRad = (5 + smoothstep(0, 35, plant.age) * 10) * s;
      drawWashBlob(ctx, 0, 1.5 * s, shadowRad, shadowRad * 0.34, season.palette.bankShade, 0.42, plant.seed + 7, 0, 1);
    }

    // Germinating seed / tender seedling before trunk emerges
    if (plant.germination < 1) {
      if (!isReflection) {
        const g = plant.germination;
        drawWashBlob(ctx, 0, 0, 3.2 * s, 2.2 * s, season.palette.inkWarm, 0.65 * (1 - g * 0.4), plant.seed, 0, 1);
        if (g > 0.35) {
          const sproutH = smoothstep(0.35, 1, g) * 9 * s;
          ctx.strokeStyle = rgbToCss(PAL.momijiSpring1, 0.85);
          ctx.lineWidth = 1.4 * s;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(2 * s, -sproutH * 0.5, 0, -sproutH);
          ctx.stroke();
          // Pair of tiny cotyledon leaves
          drawWashBlob(ctx, -2.5 * s, -sproutH, 2.8 * s, 1.4 * s, PAL.momijiSpring1, 0.8, plant.seed + 1, -0.4, 1);
          drawWashBlob(ctx, 2.5 * s, -sproutH, 2.8 * s, 1.4 * s, PAL.momijiSpring2, 0.8, plant.seed + 2, 0.4, 1);
        }
      }
      ctx.restore();
      return;
    }

    // 1) Draw woody structure / culms / blades first (structure before detail!)
    for (const b of plant.branches) {
      if (!b.stroke || b.progress <= 0.01) continue;
      const startH = clamp(-b.start.y / 140, 0, 1.8);
      const endH = clamp(-b.end.y / 140, 0, 1.8);
      const baseSway = this.computeSway(plant, startH, time, windStrength);
      const tipSway = this.computeSway(plant, endH, time, windStrength);

      ctx.save();
      ctx.translate(baseSway, 0);
      const relSway = b.isWeepingCurtain
        ? (tipSway - baseSway) + (Math.sin(time * 2.1 + b.seed) * 3.5 + windStrength * 22) * s
        : tipSway - baseSway;

      const strokeCol = b.isWeepingCurtain
        ? lerpRgb(barkColor, PAL.willowSummer, 0.35)
        : barkColor;
      const alpha = b.isWeepingCurtain ? 0.55 : 0.84;

      drawStroke(ctx, b.stroke, b.progress, strokeCol, alpha, relSway, 0.22);

      // Bamboo internode ink ring at the top of each grown node
      if (b.isBambooNode && b.progress > 0.85) {
        const ex = b.end.x * s + relSway;
        const ey = b.end.y * s;
        const nw = b.strokeWidthSnapshot * s * 0.65;
        ctx.strokeStyle = rgbToCss(PAL.bambooNode, 0.72);
        ctx.lineWidth = Math.max(1.1, 1.4 * s);
        ctx.beginPath();
        ctx.moveTo(ex - nw, ey);
        ctx.lineTo(ex + nw, ey);
        ctx.stroke();
      }

      // Soft winter snow line resting along upper edge of larger bare branches
      if (!isReflection && season.snowCover > 0.22 && b.order >= 1 && b.order <= 2 && !b.isWeepingCurtain && plant.species !== 'susuki' && b.progress > 0.5) {
        const mid = this.pointOnBranch(b, 0.5);
        const mx = mid.x * s + relSway * 0.35;
        const my = mid.y * s - b.strokeWidthSnapshot * s * 0.38;
        drawWashBlob(
          ctx,
          mx,
          my,
          Math.max(4, b.length * s * 0.26),
          Math.max(1.6, b.strokeWidthSnapshot * s * 0.42),
          season.palette.paper,
          season.snowCover * 0.68,
          b.seed + 501,
          b.angle * 0.35,
          1,
        );
      }

      ctx.restore();
    }

    // 2) Draw layered watercolor foliage clusters, botanical leaves, blossoms, & snow caps
    const foliageScale = plant.species === 'susuki'
      ? smoothstep(1.3, 2.1, season.t) * (1 - smoothstep(3.15, 3.85, season.t))
      : plant.seasonalLeafLevel;

    if (foliageScale > 0.02) {
      for (const b of plant.branches) {
        if (b.clusters.length === 0 || b.progress < 0.4) continue;
        for (const cl of b.clusters) {
          if (cl.growth <= 0.02) continue;
          const pt = this.pointOnBranch(b, cl.tOnBranch);
          const heightNorm = clamp(-pt.y / 140, 0, 1.8);
          const sway =
            this.computeSway(plant, heightNorm, time, windStrength) +
            (b.isWeepingCurtain ? (Math.sin(time * 2.1 + b.seed) * 3.5 + windStrength * 22) * s * cl.tOnBranch : 0);

          const cx = (pt.x + cl.offsetX) * s + sway;
          const cy = (pt.y + cl.offsetY) * s;
          const eff = cl.growth * (0.28 + 0.72 * foliageScale);
          const rad = cl.radius * s * eff;
          const { main, alt, alpha } = this.getFoliageColors(plant.species, season, cl.hueJitter);
          const drawAlpha = alpha * smoothstep(0.02, 0.35, foliageScale) * (isReflection ? 0.85 : 1);

          if (plant.species === 'matsu') {
            // Classic horizontal layered bonsai pine cloud pad + needle bursts
            drawWashBlob(ctx, cx, cy, rad * 1.32, rad * 0.56, main, drawAlpha * 0.62, cl.seed, 0, 2);
            if (!isReflection) {
              ctx.strokeStyle = rgbToCss(alt, drawAlpha * 0.85);
              ctx.lineWidth = Math.max(0.75, 0.9 * s);
              ctx.lineCap = 'round';
              for (const lf of cl.leaves) {
                const lx = cx + lf.dx * s * eff;
                const ly = cy + lf.dy * s * eff;
                const fanLen = lf.size * s * 0.92 * eff;
                for (let n = -2; n <= 2; n++) {
                  const a = -Math.PI * 0.5 + n * 0.34 + (lf.tone - 0.5) * 0.3;
                  ctx.beginPath();
                  ctx.moveTo(lx, ly + fanLen * 0.25);
                  ctx.lineTo(lx + Math.cos(a) * fanLen, ly + Math.sin(a) * fanLen);
                  ctx.stroke();
                }
              }
            }
            // Winter snow cushions atop evergreen pine pads!
            if (season.snowCover > 0.14) {
              drawWashBlob(
                ctx,
                cx,
                cy - rad * 0.34,
                rad * 1.15,
                rad * 0.36,
                season.palette.paper,
                season.snowCover * (isReflection ? 0.55 : 0.82),
                cl.seed + 303,
                0,
                2,
              );
            }
          } else if (plant.species === 'take') {
            // Crisp Japanese bamboo ink-wash lance-leaf fan
            const leafKind: FallingKind = 'bamboo_leaf';
            drawWashBlob(ctx, cx, cy, rad * 0.72, rad * 0.45, main, drawAlpha * 0.28, cl.seed, 0, 1);
            for (const lf of cl.leaves) {
              const lx = cx + lf.dx * s * eff * 0.7;
              const ly = cy + lf.dy * s * eff * 0.65;
              const fanAng = Math.PI * 0.15 + (lf.tone - 0.5) * 1.5;
              drawBotanicalLeaf(ctx, leafKind, lx, ly, lf.size * s * 1.25 * eff, fanAng, lf.tone > 0.5 ? main : alt, drawAlpha * 0.92);
            }
            if (season.snowCover > 0.22 && !isReflection) {
              drawWashBlob(ctx, cx, cy - rad * 0.22, rad * 0.6, rad * 0.25, season.palette.paper, season.snowCover * 0.65, cl.seed + 404, 0, 1);
            }
          } else if (plant.species === 'susuki') {
            // Feathery autumn silver-grass plume
            const plumeCol = lerpRgb(main, season.palette.paper, season.snowCover * 0.4);
            drawWashBlob(ctx, cx, cy - 3 * s, rad * 0.58, rad * 1.08, plumeCol, drawAlpha * 0.65, cl.seed, plant.leanBias * 0.4 + windStrength * 0.35, 2);
            if (!isReflection) {
              for (const lf of cl.leaves) {
                drawBotanicalLeaf(ctx, 'grass_plume', cx + lf.dx * s * 0.45, cy + lf.dy * s * 0.6, lf.size * s * 1.15, plant.leanBias * 0.4 + windStrength * 0.35, plumeCol, drawAlpha * 0.8);
              }
            }
          } else if (plant.species === 'yanagi') {
            // Soft trailing willow watercolor curtain washes + slender swaying leaves
            drawWashBlob(ctx, cx, cy, rad * 0.72, rad * 1.18, main, drawAlpha * 0.48, cl.seed, 0, 2, false);
            if (!isReflection) {
              for (const lf of cl.leaves) {
                drawBotanicalLeaf(
                  ctx,
                  'willow_leaf',
                  cx + lf.dx * s * 0.55 * eff,
                  cy + lf.dy * s * 0.95 * eff,
                  lf.size * s * 1.15 * eff,
                  Math.PI * 0.5 + (lf.tone - 0.5) * 0.45 + windStrength * 0.35,
                  lf.tone > 0.5 ? main : alt,
                  drawAlpha * 0.9,
                );
              }
            }
          } else {
            // Sakura, Momiji, Ichō — layered translucent watercolor cloud + crisp botanical leaves/petals!
            drawWashBlob(ctx, cx, cy, rad * 1.12, rad * 0.86, main, drawAlpha * 0.54, cl.seed, cl.hueJitter * 0.3, 2);
            drawWashBlob(ctx, cx + rad * 0.22, cy - rad * 0.14, rad * 0.72, rad * 0.58, alt, drawAlpha * 0.36, cl.seed + 19, 0, 1);

            if (!isReflection) {
              const kind: FallingKind =
                plant.species === 'sakura'
                  ? 'sakura_petal'
                  : plant.species === 'momiji'
                    ? 'maple_leaf'
                    : 'ginkgo_leaf';
              for (const lf of cl.leaves) {
                const lx = cx + lf.dx * s * eff;
                const ly = cy + lf.dy * s * eff;
                const col = lf.tone > 0.55 ? main : alt;
                drawBotanicalLeaf(ctx, kind, lx, ly, lf.size * s * eff, lf.ang, col, drawAlpha * 0.88);
              }
              // Tiny dark carmine flower centers on spring Sakura blossoms
              if (plant.species === 'sakura' && season.sakuraBloom > 0.35) {
                ctx.fillStyle = rgbToCss(PAL.sakuraBud, season.sakuraBloom * drawAlpha * 0.65);
                for (let k = 0; k < Math.min(4, cl.leaves.length); k++) {
                  const lf = cl.leaves[k]!;
                  ctx.beginPath();
                  ctx.arc(cx + lf.dx * s * eff * 0.7, cy + lf.dy * s * eff * 0.7, 1.1 * s, 0, Math.PI * 2);
                  ctx.fill();
                }
              }
            }
          }
        }
      }
    } else if (!isReflection && season.springness > 0.1 && plant.species !== 'susuki') {
      // Early spring swelling buds on bare deciduous branches before leaves open!
      const budAlpha = smoothstep(0.08, 0.35, season.springness) * 0.65;
      const budCol = plant.species === 'sakura' ? PAL.sakuraBud : PAL.momijiSpring1;
      ctx.fillStyle = rgbToCss(budCol, budAlpha);
      for (const b of plant.branches) {
        if (b.progress < 0.7 || b.clusters.length === 0) continue;
        for (const cl of b.clusters) {
          const pt = this.pointOnBranch(b, cl.tOnBranch);
          const sway = this.computeSway(plant, clamp(-pt.y / 140, 0, 1.8), time, windStrength);
          ctx.beginPath();
          ctx.arc((pt.x + cl.offsetX * 0.4) * s + sway, (pt.y + cl.offsetY * 0.4) * s, 1.8 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }
}
