/**
 * Chroma Pour — High-DPI HTML5 2D Canvas Game Engine & Luminous Obsidian Alchemy Renderer.
 *
 * Manages puzzle state, progressive guaranteed-solvable levels, smooth pouring choreography,
 * meniscus wave physics, splash droplets, golden cork & sparkle celebrations, boosters,
 * trauma-based micro camera shake, and responsive Desktop/Mobile geometry.
 */

import { AlchemyAudioEngine } from '../audio/synth';
import { LIQUID_PALETTES, type LiquidColorId } from './colors';
import {
  VIAL_CAPACITY,
  applyPourImmutable,
  cloneBottles,
  countCompletedBottles,
  findBestValidMove,
  generateLevel,
  getPourDetails,
  hasAnyLegalMove,
  isBottleCompleted,
  isPuzzleSolved,
  type PourMove,
} from './puzzle';

export type GamePhase = 'title' | 'playing' | 'level_clear' | 'paused';
export type LayoutMode = 'landscape' | 'portrait';

export interface GameHudSnapshot {
  phase: GamePhase;
  score: number;
  bestScore: number;
  level: number;
  moves: number;
  completedBottles: number;
  totalColors: number;
  boosters: {
    undo: number;
    addTube: number;
    restart: number;
  };
  canUndo: boolean;
  canAddTube: boolean;
  canRestart: boolean;
  isDeadlocked: boolean;
  pausedByHost: boolean;
  layoutMode: LayoutMode;
}

export interface DebugBottleInfo {
  index: number;
  colors: LiquidColorId[];
  x: number;
  y: number;
}

export interface GameDebugState {
  phase: GamePhase;
  score: number;
  bestScore: number;
  level: number;
  moves: number;
  selectedBottle: number | null;
  completedBottles: number;
  totalColors: number;
  boosters: {
    undo: number;
    addTube: number;
  };
  bottles: DebugBottleInfo[];
  validMove: PourMove | null;
  pausedByHost: boolean;
  layoutMode: LayoutMode;
}

interface BottleVisual {
  index: number;
  baseX: number;
  baseY: number;
  width: number;
  height: number;
  x: number;
  y: number;
  angle: number;
  lift: number;
  scaleX: number;
  scaleY: number;
  scaleVelX: number;
  scaleVelY: number;
  wobbleTimer: number;
  waveAmp: number;
  wavePhase: number;
  corkProgress: number;
  corkActive: boolean;
  shineProgress: number;
  entrance: number;
  entranceDelay: number;
}

interface ActivePourAnim {
  fromIdx: number;
  toIdx: number;
  color: LiquidColorId;
  count: number;
  srcStartColors: LiquidColorId[];
  dstStartColors: LiquidColorId[];
  dir: 1 | -1;
  phase: 'approach' | 'pour' | 'return';
  t: number;
  approachDur: number;
  pourDur: number;
  returnDur: number;
  startX: number;
  startY: number;
  pourX: number;
  pourY: number;
  targetCompleted: boolean;
  corkTriggered: boolean;
  dropletAccum: number;
  completionScoreAwarded: number;
  completionStreak: number;
}

interface UndoRecord {
  bottles: LiquidColorId[][];
  moves: number;
  score: number;
  streak: number;
  movesSinceCompletion: number;
}

interface BokehMote {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  phase: number;
  hue: string;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  kind: 'droplet' | 'sparkle' | 'ring';
  rotation: number;
  vRot: number;
}

interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  subtext?: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: GameHudSnapshot) => void;
  onScoreMilestone: (bestScore: number, highestLevel: number, sendToLeaderboard: boolean) => void;
  onBanner: (text: string, variant: 'combo' | 'clear' | 'info') => void;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutBack(t: number): number {
  const x = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

export class ChromaPourEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private audio: AlchemyAudioEngine;
  private callbacks: EngineCallbacks;

  private width = 1280;
  private height = 720;
  private dpr = 1;
  private layoutMode: LayoutMode = 'landscape';
  private topSafeInset = 76;
  private bottomSafeInset = 92;
  private shelfRowsY: number[] = [];

  private phase: GamePhase = 'title';
  private phaseBeforePause: GamePhase = 'playing';
  private pausedByHost = false;
  private pausedByUser = false;

  private level = 1;
  private highestLevel = 1;
  private totalColors = 3;
  private parMoves = 6;
  private moves = 0;
  private score = 0;
  private bestScore = 0;
  private levelStartScore = 0;
  private streak = 0;
  private movesSinceCompletion = 0;

  private bottles: LiquidColorId[][] = [];
  private initialLevelBottles: LiquidColorId[][] = [];
  private visuals: BottleVisual[] = [];
  private selectedBottle: number | null = null;
  private hoveredBottle: number | null = null;
  private history: UndoRecord[] = [];

  private boosters = {
    undo: 5,
    addTube: 1,
    restart: 3,
  };

  private activePour: ActivePourAnim | null = null;
  private levelClearTimer = 0;
  private readonly levelClearDuration = 1.25;

  private bokeh: BokehMote[] = [];
  private particles: Particle[] = [];
  private floatingTexts: FloatingText[] = [];

  private simTime = 0;
  private realTime = 0;
  private trauma = 0;
  private shakeTime = 0;
  private lastRafMs = 0;
  private rafId: number | null = null;

  private cachedValidMoveKey = '';
  private cachedValidMove: PourMove | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    audio: AlchemyAudioEngine,
    callbacks: EngineCallbacks,
  ) {
    this.canvas = canvas;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = context;
    this.audio = audio;
    this.callbacks = callbacks;

    this.initBokeh();
    this.loadLevel(1, false);
    this.phase = 'title';
    this.bindInput();
  }

  public hydrateSave(bestScore: number, highestLevel: number): void {
    this.bestScore = Math.max(this.bestScore, Math.floor(bestScore));
    this.highestLevel = Math.max(this.highestLevel, Math.floor(highestLevel));
    this.emitHud();
  }

  public getPhase(): GamePhase {
    return this.phase;
  }

  public isPausedByHost(): boolean {
    return this.pausedByHost;
  }

  public getBestScore(): number {
    return this.bestScore;
  }

  public getHighestLevel(): number {
    return this.highestLevel;
  }

  public getScore(): number {
    return this.score;
  }

  public startLoop(): void {
    if (this.rafId !== null) return;
    this.lastRafMs = performance.now();
    const tick = (now: number): void => {
      const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastRafMs) / 1000));
      this.lastRafMs = now;
      this.update(rawDt);
      this.render();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public renderImmediateFrame(): void {
    this.render();
  }

  public resize(topSafe: number, bottomSafe: number): void {
    const parent = this.canvas.parentElement;
    const cssW = Math.max(320, Math.floor(parent ? parent.clientWidth : window.innerWidth));
    const cssH = Math.max(320, Math.floor(parent ? parent.clientHeight : window.innerHeight));
    this.dpr = Math.min(2.5, Math.max(1, window.devicePixelRatio || 1));

    this.width = cssW;
    this.height = cssH;
    this.layoutMode = cssW >= cssH ? 'landscape' : 'portrait';
    this.topSafeInset = Math.max(54, topSafe);
    this.bottomSafeInset = Math.max(72, bottomSafe);

    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;

    this.finishActivePourImmediately();
    this.recomputeBottleLayout(true);
    this.emitHud();
  }

  public startGame(): void {
    if (this.pausedByHost) return;
    this.audio.unlock();
    this.audio.playBooster();
    this.score = 0;
    this.levelStartScore = 0;
    this.streak = 0;
    this.movesSinceCompletion = 0;
    this.pausedByUser = false;
    this.audio.setUserPaused(false);
    this.loadLevel(1, true);
    this.phase = 'playing';
    this.emitHud();
  }

  public restartGame(): void {
    // STRICT YouTube Playables guard: never allow restart while paused by host
    if (this.pausedByHost) return;
    this.audio.unlock();
    this.audio.playBooster();
    this.finishActivePourImmediately();
    this.score = 0;
    this.levelStartScore = 0;
    this.streak = 0;
    this.movesSinceCompletion = 0;
    this.pausedByUser = false;
    this.audio.setUserPaused(false);
    this.loadLevel(1, true);
    this.phase = 'playing';
    this.emitHud();
  }

  public pauseByUser(): void {
    if (this.pausedByHost) return;
    if (this.phase === 'title' || this.phase === 'paused') return;
    this.phaseBeforePause = this.phase;
    this.pausedByUser = true;
    this.phase = 'paused';
    this.audio.setUserPaused(true);
    this.emitHud();
  }

  public resumeFromUserPause(): void {
    // STRICT YouTube Playables guard: user cannot resume host pause
    if (this.pausedByHost) return;
    if (!this.pausedByUser) return;
    this.pausedByUser = false;
    this.phase = this.phaseBeforePause === 'paused' ? 'playing' : this.phaseBeforePause;
    this.audio.setUserPaused(false);
    this.audio.unlock();
    this.emitHud();
  }

  public handleHostPause(): void {
    if (this.pausedByHost) return;
    this.pausedByHost = true;
    if (this.phase !== 'paused') {
      this.phaseBeforePause = this.phase;
    }
    this.phase = 'paused';
    this.audio.setHostPaused(true);
    this.emitHud();
  }

  public handleHostResume(): void {
    if (!this.pausedByHost) return;
    this.pausedByHost = false;
    this.audio.setHostPaused(false);
    if (this.pausedByUser) {
      this.phase = 'paused';
    } else {
      this.phase = this.phaseBeforePause === 'paused' ? 'playing' : this.phaseBeforePause;
    }
    this.emitHud();
  }

  public useUndo(): boolean {
    if (this.pausedByHost || this.phase !== 'playing') return false;
    if (this.boosters.undo <= 0 || this.history.length === 0) {
      this.audio.playInvalid();
      return false;
    }

    this.finishActivePourImmediately();
    const prev = this.history.pop()!;
    this.bottles = cloneBottles(prev.bottles);
    this.moves = prev.moves;
    this.score = prev.score;
    this.streak = prev.streak;
    this.movesSinceCompletion = prev.movesSinceCompletion;
    this.boosters.undo -= 1;
    this.selectedBottle = null;

    this.syncVisualCompletionFlags();
    this.invalidateValidMoveCache();
    this.audio.playBooster();
    this.callbacks.onBanner('UNDO', 'info');
    this.emitHud();
    return true;
  }

  public useAddTube(): boolean {
    if (this.pausedByHost || this.phase !== 'playing') return false;
    if (this.boosters.addTube <= 0) {
      this.audio.playInvalid();
      return false;
    }

    this.finishActivePourImmediately();
    this.bottles.push([]);
    this.boosters.addTube -= 1;
    this.selectedBottle = null;

    this.visuals.push(this.createBottleVisual(this.bottles.length - 1, 0));
    this.recomputeBottleLayout(false);
    const addedVis = this.visuals[this.visuals.length - 1];
    addedVis.x = addedVis.baseX;
    addedVis.y = addedVis.baseY + 26;
    addedVis.scaleX = 0.72;
    addedVis.scaleY = 1.25;
    addedVis.entrance = 0;

    this.spawnSparkleBurst(addedVis.baseX, addedVis.baseY, '#8ef5ff', 14);
    this.invalidateValidMoveCache();
    this.audio.playBooster();
    this.callbacks.onBanner('+1 EMPTY VIAL', 'info');
    this.emitHud();
    return true;
  }

  public useRestartLevel(): boolean {
    if (this.pausedByHost || this.phase !== 'playing') return false;
    const deadlocked = !hasAnyLegalMove(this.bottles) && !isPuzzleSolved(this.bottles);
    if (this.boosters.restart <= 0 && !deadlocked) {
      this.audio.playInvalid();
      return false;
    }

    this.finishActivePourImmediately();
    if (!deadlocked && this.boosters.restart > 0) {
      this.boosters.restart -= 1;
    }

    this.bottles = cloneBottles(this.initialLevelBottles);
    this.moves = 0;
    this.score = this.levelStartScore;
    this.streak = 0;
    this.movesSinceCompletion = 0;
    this.selectedBottle = null;
    this.history = [];
    this.boosters.undo = 5;
    this.boosters.addTube = 1;

    this.rebuildVisuals(true);
    this.invalidateValidMoveCache();
    this.audio.playBooster();
    this.callbacks.onBanner(`LEVEL ${this.level} RESET`, 'info');
    this.emitHud();
    return true;
  }

  private loadLevel(levelNum: number, animateEntrance: boolean): void {
    this.finishActivePourImmediately();
    const generated = generateLevel(levelNum);
    this.level = generated.level;
    this.totalColors = generated.totalColors;
    this.parMoves = generated.parMoves;
    this.bottles = cloneBottles(generated.bottles);
    this.initialLevelBottles = cloneBottles(generated.bottles);
    this.moves = 0;
    this.levelStartScore = this.score;
    this.streak = 0;
    this.movesSinceCompletion = 0;
    this.selectedBottle = null;
    this.history = [];
    this.levelClearTimer = 0;
    this.boosters = {
      undo: 5,
      addTube: 1,
      restart: 3,
    };

    if (this.level > this.highestLevel) {
      this.highestLevel = this.level;
    }

    this.rebuildVisuals(animateEntrance);
    this.invalidateValidMoveCache();
  }

  private createBottleVisual(index: number, entranceDelay: number): BottleVisual {
    const completed = isBottleCompleted(this.bottles[index] ?? []);
    return {
      index,
      baseX: this.width * 0.5,
      baseY: this.height * 0.5,
      width: 64,
      height: 196,
      x: this.width * 0.5,
      y: this.height * 0.5,
      angle: 0,
      lift: 0,
      scaleX: 1,
      scaleY: 1,
      scaleVelX: 0,
      scaleVelY: 0,
      wobbleTimer: 0,
      waveAmp: 0,
      wavePhase: index * 1.3,
      corkProgress: completed ? 1 : 0,
      corkActive: completed,
      shineProgress: 1,
      entrance: entranceDelay > 0 ? 0 : 1,
      entranceDelay,
    };
  }

  private rebuildVisuals(animateEntrance: boolean): void {
    this.visuals = this.bottles.map((_, idx) =>
      this.createBottleVisual(idx, animateEntrance ? idx * 0.045 : 0),
    );
    this.recomputeBottleLayout(true);
    if (animateEntrance) {
      for (const v of this.visuals) {
        v.entrance = 0;
      }
    }
  }

  private syncVisualCompletionFlags(): void {
    for (let i = 0; i < this.visuals.length; i += 1) {
      const done = isBottleCompleted(this.bottles[i] ?? []);
      this.visuals[i].corkActive = done;
      this.visuals[i].corkProgress = done ? 1 : 0;
    }
  }

  private recomputeBottleLayout(snapCurrentPosition: boolean): void {
    const count = this.bottles.length;
    if (count === 0) return;

    const isPortrait = this.layoutMode === 'portrait';
    const marginX = isPortrait ? 18 : 44;
    const availW = Math.max(260, this.width - marginX * 2);

    const topPad = this.topSafeInset + (isPortrait ? 22 : 28);
    const botPad = this.bottomSafeInset + (isPortrait ? 24 : 26);
    const availH = Math.max(220, this.height - topPad - botPad);

    // Choose clean balanced 1-row or 2-row layout
    const useTwoRows = isPortrait ? count >= 5 : count >= 8;
    const rows: number[][] = [];
    if (!useTwoRows) {
      rows.push(Array.from({ length: count }, (_, i) => i));
    } else {
      const topCount = Math.ceil(count / 2);
      rows.push(Array.from({ length: topCount }, (_, i) => i));
      rows.push(Array.from({ length: count - topCount }, (_, i) => topCount + i));
    }

    const maxCols = Math.max(...rows.map((r) => r.length));
    const numRows = rows.length;

    // Bottle proportions: sleek alchemy test tube (~1 : 3.05 ratio)
    const maxWFromWidth = (availW - (maxCols - 1) * (isPortrait ? 16 : 26)) / maxCols;
    const liftHeadroom = isPortrait ? 30 : 38;
    const rowGap = numRows > 1 ? (isPortrait ? 46 : 56) : 0;
    const maxHFromHeight = (availH - liftHeadroom - rowGap * (numRows - 1)) / numRows;

    const aspect = 3.05;
    let bottleW = Math.min(maxWFromWidth, maxHFromHeight / aspect, isPortrait ? 66 : 78);
    bottleW = clamp(bottleW, 42, 80);
    const bottleH = clamp(bottleW * aspect, 134, 240);

    const gapX = clamp(
      (availW - maxCols * bottleW) / Math.max(1, maxCols),
      isPortrait ? 14 : 24,
      isPortrait ? 32 : 52,
    );

    const totalRowsH = numRows * bottleH + (numRows - 1) * rowGap;
    const startY = topPad + liftHeadroom * 0.55 + Math.max(0, (availH - liftHeadroom * 0.55 - totalRowsH) * 0.5);

    this.shelfRowsY = [];
    rows.forEach((rowIndices, rIdx) => {
      const rowCenterY = startY + rIdx * (bottleH + rowGap) + bottleH * 0.5;
      this.shelfRowsY.push(rowCenterY + bottleH * 0.5 + 8);

      const rowWidth = rowIndices.length * bottleW + (rowIndices.length - 1) * gapX;
      const startX = (this.width - rowWidth) * 0.5 + bottleW * 0.5;

      rowIndices.forEach((bottleIdx, cIdx) => {
        const vis = this.visuals[bottleIdx];
        if (!vis) return;
        vis.index = bottleIdx;
        vis.width = bottleW;
        vis.height = bottleH;
        vis.baseX = startX + cIdx * (bottleW + gapX);
        vis.baseY = rowCenterY;
        if (snapCurrentPosition) {
          vis.x = vis.baseX;
          vis.y = vis.baseY;
          vis.angle = 0;
        }
      });
    });
  }

  private bindInput(): void {
    const getCanvasPoint = (e: PointerEvent): { x: number; y: number } => {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this.pausedByHost || this.phase !== 'playing') return;
      this.audio.unlock();
      const pt = getCanvasPoint(e);
      const hit = this.hitTestBottle(pt.x, pt.y);
      if (hit !== null) {
        this.handleBottleTap(hit);
      } else if (this.selectedBottle !== null) {
        this.selectedBottle = null;
        this.audio.playDeselect();
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || this.phase !== 'playing') {
        this.hoveredBottle = null;
        return;
      }
      const pt = getCanvasPoint(e);
      this.hoveredBottle = this.hitTestBottle(pt.x, pt.y);
      this.canvas.style.cursor = this.hoveredBottle !== null ? 'pointer' : 'default';
    });

    this.canvas.addEventListener('pointerleave', () => {
      this.hoveredBottle = null;
      this.canvas.style.cursor = 'default';
    });
  }

  private hitTestBottle(px: number, py: number): number | null {
    // Generous hit padding around each test tube for joyful mobile & desktop play
    for (let i = 0; i < this.visuals.length; i += 1) {
      const v = this.visuals[i];
      const padX = Math.max(10, v.width * 0.22);
      const padY = 18;
      const liftY = v.lift * 28;
      const cx = v.baseX;
      const cy = v.baseY - liftY * 0.5;
      if (
        px >= cx - v.width * 0.5 - padX &&
        px <= cx + v.width * 0.5 + padX &&
        py >= cy - v.height * 0.5 - padY &&
        py <= cy + v.height * 0.5 + padY
      ) {
        return i;
      }
    }
    return null;
  }

  private handleBottleTap(index: number): void {
    if (this.pausedByHost || this.phase !== 'playing') return;
    if (index < 0 || index >= this.bottles.length) return;

    // Tap currently selected bottle -> gently deselect
    if (this.selectedBottle === index) {
      this.selectedBottle = null;
      this.triggerSquash(index, 1.06, 0.94);
      this.audio.playDeselect();
      return;
    }

    // No bottle selected yet -> try to select this bottle as source
    if (this.selectedBottle === null) {
      const b = this.bottles[index];
      if (b.length === 0 || isBottleCompleted(b)) {
        this.triggerWobble(index);
        this.audio.playInvalid();
        return;
      }
      this.selectedBottle = index;
      this.triggerSquash(index, 0.93, 1.08);
      this.visuals[index].waveAmp = Math.max(this.visuals[index].waveAmp, 3.2);
      this.audio.playSelect();
      return;
    }

    // Attempt pour from selectedBottle -> index
    const from = this.selectedBottle;
    const to = index;
    const pour = getPourDetails(this.bottles, from, to);

    if (!pour) {
      // Invalid pour: subtle horizontal wobble + soft dull clink (no punishment!)
      this.triggerWobble(to);
      this.selectedBottle = null;
      this.audio.playInvalid();
      return;
    }

    this.executePour(from, to);
  }

  private executePour(from: number, to: number): void {
    // If a previous pour animation is still playing, finish it cleanly so states never collide
    this.finishActivePourImmediately();

    const srcSnapshot = [...this.bottles[from]];
    const dstSnapshot = [...this.bottles[to]];

    const applied = applyPourImmutable(this.bottles, from, to);
    if (!applied) return;

    // Record Undo snapshot BEFORE applying commit
    this.history.push({
      bottles: cloneBottles(this.bottles),
      moves: this.moves,
      score: this.score,
      streak: this.streak,
      movesSinceCompletion: this.movesSinceCompletion,
    });

    // Commit logical state immediately so rapid clicks & Playwright debug state are 100% deterministic
    this.bottles = applied.next;
    this.moves += 1;
    this.selectedBottle = null;

    const targetCompleted = isBottleCompleted(this.bottles[to]);
    let completionScoreAwarded = 0;
    let completionStreak = 0;

    if (targetCompleted) {
      this.streak = this.movesSinceCompletion <= 2 ? this.streak + 1 : 1;
      this.movesSinceCompletion = 0;
      completionStreak = this.streak;
      completionScoreAwarded = 100 + (this.streak - 1) * 50;
      this.addScore(completionScoreAwarded, true);
    } else {
      this.movesSinceCompletion += 1;
    }

    // Compute pour animation coordinates cleanly above target rim
    const srcVis = this.visuals[from];
    const dstVis = this.visuals[to];
    const dir: 1 | -1 = srcVis.baseX <= dstVis.baseX ? 1 : -1;
    const pourTiltEst = 1.12;
    const spoutLocalX = dir * dstVis.width * 0.46;
    const spoutLocalY = -dstVis.height * 0.49;
    const rotSpoutX = Math.cos(dir * pourTiltEst) * spoutLocalX - Math.sin(dir * pourTiltEst) * spoutLocalY;
    const rotSpoutY = Math.sin(dir * pourTiltEst) * spoutLocalX + Math.cos(dir * pourTiltEst) * spoutLocalY;

    const desiredSpoutX = dstVis.baseX - dir * (dstVis.width * 0.04);
    const desiredSpoutY = dstVis.baseY - dstVis.height * 0.5 - 24;

    const pourX = clamp(desiredSpoutX - rotSpoutX, dstVis.width * 0.65, this.width - dstVis.width * 0.65);
    const pourY = clamp(desiredSpoutY - rotSpoutY, this.topSafeInset + 36, this.height - this.bottomSafeInset - 60);

    const pourDur = 0.19 + applied.details.count * 0.075;

    this.activePour = {
      fromIdx: from,
      toIdx: to,
      color: applied.details.color,
      count: applied.details.count,
      srcStartColors: srcSnapshot,
      dstStartColors: dstSnapshot,
      dir,
      phase: 'approach',
      t: 0,
      approachDur: 0.12,
      pourDur,
      returnDur: 0.14,
      startX: srcVis.x,
      startY: srcVis.y - srcVis.lift * 28,
      pourX,
      pourY,
      targetCompleted,
      corkTriggered: false,
      dropletAccum: 0,
      completionScoreAwarded,
      completionStreak,
    };

    srcVis.lift = 0;
    this.audio.playPour(applied.details.count, this.bottles[to].length);
    this.invalidateValidMoveCache();

    // Check if entire level is solved!
    if (isPuzzleSolved(this.bottles)) {
      const efficiencyBonus = Math.max(30, Math.min(150, (this.parMoves + 4 - this.moves) * 20));
      const levelBonus = 250 + efficiencyBonus;
      this.addScore(levelBonus, true);
      this.phase = 'level_clear';
      this.levelClearTimer = 0;

      // Schedule celebratory banner & fanfare cleanly right after final cork lands
      const cx = this.width * 0.5;
      const cy = Math.max(this.topSafeInset + 72, this.height * 0.34);
      this.floatingTexts.push({
        x: cx,
        y: cy,
        vy: -32,
        text: `LEVEL ${this.level} CLEAR!`,
        subtext: `+${levelBonus} PTS`,
        color: '#ffe27a',
        life: 0,
        maxLife: 1.3,
        scale: 1.15,
      });
      this.callbacks.onBanner(`LEVEL ${this.level} CLEAR! +${levelBonus}`, 'clear');
    }

    this.emitHud();
  }

  private addScore(points: number, notifyMilestone: boolean): void {
    const clean = Math.max(0, Math.floor(points));
    if (clean <= 0) return;
    this.score += clean;
    const isNewBest = this.score > this.bestScore;
    if (isNewBest) {
      this.bestScore = this.score;
    }
    if (isNewBest || notifyMilestone) {
      this.callbacks.onScoreMilestone(this.bestScore, this.highestLevel, isNewBest);
    }
  }

  private triggerCorkCelebration(
    bottleIdx: number,
    color: LiquidColorId,
    awardedScore: number,
    streak: number,
  ): void {
    const vis = this.visuals[bottleIdx];
    if (!vis) return;
    vis.corkActive = true;
    vis.corkProgress = 0;
    vis.shineProgress = 0;
    this.triggerSquash(bottleIdx, 1.14, 0.89);
    vis.waveAmp = 6.5;

    const palette = LIQUID_PALETTES[color];
    const mouthX = vis.baseX;
    const mouthY = vis.baseY - vis.height * 0.5;

    // Golden + jewel sparkle burst
    this.spawnSparkleBurst(mouthX, mouthY, palette.sparkle, 18);
    this.spawnSparkleBurst(mouthX, mouthY - 6, '#ffe57f', 12);
    this.particles.push({
      x: mouthX,
      y: mouthY,
      vx: 0,
      vy: 0,
      size: vis.width * 0.45,
      color: '#ffe57f',
      alpha: 0.9,
      life: 0,
      maxLife: 0.45,
      gravity: 0,
      kind: 'ring',
      rotation: 0,
      vRot: 0,
    });

    // Subtle real-time trauma shake (proportional puzzle feel)
    this.addTrauma(0.24);
    this.audio.playBottleComplete(streak);

    const label = streak >= 2 ? `+${awardedScore}  ×${streak} STREAK!` : `+${awardedScore}`;
    this.floatingTexts.push({
      x: mouthX,
      y: mouthY - 18,
      vy: -44,
      text: label,
      color: streak >= 2 ? '#ffe57f' : palette.meniscus,
      life: 0,
      maxLife: 0.95,
      scale: streak >= 2 ? 1.08 : 0.96,
    });

    if (streak >= 2) {
      this.callbacks.onBanner(`ALCHEMY STREAK ×${streak}! +${awardedScore}`, 'combo');
    }
  }

  private finishActivePourImmediately(): void {
    if (!this.activePour) return;
    const p = this.activePour;
    const srcVis = this.visuals[p.fromIdx];
    if (srcVis) {
      srcVis.x = srcVis.baseX;
      srcVis.y = srcVis.baseY;
      srcVis.angle = 0;
      srcVis.lift = 0;
    }
    if (p.targetCompleted && !p.corkTriggered) {
      p.corkTriggered = true;
      this.triggerCorkCelebration(p.toIdx, p.color, p.completionScoreAwarded, p.completionStreak);
    }
    this.activePour = null;
  }

  private triggerSquash(index: number, sx: number, sy: number): void {
    const v = this.visuals[index];
    if (!v) return;
    v.scaleX = sx;
    v.scaleY = sy;
    v.scaleVelX = 0;
    v.scaleVelY = 0;
  }

  private triggerWobble(index: number): void {
    const v = this.visuals[index];
    if (!v) return;
    v.wobbleTimer = 0.34;
    v.waveAmp = Math.max(v.waveAmp, 4.5);
  }

  private addTrauma(amount: number): void {
    this.trauma = clamp(this.trauma + Math.max(0, amount), 0, 0.85);
  }

  private initBokeh(): void {
    const hues = [
      'rgba(0, 224, 255, 0.14)',
      'rgba(155, 92, 255, 0.16)',
      'rgba(255, 200, 61, 0.12)',
      'rgba(255, 72, 108, 0.11)',
      'rgba(23, 220, 134, 0.11)',
    ];
    this.bokeh = Array.from({ length: 26 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      r: 14 + Math.random() * 52,
      vx: (Math.random() - 0.5) * 0.012,
      vy: -(0.005 + Math.random() * 0.014),
      alpha: 0.3 + Math.random() * 0.65,
      phase: i * 0.7 + Math.random() * Math.PI * 2,
      hue: hues[i % hues.length],
    }));
  }

  private spawnSparkleBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = 65 + Math.random() * 145;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 45,
        size: 3 + Math.random() * 5,
        color,
        alpha: 1,
        life: 0,
        maxLife: 0.5 + Math.random() * 0.45,
        gravity: 210,
        kind: 'sparkle',
        rotation: Math.random() * Math.PI,
        vRot: (Math.random() - 0.5) * 7,
      });
    }
  }

  private spawnSplashDroplet(x: number, y: number, color: string): void {
    const spread = (Math.random() - 0.5) * 105;
    this.particles.push({
      x: x + (Math.random() - 0.5) * 8,
      y,
      vx: spread,
      vy: -(65 + Math.random() * 90),
      size: 2.2 + Math.random() * 2.8,
      color,
      alpha: 0.95,
      life: 0,
      maxLife: 0.28 + Math.random() * 0.2,
      gravity: 420,
      kind: 'droplet',
      rotation: 0,
      vRot: 0,
    });
  }

  private update(dt: number): void {
    this.realTime += dt;

    // Trauma decays in real time so screen shake always returns cleanly to rest
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - dt * 1.45);
      this.shakeTime += dt * 32;
    }

    // Freeze game simulation when paused
    if (this.phase === 'paused') {
      return;
    }

    this.simTime += dt;

    // Drift background bokeh motes
    for (const m of this.bokeh) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.y < -0.12) {
        m.y = 1.12;
        m.x = Math.random();
      }
      if (m.x < -0.12) m.x = 1.12;
      if (m.x > 1.12) m.x = -0.12;
    }

    // Update bottle springs, lifts, wobbles, waves, corks
    for (let i = 0; i < this.visuals.length; i += 1) {
      const v = this.visuals[i];
      const isPourSource = this.activePour?.fromIdx === i;

      // Entrance stagger
      if (v.entrance < 1) {
        if (v.entranceDelay > 0) {
          v.entranceDelay = Math.max(0, v.entranceDelay - dt);
        } else {
          v.entrance = Math.min(1, v.entrance + dt * 3.4);
        }
      }

      // Selection lift smooth follow
      const targetLift = this.selectedBottle === i && !isPourSource ? 1 : 0;
      v.lift += (targetLift - v.lift) * Math.min(1, dt * 16);
      if (Math.abs(v.lift - targetLift) < 0.002) v.lift = targetLift;

      // Base position smoothly tracks layout (e.g. after +Tube)
      if (!isPourSource) {
        v.x += (v.baseX - v.x) * Math.min(1, dt * 14);
        v.y += (v.baseY - v.y) * Math.min(1, dt * 14);
        v.angle += (0 - v.angle) * Math.min(1, dt * 14);
        if (Math.abs(v.angle) < 0.001) v.angle = 0;
      }

      // Spring-damped squash and stretch returning cleanly to (1, 1)
      const stiffness = 240;
      const damping = 16;
      const ax = (1 - v.scaleX) * stiffness - v.scaleVelX * damping;
      const ay = (1 - v.scaleY) * stiffness - v.scaleVelY * damping;
      v.scaleVelX += ax * dt;
      v.scaleVelY += ay * dt;
      v.scaleX += v.scaleVelX * dt;
      v.scaleY += v.scaleVelY * dt;
      if (Math.abs(v.scaleX - 1) < 0.001 && Math.abs(v.scaleVelX) < 0.01) {
        v.scaleX = 1;
        v.scaleVelX = 0;
      }
      if (Math.abs(v.scaleY - 1) < 0.001 && Math.abs(v.scaleVelY) < 0.01) {
        v.scaleY = 1;
        v.scaleVelY = 0;
      }

      // Invalid wobble timer
      if (v.wobbleTimer > 0) {
        v.wobbleTimer = Math.max(0, v.wobbleTimer - dt);
      }

      // Meniscus wave decay
      v.wavePhase += dt * (4.4 + v.waveAmp * 1.1);
      v.waveAmp = Math.max(0.55, v.waveAmp * Math.exp(-dt * 2.8));

      // Golden cork drop & shimmer sweep
      if (v.corkActive && v.corkProgress < 1) {
        v.corkProgress = Math.min(1, v.corkProgress + dt * 3.8);
      }
      if (v.shineProgress < 1) {
        v.shineProgress = Math.min(1, v.shineProgress + dt * 1.65);
      }
    }

    // Update active pour choreography
    if (this.activePour) {
      this.updateActivePour(dt);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.vRot * dt;
      const ratio = 1 - p.life / p.maxLife;
      p.alpha = ratio;
      if (p.kind === 'ring') {
        p.size += dt * 115;
      }
    }

    // Update floating score texts
    for (let i = this.floatingTexts.length - 1; i >= 0; i -= 1) {
      const f = this.floatingTexts[i];
      f.life += dt;
      if (f.life >= f.maxLife) {
        this.floatingTexts.splice(i, 1);
        continue;
      }
      f.y += f.vy * dt;
      f.vy *= Math.exp(-dt * 1.6);
    }

    // Smooth auto-advance from level_clear -> next level
    if (this.phase === 'level_clear') {
      const prevTimer = this.levelClearTimer;
      this.levelClearTimer += dt;

      // Play fanfare & celebration burst once final pour stream completes
      if (prevTimer < 0.38 && this.levelClearTimer >= 0.38) {
        this.audio.playLevelClear();
        this.addTrauma(0.38);
        const paletteList = Object.values(LIQUID_PALETTES);
        for (let k = 0; k < 4; k += 1) {
          const rx = this.width * (0.2 + k * 0.2);
          const ry = this.height * 0.36;
          this.spawnSparkleBurst(rx, ry, paletteList[(this.level + k) % paletteList.length].sparkle, 10);
        }
      }

      if (this.levelClearTimer >= this.levelClearDuration) {
        const nextLevel = this.level + 1;
        this.loadLevel(nextLevel, true);
        this.phase = 'playing';
        this.callbacks.onScoreMilestone(this.bestScore, this.highestLevel, false);
        this.emitHud();
      }
    }
  }

  private updateActivePour(dt: number): void {
    const p = this.activePour;
    if (!p) return;

    const srcVis = this.visuals[p.fromIdx];
    const dstVis = this.visuals[p.toIdx];
    if (!srcVis || !dstVis) {
      this.activePour = null;
      return;
    }

    p.t += dt;

    if (p.phase === 'approach') {
      const u = clamp(p.t / p.approachDur, 0, 1);
      const e = easeOutCubic(u);
      srcVis.x = lerp(p.startX, p.pourX, e);
      srcVis.y = lerp(p.startY, p.pourY, e) - Math.sin(u * Math.PI) * 18;
      srcVis.angle = lerp(0, p.dir * 0.56, e);

      if (u >= 1) {
        p.phase = 'pour';
        p.t = 0;
      }
      return;
    }

    if (p.phase === 'pour') {
      const u = clamp(p.t / p.pourDur, 0, 1);
      const e = easeInOutCubic(u);
      const endRemaining = Math.max(0, p.srcStartColors.length - p.count);
      const peakAngle = p.dir * (1.06 + (VIAL_CAPACITY - 1 - endRemaining) * 0.08);
      srcVis.x = p.pourX;
      srcVis.y = p.pourY;
      srcVis.angle = lerp(p.dir * 0.56, peakAngle, e);

      // Agitate target meniscus and emit splash droplets
      dstVis.waveAmp = Math.max(dstVis.waveAmp, 4.4);
      p.dropletAccum += dt;
      if (p.dropletAccum >= 0.032) {
        p.dropletAccum = 0;
        const fillNow = p.dstStartColors.length + p.count * e;
        const impactY = this.getLiquidSurfaceY(dstVis, fillNow);
        const pal = LIQUID_PALETTES[p.color];
        this.spawnSplashDroplet(dstVis.baseX, impactY, pal.light);
      }

      if (u >= 1) {
        if (p.targetCompleted && !p.corkTriggered) {
          p.corkTriggered = true;
          this.triggerCorkCelebration(p.toIdx, p.color, p.completionScoreAwarded, p.completionStreak);
        }
        p.phase = 'return';
        p.t = 0;
      }
      return;
    }

    // Return phase
    const u = clamp(p.t / p.returnDur, 0, 1);
    const e = easeOutCubic(u);
    const endRemaining = Math.max(0, p.srcStartColors.length - p.count);
    const peakAngle = p.dir * (1.06 + (VIAL_CAPACITY - 1 - endRemaining) * 0.08);
    srcVis.x = lerp(p.pourX, srcVis.baseX, e);
    srcVis.y = lerp(p.pourY, srcVis.baseY, e);
    srcVis.angle = lerp(peakAngle, 0, e);

    if (u >= 1) {
      srcVis.x = srcVis.baseX;
      srcVis.y = srcVis.baseY;
      srcVis.angle = 0;
      this.activePour = null;
    }
  }

  private getLiquidSurfaceY(v: BottleVisual, levelUnits: number): number {
    const innerBottom = v.baseY + v.height * 0.455;
    const usableH = v.height * 0.78;
    const ratio = clamp(levelUnits / VIAL_CAPACITY, 0, 1);
    return innerBottom - usableH * ratio;
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Apply subtle decaying camera trauma shake (purely visual)
    if (this.trauma > 0) {
      const shake = this.trauma * this.trauma;
      const ox = Math.sin(this.shakeTime * 1.7) * 7 * shake;
      const oy = Math.sin(this.shakeTime * 2.3) * 5 * shake;
      ctx.translate(ox, oy);
    }

    this.renderBackground(ctx);
    this.renderShelves(ctx);

    // Draw pouring stream behind the pouring source vial, above the target vial
    const pourSourceIdx = this.activePour ? this.activePour.fromIdx : -1;

    // 1. Render all non-pouring bottles
    for (let i = 0; i < this.visuals.length; i += 1) {
      if (i === pourSourceIdx) continue;
      this.renderBottle(ctx, i);
    }

    // 2. Render luminous curved liquid stream if actively pouring
    if (this.activePour && this.activePour.phase === 'pour') {
      this.renderPourStream(ctx, this.activePour);
    }

    // 3. Render active pouring source bottle on top
    if (pourSourceIdx >= 0) {
      this.renderBottle(ctx, pourSourceIdx);
    }

    // 4. Render splash droplets, starlight sparkles & expanding rings
    this.renderParticles(ctx);

    // 5. Render floating score / combo popups
    this.renderFloatingTexts(ctx);

    ctx.restore();
  }

  private renderBackground(ctx: CanvasRenderingContext2D): void {
    const w = this.width;
    const h = this.height;

    // Luminous Obsidian Alchemy Lab backdrop gradient
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.36, 24, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
    bgGrad.addColorStop(0, '#1c1544');
    bgGrad.addColorStop(0.42, '#100d29');
    bgGrad.addColorStop(0.8, '#090718');
    bgGrad.addColorStop(1, '#05040e');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(-12, -12, w + 24, h + 24);

    // Soft ambient alchemy aura plumes behind playfield
    const cyanGlow = ctx.createRadialGradient(w * 0.22, h * 0.48, 0, w * 0.22, h * 0.48, Math.min(w, h) * 0.48);
    cyanGlow.addColorStop(0, 'rgba(0, 210, 255, 0.08)');
    cyanGlow.addColorStop(1, 'rgba(0, 210, 255, 0)');
    ctx.fillStyle = cyanGlow;
    ctx.fillRect(0, 0, w, h);

    const violetGlow = ctx.createRadialGradient(w * 0.8, h * 0.42, 0, w * 0.8, h * 0.42, Math.min(w, h) * 0.5);
    violetGlow.addColorStop(0, 'rgba(168, 85, 247, 0.09)');
    violetGlow.addColorStop(1, 'rgba(168, 85, 247, 0)');
    ctx.fillStyle = violetGlow;
    ctx.fillRect(0, 0, w, h);

    // Delicate geometric alchemical circle watermark in deep background
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.rotate(this.simTime * 0.03);
    const ringR = Math.min(w, h) * 0.36;
    ctx.strokeStyle = 'rgba(165, 180, 252, 0.045)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, ringR * 0.82, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Floating twilight bokeh motes
    for (const m of this.bokeh) {
      const bx = m.x * w;
      const by = m.y * h;
      const twinkle = 0.55 + 0.45 * Math.sin(this.simTime * 1.15 + m.phase);
      const grad = ctx.createRadialGradient(bx, by, 0, bx, by, m.r);
      grad.addColorStop(0, m.hue);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.globalAlpha = m.alpha * twinkle;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(bx, by, m.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private renderShelves(ctx: CanvasRenderingContext2D): void {
    const shelfPad = this.layoutMode === 'portrait' ? 20 : 68;
    const shelfW = Math.min(this.width - shelfPad * 2, this.layoutMode === 'portrait' ? 356 : 860);
    const shelfX = (this.width - shelfW) * 0.5;

    for (const sy of this.shelfRowsY) {
      // Glossy obsidian alchemy shelf bar
      const grad = ctx.createLinearGradient(shelfX, sy - 4, shelfX, sy + 12);
      grad.addColorStop(0, 'rgba(164, 184, 255, 0.22)');
      grad.addColorStop(0.28, 'rgba(42, 36, 92, 0.58)');
      grad.addColorStop(1, 'rgba(7, 6, 20, 0)');

      ctx.save();
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(shelfX, sy - 3, shelfW, 11, 6);
      ctx.fill();

      // Subtle hairline specular edge along shelf top
      const lineGrad = ctx.createLinearGradient(shelfX, sy, shelfX + shelfW, sy);
      lineGrad.addColorStop(0, 'rgba(120, 210, 255, 0)');
      lineGrad.addColorStop(0.2, 'rgba(165, 224, 255, 0.28)');
      lineGrad.addColorStop(0.5, 'rgba(255, 232, 165, 0.34)');
      lineGrad.addColorStop(0.8, 'rgba(196, 165, 255, 0.28)');
      lineGrad.addColorStop(1, 'rgba(196, 165, 255, 0)');
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(shelfX + 12, sy - 2);
      ctx.lineTo(shelfX + shelfW - 12, sy - 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private renderBottle(ctx: CanvasRenderingContext2D, index: number): void {
    const v = this.visuals[index];
    if (!v) return;

    const entranceEase = easeOutBack(v.entrance);
    const entranceOffsetY = (1 - clamp(v.entrance, 0, 1)) * 28;
    const isTitleDemo = this.phase === 'title';
    const idleFloat = isTitleDemo ? Math.sin(this.simTime * 1.9 + index * 0.9) * 5 : 0;

    // Invalid wobble horizontal offset
    let wobbleX = 0;
    let wobbleAlert = 0;
    if (v.wobbleTimer > 0) {
      const p = v.wobbleTimer / 0.34;
      wobbleX = Math.sin((1 - p) * Math.PI * 5.5) * 8.5 * p;
      wobbleAlert = p;
    }

    const liftY = v.lift * (this.layoutMode === 'portrait' ? 24 : 30);
    const hoverLift = this.hoveredBottle === index && this.selectedBottle !== index && !this.activePour ? 5 : 0;
    const drawX = v.x + wobbleX;
    const drawY = v.y - liftY - hoverLift + entranceOffsetY + idleFloat;

    const w = v.width;
    const h = v.height;

    // Determine liquid layers to display (accounting for smooth in-progress pour!)
    const { layers, partialTopFrac, isTiltedPouring } = this.getRenderLiquidState(index);

    // 1. Cast shadow on obsidian shelf directly below base position
    const distFromShelf = Math.max(0, v.baseY - drawY);
    const shadowScale = clamp(1 - distFromShelf / 160, 0.5, 1);
    const topCol = layers.length > 0 ? LIQUID_PALETTES[layers[layers.length - 1]] : null;

    ctx.save();
    ctx.globalAlpha = clamp(v.entrance, 0, 1) * 0.55 * shadowScale;
    const shadowGrad = ctx.createRadialGradient(
      v.baseX,
      v.baseY + h * 0.52,
      2,
      v.baseX,
      v.baseY + h * 0.52,
      w * 0.62 * shadowScale,
    );
    shadowGrad.addColorStop(0, topCol ? topCol.glow : 'rgba(0, 0, 0, 0.72)');
    shadowGrad.addColorStop(0.55, 'rgba(4, 3, 14, 0.55)');
    shadowGrad.addColorStop(1, 'rgba(4, 3, 14, 0)');
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.ellipse(v.baseX, v.baseY + h * 0.52, w * 0.58 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = clamp(v.entrance, 0, 1);
    ctx.translate(drawX, drawY);
    ctx.rotate(v.angle);
    const popScale = 0.85 + 0.15 * entranceEase;
    ctx.scale(v.scaleX * popScale, v.scaleY * popScale);

    // 2. Luminous selection halo behind vial
    if (v.lift > 0.03 && topCol) {
      ctx.save();
      const pulse = 0.86 + 0.14 * Math.sin(this.simTime * 7);
      const haloGrad = ctx.createRadialGradient(0, 0, w * 0.15, 0, 0, h * 0.62);
      haloGrad.addColorStop(0, topCol.glow);
      haloGrad.addColorStop(0.55, topCol.glow.replace('0.55', '0.18').replace('0.54', '0.18').replace('0.52', '0.18'));
      haloGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = v.lift * pulse;
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.ellipse(0, 0, w * 1.15, h * 0.64, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3. Dark crystal interior glass cavity
    this.traceVialInnerPath(ctx, w, h);
    const backGrad = ctx.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
    backGrad.addColorStop(0, 'rgba(130, 175, 255, 0.14)');
    backGrad.addColorStop(0.22, 'rgba(14, 17, 46, 0.56)');
    backGrad.addColorStop(0.78, 'rgba(11, 13, 36, 0.62)');
    backGrad.addColorStop(1, 'rgba(160, 145, 255, 0.16)');
    ctx.fillStyle = backGrad;
    ctx.fill();

    // 4. Liquid layers clipped strictly inside the inner glass silhouette
    if (layers.length > 0 && partialTopFrac > 0.001) {
      ctx.save();
      this.traceVialInnerPath(ctx, w, h);
      ctx.clip();
      this.renderLiquidLayers(ctx, v, layers, partialTopFrac, isTiltedPouring);
      ctx.restore();
    }

    // 5. Golden shimmer sweep on newly completed vial
    if (v.shineProgress < 1) {
      ctx.save();
      this.traceVialInnerPath(ctx, w, h);
      ctx.clip();
      const sweepY = lerp(h * 0.65, -h * 0.65, easeOutCubic(v.shineProgress));
      const shineGrad = ctx.createLinearGradient(-w, sweepY + 34, w, sweepY - 34);
      shineGrad.addColorStop(0, 'rgba(255, 240, 170, 0)');
      shineGrad.addColorStop(0.5, 'rgba(255, 248, 200, 0.65)');
      shineGrad.addColorStop(1, 'rgba(255, 240, 170, 0)');
      ctx.fillStyle = shineGrad;
      ctx.fillRect(-w, -h, w * 2, h * 2);
      ctx.restore();
    }

    // 6. Crystal 3D glass outline, curved specular highlights, Fresnel rim & flared mouth lip
    this.renderGlassOverlay(ctx, w, h, v.lift, wobbleAlert, v.corkActive);

    // 7. Golden alchemy cork when completed with 4 matching segments
    if (v.corkActive) {
      this.renderGoldenCork(ctx, w, h, v.corkProgress);
    }

    ctx.restore();
  }

  private getRenderLiquidState(index: number): {
    layers: LiquidColorId[];
    partialTopFrac: number;
    isTiltedPouring: boolean;
  } {
    const p = this.activePour;
    if (p) {
      if (index === p.fromIdx) {
        if (p.phase === 'approach') {
          return { layers: p.srcStartColors, partialTopFrac: 1, isTiltedPouring: true };
        }
        if (p.phase === 'pour') {
          const u = easeInOutCubic(clamp(p.t / p.pourDur, 0, 1));
          const remainingFloat = p.srcStartColors.length - p.count * u;
          if (remainingFloat <= 0.001) {
            return { layers: [], partialTopFrac: 0, isTiltedPouring: true };
          }
          const whole = Math.ceil(remainingFloat);
          const frac = remainingFloat - Math.floor(remainingFloat);
          return {
            layers: p.srcStartColors.slice(0, whole),
            partialTopFrac: frac === 0 ? 1 : frac,
            isTiltedPouring: true,
          };
        }
      }

      if (index === p.toIdx) {
        if (p.phase === 'approach') {
          return { layers: p.dstStartColors, partialTopFrac: 1, isTiltedPouring: false };
        }
        if (p.phase === 'pour') {
          const u = easeInOutCubic(clamp(p.t / p.pourDur, 0, 1));
          const fillFloat = p.dstStartColors.length + p.count * u;
          const whole = Math.ceil(fillFloat);
          const frac = fillFloat - Math.floor(fillFloat);
          const built: LiquidColorId[] = [...p.dstStartColors];
          while (built.length < whole) {
            built.push(p.color);
          }
          return {
            layers: built,
            partialTopFrac: frac === 0 ? 1 : frac,
            isTiltedPouring: false,
          };
        }
      }
    }

    return {
      layers: this.bottles[index] ?? [],
      partialTopFrac: 1,
      isTiltedPouring: false,
    };
  }

  private traceVialInnerPath(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const inset = 3.5;
    const iw = w - inset * 2;
    const r = iw * 0.5;
    const topY = -h * 0.44;
    const botY = h * 0.475;

    ctx.beginPath();
    ctx.moveTo(-r, topY);
    ctx.lineTo(-r, botY - r);
    ctx.arc(0, botY - r, r, Math.PI, 0, true);
    ctx.lineTo(r, topY);
    ctx.closePath();
  }

  private renderLiquidLayers(
    ctx: CanvasRenderingContext2D,
    v: BottleVisual,
    layers: LiquidColorId[],
    partialTopFrac: number,
    isTiltedPouring: boolean,
  ): void {
    const w = v.width;
    const h = v.height;
    const innerBottom = h * 0.48;
    const usableH = h * 0.78;
    const segH = usableH / VIAL_CAPACITY;
    const halfW = w * 0.5;

    // Slight counter-rotation while pouring so liquid visibly tilts toward the pouring spout
    ctx.save();
    if (isTiltedPouring && Math.abs(v.angle) > 0.04) {
      ctx.rotate(-v.angle * 0.62);
    }

    const totalUnits = layers.length - 1 + partialTopFrac;
    const drawHalfW = halfW * 1.45; // Oversized width so tilted layers stay edge-to-edge under clip

    for (let s = 0; s < layers.length; s += 1) {
      const col = LIQUID_PALETTES[layers[s]];
      const isTop = s === layers.length - 1;
      const segStartUnits = s;
      const segEndUnits = isTop ? totalUnits : s + 1;
      const yBot = innerBottom - segStartUnits * segH + 2;
      const yTop = innerBottom - segEndUnits * segH;

      // Cylindrical 3D shading gradient across horizontal width
      const cylGrad = ctx.createLinearGradient(-halfW * 0.85, 0, halfW * 0.85, 0);
      cylGrad.addColorStop(0, col.deep);
      cylGrad.addColorStop(0.24, col.light);
      cylGrad.addColorStop(0.52, col.core);
      cylGrad.addColorStop(0.86, col.deep);
      cylGrad.addColorStop(1, col.core);

      ctx.fillStyle = cylGrad;

      if (isTop) {
        // Draw animated wavy liquid meniscus top boundary
        ctx.beginPath();
        ctx.moveTo(-drawHalfW, yBot);
        ctx.lineTo(-drawHalfW, yTop);
        const steps = 16;
        for (let k = 0; k <= steps; k += 1) {
          const frac = k / steps;
          const x = lerp(-drawHalfW, drawHalfW, frac);
          const wave =
            Math.sin(frac * Math.PI * 2.4 + v.wavePhase) * v.waveAmp * 0.55 +
            Math.cos(frac * Math.PI * 4.2 - v.wavePhase * 0.7) * v.waveAmp * 0.25;
          ctx.lineTo(x, yTop + wave);
        }
        ctx.lineTo(drawHalfW, yBot);
        ctx.closePath();
        ctx.fill();

        // Luminous 3D elliptical meniscus sheen on liquid surface
        ctx.save();
        ctx.fillStyle = col.meniscus;
        ctx.globalAlpha = 0.68;
        ctx.beginPath();
        ctx.ellipse(0, yTop + 0.5, halfW * 0.9, Math.max(2.6, w * 0.068), 0, 0, Math.PI * 2);
        ctx.fill();

        // Crisp bright meniscus rim highlight
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.ellipse(0, yTop + 0.5, halfW * 0.84, Math.max(2.2, w * 0.056), 0, Math.PI * 0.08, Math.PI * 0.92);
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.fillRect(-drawHalfW, yTop - 0.6, drawHalfW * 2, yBot - yTop + 1.2);

        // Clean delicate refraction seam when color changes between adjacent layers
        if (layers[s + 1] !== layers[s]) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
          ctx.fillRect(-drawHalfW, yTop - 0.8, drawHalfW * 2, 1.4);
        }
      }

      // Effervescent rising micro-bubbles inside each liquid layer
      ctx.save();
      ctx.fillStyle = col.meniscus;
      ctx.globalAlpha = 0.34;
      for (let b = 0; b < 2; b += 1) {
        const seed = v.index * 17 + s * 7 + b * 13;
        const cycle = (this.simTime * (0.28 + (seed % 5) * 0.04) + (seed % 11) * 0.11) % 1;
        const bx = Math.sin(seed * 3.1 + cycle * 4) * (halfW * 0.45);
        const by = lerp(yBot - 5, yTop + 5, cycle);
        if (by > yTop + 3 && by < yBot - 3) {
          ctx.beginPath();
          ctx.arc(bx, by, 1.5 + (seed % 2) * 0.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    ctx.restore();
  }

  private renderGlassOverlay(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    lift: number,
    wobbleAlert: number,
    completed: boolean,
  ): void {
    const r = w * 0.5;
    const topY = -h * 0.45;
    const botY = h * 0.5;
    const lipFlare = Math.max(4, w * 0.09);

    // Outer glass wall stroke
    ctx.beginPath();
    ctx.moveTo(-r, topY);
    ctx.lineTo(-r, botY - r);
    ctx.arc(0, botY - r, r, Math.PI, 0, true);
    ctx.lineTo(r, topY);

    if (wobbleAlert > 0.02) {
      ctx.strokeStyle = `rgba(255, 105, 135, ${0.45 + wobbleAlert * 0.5})`;
      ctx.lineWidth = 2.4;
    } else if (completed) {
      ctx.strokeStyle = 'rgba(255, 224, 122, 0.78)';
      ctx.lineWidth = 2.1;
    } else if (lift > 0.05) {
      ctx.strokeStyle = `rgba(210, 244, 255, ${0.58 + lift * 0.34})`;
      ctx.lineWidth = 2.1;
    } else {
      ctx.strokeStyle = 'rgba(195, 222, 255, 0.42)';
      ctx.lineWidth = 1.7;
    }
    ctx.stroke();

    // Left vertical curved glossy specular reflection strip
    ctx.save();
    const leftGloss = ctx.createLinearGradient(-r + 4, 0, -r + w * 0.24, 0);
    leftGloss.addColorStop(0, 'rgba(255, 255, 255, 0.04)');
    leftGloss.addColorStop(0.45, 'rgba(255, 255, 255, 0.38)');
    leftGloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = leftGloss;
    ctx.beginPath();
    ctx.roundRect(-r + w * 0.1, topY + 12, w * 0.14, h * 0.72, 6);
    ctx.fill();

    // Sharp thin white highlight needle on left glass wall
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-r + w * 0.14, topY + 16);
    ctx.lineTo(-r + w * 0.14, botY - r - 6);
    ctx.stroke();

    // Right subtle Fresnel rim glow
    ctx.strokeStyle = 'rgba(165, 220, 255, 0.26)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(r - w * 0.1, topY + 18);
    ctx.lineTo(r - w * 0.1, botY - r - 8);
    ctx.stroke();

    // Curved crystal bottom refraction glint
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, botY - r, r - 4.5, Math.PI * 0.62, Math.PI * 0.86);
    ctx.stroke();

    // Flared test-tube glass mouth rim (3D elliptical lip)
    const rimW = r + lipFlare;
    const rimH = Math.max(4.5, w * 0.088);
    const rimY = topY - 2;

    const rimGrad = ctx.createLinearGradient(-rimW, rimY, rimW, rimY);
    rimGrad.addColorStop(0, 'rgba(170, 210, 255, 0.45)');
    rimGrad.addColorStop(0.3, 'rgba(255, 255, 255, 0.85)');
    rimGrad.addColorStop(0.7, 'rgba(180, 215, 255, 0.52)');
    rimGrad.addColorStop(1, 'rgba(145, 185, 255, 0.38)');

    ctx.fillStyle = 'rgba(205, 232, 255, 0.16)';
    ctx.strokeStyle = completed ? 'rgba(255, 228, 130, 0.92)' : rimGrad;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(0, rimY, rimW, rimH, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rim specular crescent
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.ellipse(0, rimY, rimW - 2, rimH - 1.5, 0, Math.PI * 1.12, Math.PI * 1.62);
    ctx.stroke();

    ctx.restore();
  }

  private renderGoldenCork(ctx: CanvasRenderingContext2D, w: number, h: number, progress: number): void {
    const e = easeOutBack(progress);
    const dropOffset = (1 - e) * 38;
    const rimY = -h * 0.45 - 2;
    const cw = w * 0.74;
    const ch = Math.max(18, w * 0.34);

    ctx.save();
    ctx.translate(0, rimY - ch * 0.25 - dropOffset);

    // Sculpted tapered golden alchemical stopper
    const corkGrad = ctx.createLinearGradient(-cw * 0.5, 0, cw * 0.5, 0);
    corkGrad.addColorStop(0, '#a4640e');
    corkGrad.addColorStop(0.28, '#ffe98a');
    corkGrad.addColorStop(0.55, '#f5b82e');
    corkGrad.addColorStop(0.84, '#9b5908');
    corkGrad.addColorStop(1, '#d9951c');

    ctx.fillStyle = corkGrad;
    ctx.beginPath();
    ctx.moveTo(-cw * 0.54, -ch * 0.48);
    ctx.lineTo(cw * 0.54, -ch * 0.48);
    ctx.lineTo(cw * 0.42, ch * 0.56);
    ctx.lineTo(-cw * 0.42, ch * 0.56);
    ctx.closePath();
    ctx.fill();

    // Rounded golden crown cap
    ctx.fillStyle = '#fff3b8';
    ctx.beginPath();
    ctx.ellipse(0, -ch * 0.48, cw * 0.54, ch * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#ffdf78';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Subtle sparkle glint on crown
    const glint = 0.5 + 0.5 * Math.sin(this.simTime * 5);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.45 + glint * 0.45})`;
    ctx.beginPath();
    ctx.arc(-cw * 0.18, -ch * 0.48, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private renderPourStream(ctx: CanvasRenderingContext2D, p: ActivePourAnim): void {
    const srcVis = this.visuals[p.fromIdx];
    const dstVis = this.visuals[p.toIdx];
    if (!srcVis || !dstVis) return;

    const u = easeInOutCubic(clamp(p.t / p.pourDur, 0, 1));
    const pal = LIQUID_PALETTES[p.color];

    // Exact world coordinates of the tilted source vial spout rim
    const localSpoutX = p.dir * (srcVis.width * 0.48);
    const localSpoutY = -srcVis.height * 0.47;
    const cosA = Math.cos(srcVis.angle);
    const sinA = Math.sin(srcVis.angle);
    const spoutX = srcVis.x + cosA * localSpoutX - sinA * localSpoutY;
    const spoutY = srcVis.y + sinA * localSpoutX + cosA * localSpoutY;

    const fillNow = p.dstStartColors.length + p.count * u;
    const targetX = dstVis.baseX;
    const targetY = this.getLiquidSurfaceY(dstVis, fillNow);
    const ctrlX = lerp(spoutX, targetX, 0.72);
    const ctrlY = spoutY + Math.min(26, Math.max(8, (targetY - spoutY) * 0.14));

    // Taper stream thickness cleanly at start & end of pour
    const env = Math.sin(clamp(u, 0, 1) * Math.PI);
    const thickness = Math.max(3, (6.5 + Math.sin(this.simTime * 38) * 0.8) * Math.pow(env, 0.25));

    ctx.save();
    ctx.lineCap = 'round';

    // 1. Soft neon outer aura
    ctx.strokeStyle = pal.glow;
    ctx.lineWidth = thickness + 7;
    ctx.beginPath();
    ctx.moveTo(spoutX, spoutY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, targetX, targetY);
    ctx.stroke();

    // 2. Saturated liquid body
    ctx.strokeStyle = pal.core;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    ctx.moveTo(spoutX, spoutY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, targetX, targetY);
    ctx.stroke();

    // 3. Animated shimmering specular flow filament
    ctx.strokeStyle = pal.meniscus;
    ctx.lineWidth = Math.max(1.5, thickness * 0.34);
    ctx.setLineDash([12, 10]);
    ctx.lineDashOffset = -this.simTime * 220;
    ctx.beginPath();
    ctx.moveTo(spoutX, spoutY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, targetX, targetY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4. Impact foam highlight bead at target meniscus
    ctx.fillStyle = pal.meniscus;
    ctx.globalAlpha = 0.82;
    ctx.beginPath();
    ctx.ellipse(targetX, targetY, thickness * 1.15, thickness * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private renderParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = clamp(p.alpha, 0, 1);

      if (p.kind === 'droplet') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.4 * p.alpha;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // 4-point alchemy star sparkle
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        const r = p.size;
        const inner = r * 0.32;
        ctx.beginPath();
        for (let i = 0; i < 8; i += 1) {
          const rad = i % 2 === 0 ? r : inner;
          const a = (i * Math.PI) / 4;
          const sx = Math.cos(a) * rad;
          const sy = Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }
  }

  private renderFloatingTexts(ctx: CanvasRenderingContext2D): void {
    for (const f of this.floatingTexts) {
      const progress = f.life / f.maxLife;
      const alpha = progress < 0.15 ? progress / 0.15 : 1 - (progress - 0.15) / 0.85;
      const pop = progress < 0.2 ? easeOutBack(progress / 0.2) : 1;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.translate(f.x, f.y);
      ctx.scale(f.scale * pop, f.scale * pop);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.font = '800 18px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(7, 6, 22, 0.86)';
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, 0, 0);

      if (f.subtext) {
        ctx.font = '700 13px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.strokeText(f.subtext, 0, 20);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(f.subtext, 0, 20);
      }

      ctx.restore();
    }
  }

  private invalidateValidMoveCache(): void {
    this.cachedValidMoveKey = '';
    this.cachedValidMove = null;
  }

  private getSmartValidMove(): PourMove | null {
    if (this.phase !== 'playing') return null;
    const key = this.bottles.map((b) => b.join(',')).join('|');
    if (key !== this.cachedValidMoveKey) {
      this.cachedValidMoveKey = key;
      this.cachedValidMove = findBestValidMove(this.bottles);
    }
    return this.cachedValidMove;
  }

  public getHudSnapshot(): GameHudSnapshot {
    const completed = countCompletedBottles(this.bottles);
    const deadlocked =
      this.phase === 'playing' && !isPuzzleSolved(this.bottles) && !hasAnyLegalMove(this.bottles);
    return {
      phase: this.phase,
      score: this.score,
      bestScore: this.bestScore,
      level: this.level,
      moves: this.moves,
      completedBottles: completed,
      totalColors: this.totalColors,
      boosters: { ...this.boosters },
      canUndo: this.phase === 'playing' && !this.pausedByHost && this.boosters.undo > 0 && this.history.length > 0,
      canAddTube: this.phase === 'playing' && !this.pausedByHost && this.boosters.addTube > 0,
      canRestart:
        this.phase === 'playing' && !this.pausedByHost && (this.boosters.restart > 0 || deadlocked),
      isDeadlocked: deadlocked,
      pausedByHost: this.pausedByHost,
      layoutMode: this.layoutMode,
    };
  }

  public getDebugState(): GameDebugState {
    const rect = this.canvas.getBoundingClientRect();
    const bottles: DebugBottleInfo[] = this.bottles.map((colors, index) => {
      const vis = this.visuals[index];
      const cx = vis ? rect.left + vis.baseX : rect.left + this.width * 0.5;
      const cy = vis ? rect.top + vis.baseY : rect.top + this.height * 0.5;
      return {
        index,
        colors: [...colors],
        x: Math.round(cx),
        y: Math.round(cy),
      };
    });

    return {
      phase: this.phase,
      score: this.score,
      bestScore: this.bestScore,
      level: this.level,
      moves: this.moves,
      selectedBottle: this.selectedBottle,
      completedBottles: countCompletedBottles(this.bottles),
      totalColors: this.totalColors,
      boosters: {
        undo: this.boosters.undo,
        addTube: this.boosters.addTube,
      },
      bottles,
      validMove: this.getSmartValidMove(),
      pausedByHost: this.pausedByHost,
      layoutMode: this.layoutMode,
    };
  }

  private emitHud(): void {
    this.callbacks.onHudUpdate(this.getHudSnapshot());
  }
}
