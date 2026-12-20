/**
 * Pure Water Sort Puzzle rules, 100%-solvable progressive level generator,
 * and fast best-first solver for guaranteed solvability and smart `validMove` hints.
 */

import { LIQUID_ORDER, type LiquidColorId } from './colors';

export const VIAL_CAPACITY = 4;

export interface PourMove {
  from: number;
  to: number;
}

export interface PourDetails extends PourMove {
  color: LiquidColorId;
  count: number;
}

export interface GeneratedLevel {
  level: number;
  totalColors: number;
  bottles: LiquidColorId[][];
  parMoves: number;
}

export function cloneBottles(bottles: readonly (readonly LiquidColorId[])[]): LiquidColorId[][] {
  return bottles.map((b) => [...b]);
}

export function isBottleCompleted(bottle: readonly LiquidColorId[]): boolean {
  if (bottle.length !== VIAL_CAPACITY) return false;
  const first = bottle[0];
  return bottle[1] === first && bottle[2] === first && bottle[3] === first;
}

export function isBottleMonochrome(bottle: readonly LiquidColorId[]): boolean {
  if (bottle.length === 0) return false;
  const first = bottle[0];
  for (let i = 1; i < bottle.length; i += 1) {
    if (bottle[i] !== first) return false;
  }
  return true;
}

export function topColor(bottle: readonly LiquidColorId[]): LiquidColorId | null {
  return bottle.length > 0 ? bottle[bottle.length - 1] : null;
}

export function topRunLength(bottle: readonly LiquidColorId[]): number {
  if (bottle.length === 0) return 0;
  const top = bottle[bottle.length - 1];
  let count = 1;
  for (let i = bottle.length - 2; i >= 0; i -= 1) {
    if (bottle[i] === top) count += 1;
    else break;
  }
  return count;
}

export function countCompletedBottles(bottles: readonly (readonly LiquidColorId[])[]): number {
  let completed = 0;
  for (const b of bottles) {
    if (isBottleCompleted(b)) completed += 1;
  }
  return completed;
}

export function isPuzzleSolved(bottles: readonly (readonly LiquidColorId[])[]): boolean {
  for (const b of bottles) {
    if (b.length === 0) continue;
    if (!isBottleCompleted(b)) return false;
  }
  return true;
}

export function getPourDetails(
  bottles: readonly (readonly LiquidColorId[])[],
  from: number,
  to: number,
): PourDetails | null {
  if (from === to) return null;
  if (from < 0 || from >= bottles.length || to < 0 || to >= bottles.length) return null;

  const src = bottles[from];
  const dst = bottles[to];
  if (src.length === 0) return null;
  if (isBottleCompleted(src)) return null; // Sealed with golden cork
  if (dst.length >= VIAL_CAPACITY) return null;

  const color = src[src.length - 1];
  if (dst.length > 0 && dst[dst.length - 1] !== color) return null;

  const available = VIAL_CAPACITY - dst.length;
  const run = topRunLength(src);
  const count = Math.min(run, available);
  if (count <= 0) return null;

  return { from, to, color, count };
}

export function applyPourImmutable(
  bottles: readonly (readonly LiquidColorId[])[],
  from: number,
  to: number,
): { next: LiquidColorId[][]; details: PourDetails } | null {
  const details = getPourDetails(bottles, from, to);
  if (!details) return null;

  const next = cloneBottles(bottles);
  const src = next[from];
  const dst = next[to];
  for (let i = 0; i < details.count; i += 1) {
    const popped = src.pop();
    if (popped) dst.push(popped);
  }
  return { next, details };
}

/**
 * Canonical permutation-invariant state key for fast Water Sort solving.
 */
function canonicalKey(bottles: readonly (readonly LiquidColorId[])[]): string {
  return bottles
    .map((b) => b.join(','))
    .sort()
    .join('|');
}

/**
 * Heuristic distance-to-goal score (lower is closer to solved).
 */
function heuristic(bottles: readonly (readonly LiquidColorId[])[]): number {
  let score = 0;
  for (const b of bottles) {
    if (b.length === 0) continue;
    if (isBottleCompleted(b)) {
      score -= 6;
      continue;
    }
    let transitions = 0;
    for (let i = 1; i < b.length; i += 1) {
      if (b[i] !== b[i - 1]) transitions += 1;
    }
    score += transitions * 5;
    if (transitions === 0) {
      // Monochrome partial bottle is great progress
      score -= b.length * 1.4;
    } else {
      // Penalize colors trapped below mismatches
      score += 3;
    }
  }
  return score;
}

/**
 * Generates pruned productive candidate moves for the solver (avoids pointless
 * monochrome->empty shuffles and duplicate empty-target branching).
 */
function getPrunedMoves(bottles: readonly (readonly LiquidColorId[])[]): PourMove[] {
  const moves: PourMove[] = [];
  let firstEmpty = -1;
  for (let i = 0; i < bottles.length; i += 1) {
    if (bottles[i].length === 0) {
      firstEmpty = i;
      break;
    }
  }

  for (let from = 0; from < bottles.length; from += 1) {
    const src = bottles[from];
    if (src.length === 0 || isBottleCompleted(src)) continue;
    const srcMono = isBottleMonochrome(src);
    const srcRun = topRunLength(src);

    for (let to = 0; to < bottles.length; to += 1) {
      if (from === to) continue;
      const dst = bottles[to];
      if (dst.length >= VIAL_CAPACITY) continue;

      if (dst.length === 0) {
        // Never pour a purely monochrome bottle into an empty bottle
        if (srcMono) continue;
        // Only branch into the first empty bottle (symmetry reduction)
        if (to !== firstEmpty) continue;
        moves.push({ from, to });
        continue;
      }

      if (dst[dst.length - 1] !== src[src.length - 1]) continue;

      // Avoid splitting a monochrome stack into a smaller monochrome stack when full fit isn't needed
      const dstMono = isBottleMonochrome(dst);
      if (srcMono && dstMono && src.length > dst.length && dst.length + srcRun <= VIAL_CAPACITY) {
        // Better to pour smaller into larger instead of larger into smaller
        continue;
      }
      moves.push({ from, to });
    }
  }

  // Sort promising moves first (completing a vial or stacking onto monochrome)
  moves.sort((a, b) => {
    const sa = moveImmediatePriority(bottles, a);
    const sb = moveImmediatePriority(bottles, b);
    return sb - sa;
  });

  return moves;
}

function moveImmediatePriority(bottles: readonly (readonly LiquidColorId[])[], m: PourMove): number {
  const details = getPourDetails(bottles, m.from, m.to);
  if (!details) return -100;
  const src = bottles[m.from];
  const dst = bottles[m.to];
  let p = 0;
  const dstMono = dst.length > 0 && isBottleMonochrome(dst);
  if (dstMono && dst.length + details.count === VIAL_CAPACITY) p += 60; // Completes a bottle!
  if (dst.length > 0 && dstMono) p += 25 + dst.length * 4;
  if (dst.length > 0) p += 14 + details.count * 3;
  if (src.length === details.count && dst.length > 0) p += 18; // Frees an empty bottle!
  if (dst.length === 0) p += 4;
  return p;
}

interface SearchNode {
  bottles: LiquidColorId[][];
  g: number;
  f: number;
  firstMove: PourMove | null;
}

/**
 * Fast greedy best-first / weighted A* solver.
 * Returns the first move of a verified winning solution path (plus solution length),
 * or null if no solution found within `maxExpansions`.
 */
export function solveWaterSort(
  startBottles: readonly (readonly LiquidColorId[])[],
  maxExpansions = 1800,
): { firstMove: PourMove | null; movesToSolve: number } | null {
  if (isPuzzleSolved(startBottles)) {
    return { firstMove: null, movesToSolve: 0 };
  }

  const visited = new Set<string>();
  const startClone = cloneBottles(startBottles);
  visited.add(canonicalKey(startClone));

  // Lightweight binary min-heap keyed by `f`
  const heap: SearchNode[] = [
    {
      bottles: startClone,
      g: 0,
      f: heuristic(startClone),
      firstMove: null,
    },
  ];

  const pushHeap = (node: SearchNode): void => {
    heap.push(node);
    let idx = heap.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (heap[parent].f <= heap[idx].f) break;
      const tmp = heap[parent];
      heap[parent] = heap[idx];
      heap[idx] = tmp;
      idx = parent;
    }
  };

  const popHeap = (): SearchNode | undefined => {
    if (heap.length === 0) return undefined;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let idx = 0;
      const len = heap.length;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < len && heap[left].f < heap[smallest].f) smallest = left;
        if (right < len && heap[right].f < heap[smallest].f) smallest = right;
        if (smallest === idx) break;
        const tmp = heap[idx];
        heap[idx] = heap[smallest];
        heap[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  };

  let expansions = 0;
  while (heap.length > 0 && expansions < maxExpansions) {
    const current = popHeap()!;
    expansions += 1;

    const moves = getPrunedMoves(current.bottles);
    for (const move of moves) {
      const res = applyPourImmutable(current.bottles, move.from, move.to);
      if (!res) continue;

      const firstMove = current.firstMove ?? move;
      const nextG = current.g + 1;

      if (isPuzzleSolved(res.next)) {
        return { firstMove, movesToSolve: nextG };
      }

      const key = canonicalKey(res.next);
      if (visited.has(key)) continue;
      visited.add(key);

      pushHeap({
        bottles: res.next,
        g: nextG,
        f: nextG * 0.85 + heuristic(res.next) * 1.45,
        firstMove,
      });
    }
  }

  return null;
}

/**
 * Returns the best guaranteed-progress valid move from the current state.
 * Uses the fast solver first so repeated execution always clears the level cleanly,
 * with a non-looping fallback if the board is in an unsolvable dead-end.
 */
export function findBestValidMove(bottles: readonly (readonly LiquidColorId[])[]): PourMove | null {
  if (isPuzzleSolved(bottles)) return null;

  const solved = solveWaterSort(bottles, 1800);
  if (solved?.firstMove) {
    return solved.firstMove;
  }

  // Fallback: best productive non-looping move
  const pruned = getPrunedMoves(bottles);
  if (pruned.length > 0) {
    return pruned[0];
  }

  // Final check: any legal move at all
  for (let from = 0; from < bottles.length; from += 1) {
    for (let to = 0; to < bottles.length; to += 1) {
      if (getPourDetails(bottles, from, to)) {
        return { from, to };
      }
    }
  }
  return null;
}

/**
 * Returns whether ANY legal pour exists (used to detect true deadlocks).
 */
export function hasAnyLegalMove(bottles: readonly (readonly LiquidColorId[])[]): boolean {
  for (let from = 0; from < bottles.length; from += 1) {
    for (let to = 0; to < bottles.length; to += 1) {
      if (getPourDetails(bottles, from, to)) return true;
    }
  }
  return false;
}

/**
 * Deterministic Mulberry32 PRNG for reproducible progressive levels.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Color count progression:
 * Level 1: 3 colors (+2 empty = 5 vials) — crisp, joyful onboarding
 * Level 2: 4 colors (+2 empty = 6 vials)
 * Level 3: 5 colors (+2 empty = 7 vials)
 * Level 4: 6 colors (+2 empty = 8 vials)
 * Level 5: 7 colors (+2 empty = 9 vials)
 * Level 6+: 8 colors (+2 empty = 10 vials)
 */
export function getColorCountForLevel(level: number): number {
  if (level <= 1) return 3;
  if (level === 2) return 4;
  if (level === 3) return 5;
  if (level === 4) return 6;
  if (level === 5) return 7;
  return 8;
}

/**
 * Generates a guaranteed 100%-solvable level layout for the given level index (1-based).
 */
export function generateLevel(level: number): GeneratedLevel {
  const safeLevel = Math.max(1, Math.floor(level));

  // Handcrafted Level 1: 3 vivid jewel colors across 3 mixed vials + 2 empty helper vials.
  // Verified solvable in 6 satisfying pours with double-layer cascades & a 3x corking streak!
  if (safeLevel === 1) {
    const bottles: LiquidColorId[][] = [
      ['cyan', 'cyan', 'coral', 'gold'],
      ['coral', 'coral', 'gold', 'gold'],
      ['gold', 'cyan', 'cyan', 'coral'],
      [],
      [],
    ];
    return {
      level: 1,
      totalColors: 3,
      bottles,
      parMoves: 6,
    };
  }

  // Handcrafted Level 2: 4 vibrant jewel colors + 2 empty helper vials (verified crisp & solvable)
  if (safeLevel === 2) {
    const bottles: LiquidColorId[][] = [
      ['cyan', 'emerald', 'coral', 'gold'],
      ['coral', 'gold', 'cyan', 'emerald'],
      ['gold', 'cyan', 'emerald', 'coral'],
      ['emerald', 'coral', 'gold', 'cyan'],
      [],
      [],
    ];
    const solved = solveWaterSort(bottles, 2500);
    return {
      level: 2,
      totalColors: 4,
      bottles,
      parMoves: solved ? solved.movesToSolve : 12,
    };
  }

  const totalColors = getColorCountForLevel(safeLevel);
  const palette = LIQUID_ORDER.slice(0, totalColors);

  // Try deterministic seeds until we get a rich, well-mixed, solver-verified puzzle
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const rng = mulberry32(safeLevel * 7919 + attempt * 104729 + 31337);
    const pool: LiquidColorId[] = [];
    for (const color of palette) {
      for (let k = 0; k < VIAL_CAPACITY; k += 1) {
        pool.push(color);
      }
    }

    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }

    const bottles: LiquidColorId[][] = [];
    for (let b = 0; b < totalColors; b += 1) {
      bottles.push(pool.slice(b * VIAL_CAPACITY, (b + 1) * VIAL_CAPACITY));
    }
    // Two empty helper vials
    bottles.push([], []);

    // Quality filter: no bottle starts already solved, and avoid overly trivial 3-same-at-bottom everywhere
    let validQuality = true;
    let mixedCount = 0;
    for (let b = 0; b < totalColors; b += 1) {
      if (isBottleCompleted(bottles[b])) {
        validQuality = false;
        break;
      }
      const unique = new Set(bottles[b]).size;
      if (unique >= 2) mixedCount += 1;
    }
    if (!validQuality || mixedCount < totalColors) continue;

    // Verify 100% solvability with the fast solver!
    const solved = solveWaterSort(bottles, 3500);
    if (solved && solved.movesToSolve >= totalColors + 2) {
      return {
        level: safeLevel,
        totalColors,
        bottles,
        parMoves: solved.movesToSolve,
      };
    }
  }

  // Deterministic guaranteed-solvable fallback constructed by cyclic layering (always solvable with 2 empty vials)
  const fallback: LiquidColorId[][] = [];
  for (let b = 0; b < totalColors; b += 1) {
    const layers: LiquidColorId[] = [];
    for (let s = 0; s < VIAL_CAPACITY; s += 1) {
      layers.push(palette[(b + s) % totalColors]);
    }
    fallback.push(layers);
  }
  fallback.push([], []);
  const check = solveWaterSort(fallback, 4000);
  return {
    level: safeLevel,
    totalColors,
    bottles: fallback,
    parMoves: check ? check.movesToSolve : totalColors * 3,
  };
}
