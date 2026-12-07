// Shiki no Ike (四季の池) — A Japanese watercolor seasonal foliage & reactive pond zen simulation.

import './style.css';
import { ZenAudio } from './audio';
import { clamp, rgbToCss } from './math';
import { PlantGarden, SPECIES_LIST, type SpeciesId } from './plants';
import { PondWorld } from './pond';
import { ClearingScene } from './scene';
import { evaluateSeason, SEASON_META } from './seasons';
import { createPaperCanvas } from './watercolor';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Missing #app in index.html');

// Build full-viewport canvas + minimal Japanese field-journal UI
const canvas = document.createElement('canvas');
canvas.id = 'pond-canvas';
canvas.setAttribute('aria-label', 'Interactive watercolor pond and seasonal forest clearing');

const note = document.createElement('header');
note.className = 'journal-note';
note.innerHTML = `
  <div class="journal-title-row">
    <span class="hanko-seal" id="hanko-kanji">春</span>
    <h1 class="journal-title">Shiki no Ike</h1>
  </div>
  <div class="journal-season" id="season-readout">Spring · Haru — 0 growing</div>
  <p class="journal-hint" id="journal-hint">Touch the far bank to plant a seed, summon the wind, or glide across the pond.</p>
`;

const dock = document.createElement('div');
dock.className = 'zen-dock';
dock.setAttribute('role', 'toolbar');
dock.setAttribute('aria-label', 'Garden controls');

const seedGroup = document.createElement('div');
seedGroup.className = 'dock-group';

let selectedSpecies: SpeciesId | null = 'sakura';
const seedButtons = new Map<SpeciesId, HTMLButtonElement>();

for (const sp of SPECIES_LIST) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'seed-btn' + (sp.id === selectedSpecies ? ' active' : '');
  btn.title = `${sp.name} (${sp.subtitle}) — click the far bank to plant`;
  btn.innerHTML = `<span class="seed-dot" style="background:${sp.swatch}"></span><span class="seed-kanji">${sp.kanji}</span><span class="seed-label">${sp.name}</span>`;
  btn.addEventListener('click', () => {
    audio.unlock();
    selectedSpecies = selectedSpecies === sp.id ? null : sp.id;
    syncSeedButtons();
  });
  seedButtons.set(sp.id, btn);
  seedGroup.append(btn);
}

const syncSeedButtons = (): void => {
  for (const [id, btn] of seedButtons) {
    btn.classList.toggle('active', id === selectedSpecies);
    btn.setAttribute('aria-pressed', String(id === selectedSpecies));
  }
};

const sep1 = document.createElement('div');
sep1.className = 'dock-sep';

const windBtn = document.createElement('button');
windBtn.type = 'button';
windBtn.className = 'action-btn wind-btn';
windBtn.title = 'Summon a breeze carrying random wild seeds onto the far bank (W)';
windBtn.innerHTML = `<span>風</span><span>Wind</span>`;

const sep2 = document.createElement('div');
sep2.className = 'dock-sep';

const seasonGroup = document.createElement('div');
seasonGroup.className = 'dock-group';

const seasonButtons: HTMLButtonElement[] = [];
// Start in early Spring (0.28) so blossoms & fresh growth greet the user immediately
let seasonT = 0.28;
let targetSeasonT: number | null = null;
let seasonPaused = false;
// Calm zen pace: ~160s for a full 4-season year (~40s per season)
const SEASON_RATE = 1 / 40;

for (const meta of SEASON_META) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'season-btn';
  btn.textContent = meta.kanji;
  btn.title = `${meta.english} (${meta.romaji})`;
  btn.addEventListener('click', () => {
    audio.unlock();
    // Smoothly glide to the iconic heart of that season
    targetSeasonT = meta.index + 0.32;
  });
  seasonButtons.push(btn);
  seasonGroup.append(btn);
}

const pauseBtn = document.createElement('button');
pauseBtn.type = 'button';
pauseBtn.className = 'action-btn icon-only';
pauseBtn.title = 'Pause / resume slow seasonal cycle (Space)';
pauseBtn.textContent = '❚❚';
pauseBtn.addEventListener('click', () => {
  audio.unlock();
  seasonPaused = !seasonPaused;
  pauseBtn.textContent = seasonPaused ? '▶' : '❚❚';
});
seasonGroup.append(pauseBtn);

const sep3 = document.createElement('div');
sep3.className = 'dock-sep';

const utilGroup = document.createElement('div');
utilGroup.className = 'dock-group';

const ICON_SOUND_ON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const ICON_SOUND_OFF = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
const ICON_CLEAR = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`;

const audioBtn = document.createElement('button');
audioBtn.type = 'button';
audioBtn.className = 'action-btn icon-only';
audioBtn.title = 'Toggle gentle procedural sound';
audioBtn.innerHTML = ICON_SOUND_ON;

const clearBtn = document.createElement('button');
clearBtn.type = 'button';
clearBtn.className = 'action-btn icon-only';
clearBtn.title = 'Mist erase — wash the bank back to quiet moss';
clearBtn.innerHTML = ICON_CLEAR;

utilGroup.append(audioBtn, clearBtn);
dock.append(seedGroup, sep1, windBtn, sep2, seasonGroup, sep3, utilGroup);
app.append(canvas, note, dock);

const hankoEl = document.getElementById('hanko-kanji')!;
const readoutEl = document.getElementById('season-readout')!;
const hintEl = document.getElementById('journal-hint')!;

// Core simulation instances
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('Could not initialize 2D canvas');

const scene = new ClearingScene();
const garden = new PlantGarden();
const pond = new PondWorld();
const audio = new ZenAudio();

let paperCanvas = createPaperCanvas(1200, 700);
let dpr = 1;
let cssW = window.innerWidth;
let cssH = window.innerHeight;

// Soft paper-mist erase transition (inspired by lemo-opuscar's "Mist erase")
let mistPhase = 0; // 0 = inactive, 0..1 = fading to paper, 1..2 = clearing back to bare moss
let mistActive = false;
let mistDidClear = false;

function resize(): void {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cssW = Math.max(320, window.innerWidth);
  cssH = Math.max(240, window.innerHeight);
  canvas.width = Math.floor(cssW * dpr);
  canvas.height = Math.floor(cssH * dpr);
  scene.resize(cssW, cssH);
  pond.resize(scene);
  garden.resize(scene);
  paperCanvas = createPaperCanvas(cssW, cssH);
}

resize();
window.addEventListener('resize', resize);

// Wind action
const summonWind = (dir?: 1 | -1): void => {
  audio.unlock();
  const nxs = garden.plants.map((p) => p.nx);
  pond.triggerWind(scene, nxs, dir);
  audio.playWind(garden.plants.length > 0);
  hintEl.classList.add('faded');
};

windBtn.addEventListener('click', () => summonWind());

audioBtn.addEventListener('click', () => {
  const next = !audio.enabled;
  audio.setEnabled(next);
  audioBtn.classList.toggle('muted', !next);
  audioBtn.innerHTML = next ? ICON_SOUND_ON : ICON_SOUND_OFF;
});

clearBtn.addEventListener('click', () => {
  audio.unlock();
  if (mistActive) return;
  mistActive = true;
  mistPhase = 0;
  mistDidClear = false;
  audio.playWind(false);
});

// Pointer interactions:
// - Gliding / clicking on pond: serene reactive ripples
// - Clicking on far bank (or sky above bank): plant selected seed
// - Swiping horizontally across the sky: summon directional wind carrying wild seeds!
let pointerDown = false;
let downX = 0;
let downY = 0;
let lastRippleX = -999;
let lastRippleY = -999;
let didSkySwipe = false;

function getCanvasPos(ev: PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
}

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 && ev.pointerType === 'mouse') return;
  audio.unlock();
  const { x, y } = getCanvasPos(ev);
  pointerDown = true;
  downX = x;
  downY = y;
  didSkySwipe = false;

  if (scene.isOnPond(x, y)) {
    pond.onPointerTouch(x, y, 0.88);
    audio.playRipple(0.82, clamp(x / cssW, 0, 1), true);
    lastRippleX = x;
    lastRippleY = y;
  }
});

canvas.addEventListener('pointermove', (ev) => {
  const { x, y } = getCanvasPos(ev);
  const onPond = scene.isOnPond(x, y);
  canvas.classList.toggle('cursor-water', onPond);

  if (onPond) {
    // Calm trailing water ripples whenever pointer glides over the still pond
    const dist = Math.hypot(x - lastRippleX, y - lastRippleY);
    const threshold = pointerDown ? 18 : 30;
    if (dist >= threshold) {
      const strength = pointerDown ? 0.56 : 0.34;
      pond.addRipple(x, y, strength);
      if (pointerDown || dist > 46) {
        audio.playRipple(strength * 0.85, clamp(x / cssW, 0, 1), true);
      }
      lastRippleX = x;
      lastRippleY = y;
    }
  } else if (pointerDown && !didSkySwipe) {
    // Sweeping gently across the sky summons wind in that direction!
    const dx = x - downX;
    if (Math.abs(dx) > 68 && downY < scene.getShoreY(downX) - 20) {
      didSkySwipe = true;
      summonWind(dx > 0 ? 1 : -1);
    }
  }
});

canvas.addEventListener('pointerup', (ev) => {
  if (!pointerDown) return;
  pointerDown = false;
  if (didSkySwipe) return;

  const { x, y } = getCanvasPos(ev);
  const moveDist = Math.hypot(x - downX, y - downY);
  if (moveDist > 26) return;

  // Clicking on the far bank (or gently above it) plants a seed!
  if (!scene.isOnPond(x, y)) {
    const species =
      selectedSpecies ?? SPECIES_LIST[Math.floor(Math.random() * SPECIES_LIST.length)]!.id;
    const spot = scene.projectToBank(x, y);
    pond.dropManualSeed(species, spot.nx, spot.depth, scene);
    audio.playSeedPlant(spot.nx);
    hintEl.classList.add('faded');
  }
});

canvas.addEventListener('pointercancel', () => {
  pointerDown = false;
});

// Keyboard shortcuts for calm exploration
window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  if (ev.key === 'w' || ev.key === 'W') {
    summonWind();
  } else if (ev.key === ' ') {
    ev.preventDefault();
    seasonPaused = !seasonPaused;
    pauseBtn.textContent = seasonPaused ? '▶' : '❚❚';
  } else if (ev.key >= '1' && ev.key <= '7') {
    const sp = SPECIES_LIST[Number(ev.key) - 1];
    if (sp) {
      selectedSpecies = sp.id;
      syncSeedButtons();
    }
  }
});

// Main animation loop
let lastFrame = performance.now();
let elapsed = 0;
let lastReadoutKey = '';

function updateReadout(seasonIdIdx: number, kanji: string, english: string, romaji: string): void {
  const count = garden.plants.length;
  const key = `${seasonIdIdx}:${count}`;
  if (key === lastReadoutKey) return;
  lastReadoutKey = key;

  hankoEl.textContent = kanji;
  readoutEl.textContent =
    count === 0
      ? `${english} · ${romaji} — still bank`
      : `${english} · ${romaji} — ${count} ${count === 1 ? 'plant' : 'plants'} growing`;

  for (let i = 0; i < seasonButtons.length; i++) {
    seasonButtons[i]!.classList.toggle('active', i === seasonIdIdx);
  }
}

function step(now: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
  lastFrame = now;
  elapsed += dt;

  // Advance or smoothly glide the continuous 4-season cycle
  if (targetSeasonT !== null) {
    let diff = ((targetSeasonT - seasonT + 6) % 4) - 2;
    if (Math.abs(diff) < 0.015) {
      seasonT = ((targetSeasonT % 4) + 4) % 4;
      targetSeasonT = null;
    } else {
      seasonT = ((seasonT + diff * clamp(dt * 3.2, 0, 1)) % 4 + 4) % 4;
    }
  } else if (!seasonPaused) {
    seasonT = (seasonT + dt * SEASON_RATE) % 4;
  }

  const season = evaluateSeason(seasonT);

  // Update living organic plant growth & seasonal leaf/petal shedding
  garden.update(dt, season, elapsed, pond.windStrength, (ev) => {
    pond.spawnShedLeaf(ev, scene);
  });

  // Update ripples, drifting seeds, falling/floating leaves, & winter snow
  pond.update(dt, scene, season, elapsed, {
    onWaterContact: (intensity, xNorm) => {
      audio.playRipple(intensity, xNorm, false);
    },
    onSeedLanded: (species, nx, depth) => {
      garden.plantSeed(species, nx, depth, scene);
      audio.playSeedPlant(nx);
    },
  });

  audio.tickAmbient(pond.windStrength);

  // Render scene in high-DPI watercolor layers
  ctx!.save();
  ctx!.scale(dpr, dpr);
  ctx!.clearRect(0, 0, cssW, cssH);

  // 1) Sky, distant misty ridges, mossy green far bank, stones, & static swaying tufts
  scene.drawUpperScene(ctx!, season, paperCanvas, elapsed, pond.windStrength);

  // 2) Organically growing Japanese plants & trees on the far bank
  garden.drawAll(ctx!, season, elapsed, pond.windStrength, false);

  // 3) Still reflective pond mirroring the clearing + reactive ripples + floating leaves
  pond.drawPondReflectionAndWater(ctx!, canvas, scene, season, elapsed);

  // 4) Airborne wind wisps, drifting seeds, fluttering leaves/petals, & winter snow
  pond.drawAtmosphere(ctx!, season, elapsed);

  // 5) Optional paper-mist erase sweep
  if (mistActive) {
    mistPhase += dt * 1.45;
    if (mistPhase >= 1 && !mistDidClear) {
      mistDidClear = true;
      garden.clear();
      pond.clearDynamic();
      hintEl.classList.remove('faded');
    }
    if (mistPhase >= 2) {
      mistActive = false;
      mistPhase = 0;
    } else {
      const alpha = mistPhase <= 1 ? mistPhase : 2 - mistPhase;
      ctx!.fillStyle = rgbToCss(season.palette.paper, clamp(alpha * 0.96, 0, 0.96));
      ctx!.fillRect(0, 0, cssW, cssH);
    }
  }

  ctx!.restore();

  const activeIdx = SEASON_META.findIndex((m) => m.id === season.palette.id);
  updateReadout(activeIdx, season.palette.kanji, season.palette.english, season.palette.romaji);

  requestAnimationFrame(step);
}

requestAnimationFrame(step);
