// Continuous four-season cycle (Shiki) with harmonious Japanese watercolor pigment palettes.

import { clamp, hexToRgb, lerp, lerpRgb, smoothstep, type RGB } from './math';

export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';

export interface SeasonPalette {
  id: SeasonId;
  kanji: string;
  romaji: string;
  english: string;
  skyTop: RGB;
  skyHorizon: RGB;
  mist: RGB;
  farHill: RGB;
  midForest: RGB;
  bankBase: RGB;
  bankMoss: RGB;
  bankShade: RGB;
  pondTop: RGB;
  pondDeep: RGB;
  rippleInk: RGB;
  bgFoliage: RGB;
  bgFoliageAlt: RGB;
  ink: RGB;
  inkWarm: RGB;
  paper: RGB;
}

export const SEASON_META: ReadonlyArray<{ id: SeasonId; kanji: string; romaji: string; english: string; index: number }> = [
  { id: 'spring', kanji: '春', romaji: 'Haru', english: 'Spring', index: 0 },
  { id: 'summer', kanji: '夏', romaji: 'Natsu', english: 'Summer', index: 1 },
  { id: 'autumn', kanji: '秋', romaji: 'Aki', english: 'Autumn', index: 2 },
  { id: 'winter', kanji: '冬', romaji: 'Fuyu', english: 'Winter', index: 3 },
];

const KEYFRAMES: SeasonPalette[] = [
  // 0: Spring (Haru) — soft blush morning sky, fresh moss & tender shoots, celadon pond
  {
    id: 'spring',
    kanji: '春',
    romaji: 'Haru',
    english: 'Spring',
    skyTop: hexToRgb('#d9e4e2'),
    skyHorizon: hexToRgb('#f5e6d8'),
    mist: hexToRgb('#f4ede0'),
    farHill: hexToRgb('#9eb1ab'),
    midForest: hexToRgb('#7a947d'),
    bankBase: hexToRgb('#8ea66b'),
    bankMoss: hexToRgb('#6d8c54'),
    bankShade: hexToRgb('#4f6a47'),
    pondTop: hexToRgb('#b6cbc8'),
    pondDeep: hexToRgb('#7f9da0'),
    rippleInk: hexToRgb('#47626a'),
    bgFoliage: hexToRgb('#7f9e5d'),
    bgFoliageAlt: hexToRgb('#a4bb78'),
    ink: hexToRgb('#2d2722'),
    inkWarm: hexToRgb('#59493b'),
    paper: hexToRgb('#f4ede0'),
  },
  // 1: Summer (Natsu) — luminous pale azure wash, lush deep jade bank, serene indigo-teal pond
  {
    id: 'summer',
    kanji: '夏',
    romaji: 'Natsu',
    english: 'Summer',
    skyTop: hexToRgb('#c5dce3'),
    skyHorizon: hexToRgb('#f1ebd9'),
    mist: hexToRgb('#f3eee1'),
    farHill: hexToRgb('#83a19d'),
    midForest: hexToRgb('#5b7e65'),
    bankBase: hexToRgb('#6f9154'),
    bankMoss: hexToRgb('#4e7543'),
    bankShade: hexToRgb('#38573a'),
    pondTop: hexToRgb('#9dbcc1'),
    pondDeep: hexToRgb('#5d828c'),
    rippleInk: hexToRgb('#355662'),
    bgFoliage: hexToRgb('#567d4a'),
    bgFoliageAlt: hexToRgb('#789c5b'),
    ink: hexToRgb('#27231e'),
    inkWarm: hexToRgb('#4e4135'),
    paper: hexToRgb('#f4ede0'),
  },
  // 2: Autumn (Aki) — warm persimmon-ochre horizon, golden olive & russet bank, amber-slate pond
  {
    id: 'autumn',
    kanji: '秋',
    romaji: 'Aki',
    english: 'Autumn',
    skyTop: hexToRgb('#d8d6cf'),
    skyHorizon: hexToRgb('#f1d9b8'),
    mist: hexToRgb('#f4e8d4'),
    farHill: hexToRgb('#9b9589'),
    midForest: hexToRgb('#8d7c5c'),
    bankBase: hexToRgb('#9b8d55'),
    bankMoss: hexToRgb('#7f7545'),
    bankShade: hexToRgb('#5c4f37'),
    pondTop: hexToRgb('#bfbfb6'),
    pondDeep: hexToRgb('#77838a'),
    rippleInk: hexToRgb('#4d4b45'),
    bgFoliage: hexToRgb('#a67c42'),
    bgFoliageAlt: hexToRgb('#ba5c36'),
    ink: hexToRgb('#2e251e'),
    inkWarm: hexToRgb('#614533'),
    paper: hexToRgb('#f4ede0'),
  },
  // 3: Winter (Fuyu) — quiet silver-indigo sky, frost-sage & snow-dusted bank, crisp slate pond
  {
    id: 'winter',
    kanji: '冬',
    romaji: 'Fuyu',
    english: 'Winter',
    skyTop: hexToRgb('#cfd9e0'),
    skyHorizon: hexToRgb('#eceae4'),
    mist: hexToRgb('#f2efe8'),
    farHill: hexToRgb('#a4b0b8'),
    midForest: hexToRgb('#7d8b94'),
    bankBase: hexToRgb('#9aa498'),
    bankMoss: hexToRgb('#758376'),
    bankShade: hexToRgb('#526063'),
    pondTop: hexToRgb('#bdcad1'),
    pondDeep: hexToRgb('#7a8e9c'),
    rippleInk: hexToRgb('#3f5160'),
    bgFoliage: hexToRgb('#6a7c73'),
    bgFoliageAlt: hexToRgb('#8f9b95'),
    ink: hexToRgb('#26282b'),
    inkWarm: hexToRgb('#4c4b49'),
    paper: hexToRgb('#f4ede0'),
  },
];

export interface SeasonState {
  /** Continuous cycle 0..4 (0=Spring, 1=Summer, 2=Autumn, 3=Winter) */
  t: number;
  palette: SeasonPalette;
  /** 0..1 seasonal intensities */
  springness: number;
  summerness: number;
  autumnness: number;
  winterness: number;
  /** 0..1 snow accumulation on bank and branches */
  snowCover: number;
  /** 0..1 snowfall rate in air */
  snowfall: number;
  /** 0..1 cherry blossom bloom intensity */
  sakuraBloom: number;
  /** 0..1 deciduous leaf fullness (0 in deep winter, budding in early spring, full in summer, shedding in late autumn) */
  deciduousFoliage: number;
  /** 0..1 autumn color shift for deciduous trees */
  autumnColor: number;
  /** Relative leaf shedding rate (higher in spring petals & autumn leaf-fall) */
  shedRate: number;
  /** Growth speed multiplier (calmest in winter dormancy, briskest in spring/summer) */
  growthRate: number;
}

function circularDist(t: number, center: number): number {
  let d = Math.abs(((t - center + 6) % 4) - 2);
  if (d > 2) d = 4 - d;
  return d;
}

function bell(t: number, center: number, width: number): number {
  const d = circularDist(t, center);
  return smoothstep(width, 0, d);
}

export function evaluateSeason(rawT: number): SeasonState {
  const t = ((rawT % 4) + 4) % 4;
  const idx0 = Math.floor(t) % 4;
  const idx1 = (idx0 + 1) % 4;
  const frac = smoothstep(0, 1, t - Math.floor(t));

  const a = KEYFRAMES[idx0]!;
  const b = KEYFRAMES[idx1]!;
  const dominant = frac < 0.5 ? a : b;

  const palette: SeasonPalette = {
    id: dominant.id,
    kanji: dominant.kanji,
    romaji: dominant.romaji,
    english: dominant.english,
    skyTop: lerpRgb(a.skyTop, b.skyTop, frac),
    skyHorizon: lerpRgb(a.skyHorizon, b.skyHorizon, frac),
    mist: lerpRgb(a.mist, b.mist, frac),
    farHill: lerpRgb(a.farHill, b.farHill, frac),
    midForest: lerpRgb(a.midForest, b.midForest, frac),
    bankBase: lerpRgb(a.bankBase, b.bankBase, frac),
    bankMoss: lerpRgb(a.bankMoss, b.bankMoss, frac),
    bankShade: lerpRgb(a.bankShade, b.bankShade, frac),
    pondTop: lerpRgb(a.pondTop, b.pondTop, frac),
    pondDeep: lerpRgb(a.pondDeep, b.pondDeep, frac),
    rippleInk: lerpRgb(a.rippleInk, b.rippleInk, frac),
    bgFoliage: lerpRgb(a.bgFoliage, b.bgFoliage, frac),
    bgFoliageAlt: lerpRgb(a.bgFoliageAlt, b.bgFoliageAlt, frac),
    ink: lerpRgb(a.ink, b.ink, frac),
    inkWarm: lerpRgb(a.inkWarm, b.inkWarm, frac),
    paper: lerpRgb(a.paper, b.paper, frac),
  };

  const springness = bell(t, 0.25, 0.95);
  const summerness = bell(t, 1.25, 0.95);
  const autumnness = bell(t, 2.25, 0.95);
  const winterness = bell(t, 3.35, 0.92);

  // Snow gently builds in early winter (2.85..3.35), peaks around 3.45, melts as spring arrives (3.75..0.15)
  const snowCover = clamp(bell(t, 3.42, 0.68), 0, 1);
  const snowfall = clamp(bell(t, 3.35, 0.56), 0, 1);

  // Sakura blooms vividly across spring (0.05..0.85)
  const sakuraBloom = clamp(bell(t, 0.36, 0.52), 0, 1);

  // Deciduous foliage: buds quickly in early spring (0.0..0.45), full through summer & mid-autumn (0.45..2.45),
  // sheds dramatically in late autumn (2.45..2.98), bare in winter (3.0..3.92)
  let deciduousFoliage = 1;
  if (t >= 2.38 && t < 3.05) {
    deciduousFoliage = 1 - smoothstep(2.38, 3.05, t);
  } else if (t >= 3.05 && t < 3.92) {
    deciduousFoliage = 0;
  } else if (t >= 3.92) {
    deciduousFoliage = smoothstep(3.92, 4.0, t) * 0.15;
  } else if (t < 0.48) {
    deciduousFoliage = lerp(0.15, 1, smoothstep(0.0, 0.48, t));
  }

  // Autumn color ramps in early autumn (1.72..2.25) and holds until leaves drop
  let autumnColor = 0;
  if (t >= 1.72 && t <= 3.15) {
    autumnColor = smoothstep(1.72, 2.22, t);
  }

  // Shedding surges during cherry petal fall (0.35..0.85) and autumn leaf drop (2.20..2.95)
  const shedRate = clamp(
    0.16 + bell(t, 0.52, 0.42) * 0.95 + bell(t, 2.55, 0.48) * 1.45,
    0.1,
    1.8,
  );

  // Growth stays active in spring/summer, mellows in autumn, pauses/slows calmly in winter
  const growthRate = lerp(0.28, 1.18, clamp(springness * 1.15 + summerness * 1.0 + autumnness * 0.45, 0, 1));

  return {
    t,
    palette,
    springness,
    summerness,
    autumnness,
    winterness,
    snowCover,
    snowfall,
    sakuraBloom,
    deciduousFoliage,
    autumnColor,
    shedRate,
    growthRate,
  };
}
