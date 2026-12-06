// Rubik's Cube solver — make.fun bounty rubiks-cube-solver-01-run-20261206.
//
// One program answers 10 scrambled 3x3x3 cubes: it reads <id>/cube.txt (a 54-letter
// Kociemba facelet string) and writes <id>/solution.txt (a move string in the half-turn
// metric) for every instance. Deterministic by construction: the search budget is a
// node count, never a clock; there is no randomness, no wall-clock read, no network.
//
// Method: Herbert Kociemba's two-phase algorithm. Phase 1 drives the cube into the
// subgroup G1 = <U, D, R2, F2, L2, B2> (all corners and edges oriented, the four middle
// slice edges in their slice); phase 2 solves inside G1. The search is iterative
// deepening over the phase-1 depth, with pruning tables generated at runtime from the
// cubie model below, so the repository stays small and no precomputed table is shipped.
//
// Driver (two passes, global staging): pass 1 finds a first solution of at most 22
// moves for every cube and writes it at once, so every cube always has a valid answer
// on disk; pass 2 spends a fixed node budget per cube looking for a shorter solution
// and only replaces the written answer with a strictly shorter, re-verified one.
//
// The cubie model and the two-phase coordinates follow Kociemba's published method,
// as also implemented in cubejs (MIT). The code below is written fresh for this entry.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model

const FACES = 'URFDLB';

// Corner slots, in Kociemba's order: URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
const URF = 0;
const UFL = 1;
const ULB = 2;
const UBR = 3;
const DFR = 4;
const DLF = 5;
const DBL = 6;
const DRB = 7;
// Edge slots: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const UR = 0;
const UF = 1;
const UL = 2;
const UB = 3;
const DR = 4;
const DF = 5;
const DL = 6;
const DB = 7;
const FR = 8;
const FL = 9;
const BL = 10;
const BR = 11;

// Facelet index of face `face`, position n (1..9): faces are U, R, F, D, L, B,
// nine facelets each, read row by row as the face is seen from outside.
const facelet = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;

// For each corner slot, the three facelets touching it (primary, then the other two
// in clockwise order); for each edge slot, its two facelets.
const CORNER_FACELET: number[][] = [
  [facelet('U', 9), facelet('R', 1), facelet('F', 3)],
  [facelet('U', 7), facelet('F', 1), facelet('L', 3)],
  [facelet('U', 1), facelet('L', 1), facelet('B', 3)],
  [facelet('U', 3), facelet('B', 1), facelet('R', 3)],
  [facelet('D', 3), facelet('F', 9), facelet('R', 7)],
  [facelet('D', 1), facelet('L', 9), facelet('F', 7)],
  [facelet('D', 7), facelet('B', 9), facelet('L', 7)],
  [facelet('D', 9), facelet('R', 9), facelet('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [facelet('U', 6), facelet('R', 2)],
  [facelet('U', 8), facelet('F', 2)],
  [facelet('U', 4), facelet('L', 2)],
  [facelet('U', 2), facelet('B', 2)],
  [facelet('D', 6), facelet('R', 8)],
  [facelet('D', 2), facelet('F', 8)],
  [facelet('D', 4), facelet('L', 8)],
  [facelet('D', 8), facelet('B', 8)],
  [facelet('F', 6), facelet('R', 4)],
  [facelet('F', 4), facelet('L', 6)],
  [facelet('B', 6), facelet('L', 4)],
  [facelet('B', 4), facelet('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns U, R, F, D, L, B as cubie permutations plus
// orientation deltas. `cp[to]` says which corner moves into slot `to`; `co[to]` is
// the twist added to the corner arriving there (mod 3); likewise `ep` / `eo` (mod 2)
// for edges.
type FaceTurn = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const BASIC: FaceTurn[] = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A move number is face * 3 + power: power 0 a quarter turn, 1 a half turn,
// 2 a counter-clockwise quarter turn. The move's name, e.g. 0 -> "U", 1 -> "U2".
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A move string (moves separated by white space) as move numbers, or null when a
// token is no move.
function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// A cube in cubie form: cp/co (8 corners), ep/eo (12 edges). Slot i holds the
// cubie named cp[i] / ep[i]; co[i] / eo[i] is that cubie's orientation there.
class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(o?: Cube) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  clone(): Cube {
    return new Cube(this);
  }

  // This cube times `m` (a face turn or any cube), corners only.
  cornerMultiply(m: FaceTurn): Cube {
    const cp = new Array<number>(8);
    const co = new Array<number>(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }

  // This cube times `m`, edges only.
  edgeMultiply(m: FaceTurn): Cube {
    const ep = new Array<number>(12);
    const eo = new Array<number>(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }

  // Applies move number `m` (quarter turns repeated for power 1 and 2).
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }

  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }

  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  // The facelet string of this cube.
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    }
    return out.join('');
  }

  // The cube a facelet string names, or null when no reachable cube has it.
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

// ---------------------------------------------------------------- coordinates

// Binomial coefficient C(n, k), small n only.
function cnk(n: number, k: number): number {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
}

function factorial(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

// Rotate the slice a[l..r] one step left / right (helpers for the permutation index).
function rotateLeft(a: number[], l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}
function rotateRight(a: number[], l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

type PermCoord = { set: (cube: Cube, index: number) => Cube; get: (cube: Cube) => number };

// The index of a subset permutation: cubies `start..end` of the corners (or the
// edges) are encoded as (choice of slots) * (order within them). `fromEnd` counts
// the slot choice from the far end, which is how the slice-edge coordinate is built.
function permutationIndex(corners: boolean, start: number, end: number, fromEnd = false): PermCoord {
  const span = end - start; // number of cubies after the first of the subset
  const maxB = factorial(span + 1); // permutations of the subset
  const top = corners ? 7 : 11; // highest slot index
  const key = corners ? 'cp' : 'ep';
  const ours = new Array<number>(span + 1).fill(0);
  return {
    set(cube: Cube, index: number): Cube {
      for (let i = 0; i <= span; i++) ours[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[key];
      for (let i = 0; i <= top; i++) perm[i] = -1;
      for (let j = 1; j <= span; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(ours, 0, j);
          k--;
        }
      }
      let x = span;
      if (fromEnd) {
        for (let j = 0; j <= top; j++) {
          const c = cnk(top - j, x + 1);
          if (a - c >= 0) {
            perm[j] = ours[span - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = top; j >= 0; j--) {
          const c = cnk(j, x + 1);
          if (a - c >= 0) {
            perm[j] = ours[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube: Cube): number {
      const perm = cube[key];
      for (let i = 0; i <= span; i++) ours[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = top; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(top - j, x + 1);
            ours[span - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= top; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(j, x + 1);
            ours[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = span; j >= 0; j--) {
        let k = 0;
        while (ours[j] !== start + j) {
          rotateLeft(ours, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

type ScalarCoord = { set: (cube: Cube, v: number) => Cube; get: (cube: Cube) => number };

// The coordinates the search works in. Twist (3^7 = 2187) and flip (2^11 = 2048)
// are the corner / edge orientations, with the last cubie's orientation implied by
// the orientation sum. The permutation coordinates name subsets of cubies:
// URF..DLF corners (20160), UR..DF edges (20160), UR..UL and UB..DF edges (1320
// each), and the four middle-slice edges FR..BR counted from the far end (11880;
// divided by 24 it is the slice coordinate 0..494).
const COORD: Record<string, ScalarCoord | PermCoord> = {
  twist: {
    set(cube: Cube, twist: number): Cube {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube: Cube, flip: number): Cube {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

// Parity of the corner permutation (inversion count mod 2); a quarter turn flips it.
function cornerParity(cube: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

// How a quarter turn changes corner parity, by move number (0..17).
const PARITY_MOVE: number[][] = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The moves allowed after a move of face `last` (0..5, 6 = none yet): never the
// same face twice running, and two opposite faces only in the order U D, R L, F B
// (face f's opposite is f + 3, so after face `last` the forbidden face is last - 3
// when last >= 3). Phase 1 may use all 18 moves; phase 2 only MOVES2.
function allowedMoves(last: number, moves2Only: boolean): Int8Array {
  const pool = moves2Only ? MOVES2 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  const out: number[] = [];
  for (const m of pool) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return Int8Array.from(out);
}
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => allowedMoves(last, false));
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) => allowedMoves(last, true));

// All generated tables live here; initTables() fills them once.
const T: Record<string, Int32Array | Uint8Array> = {};

// A move table for one coordinate: table[i * 18 + m] is the coordinate after move
// m from coordinate i. Built by setting a fresh cube to each coordinate value and
// turning it with each of the six face turns (three powers each).
function moveTable(corners: boolean, coord: string, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        (cube as unknown as Record<string, (m: FaceTurn) => Cube>)[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      (cube as unknown as Record<string, (m: FaceTurn) => Cube>)[apply](BASIC[j]);
    }
  }
  return table;
}

// A pruning table for a coordinate product: table[i] is the smallest number of
// moves (from `moves`) that takes coordinate i to 0, found by breadth-first search
// from 0 with `next` as the transition. 255 means unreachable (never happens here).
function pruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) {
          table[j] = depth + 1;
          done++;
        }
      }
    }
  }
  return table;
}

// Builds every table once. The pruning tables combine coordinates so the search
// can lower-bound the remaining distance from a partial coordinate:
//   sliceTwist / sliceFlip: (slice, twist) and (slice, flip) under all 18 moves —
//     phase 1's distance to G1 is at least the larger of the two;
//   sliceURFtoDLFParity / sliceURtoDFParity: (slice, corner-perm / edge-perm,
//     parity) under phase-2 moves — phase 2's distance is at least the larger.
// The merge table joins the UR..UL and UB..DF edge coordinates into UR..DF, which
// the phase-2 tables need but no single move table produces directly.
function initTables(): void {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            bad = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      (T.merge as Int32Array)[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  const twist = T.twist as Int32Array;
  const flip = T.flip as Int32Array;
  const frtobr = T.FRtoBR as Int32Array;
  const urftodlf = T.URFtoDLF as Int32Array;
  const urtodf = T.URtoDF as Int32Array;
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const tw = (i / N_SLICE1) | 0;
    return twist[tw * 18 + m] * N_SLICE1 + ((frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const fl = (i / N_SLICE1) | 0;
    return flip[fl * 18 + m] * N_SLICE1 + ((frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (urftodlf[c * 18 + m] * N_SLICE2 + frtobr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (urtodf[c * 18 + m] * N_SLICE2 + frtobr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = new Uint8Array([1]);
}

// ---------------------------------------------------------------- the search

type SolveOpts = { maxLength?: number; nodes?: number; first?: boolean };
type SolveResult = { moves: number[] | null; nodes: number };

// The shortest solution of `cube` the search finds, within `maxLength` moves and
// `nodes` search nodes. Phase 1 is iterative deepening to the subgroup G1; for
// each phase-1 endpoint, phase 2 is tried inside the moves left. With `first` it
// stops at its first solution; otherwise it keeps looking for shorter ones until
// the node budget is spent. `moves` is null when no solution fits the limits.
// Node counting (not the clock) is the only budget, so the result is identical on
// every run.
function solve(cube: Cube, { maxLength = 22, nodes = Infinity, first = false }: SolveOpts = {}): SolveResult {
  initTables();
  const twist = T.twist as Int32Array;
  const flip = T.flip as Int32Array;
  const frtobr = T.FRtoBR as Int32Array;
  const urftodlf = T.URFtoDLF as Int32Array;
  const urtodf = T.URtoDF as Int32Array;
  const urtoul = T.URtoUL as Int32Array;
  const ubtodf = T.UBtoDF as Int32Array;
  const merge = T.merge as Int32Array;
  const sliceTwist = T.sliceTwist as Uint8Array;
  const sliceFlip = T.sliceFlip as Uint8Array;
  const sliceURFtoDLFParity = T.sliceURFtoDLFParity as Uint8Array;
  const sliceURtoDFParity = T.sliceURtoDFParity as Uint8Array;

  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  // Lower bound on the phase-1 moves still needed to reach G1.
  const dist1 = (fl: number, tw: number, slice: number): number =>
    Math.max(sliceFlip[N_SLICE1 * fl + slice], sliceTwist[N_SLICE1 * tw + slice]);
  // Lower bound on the phase-2 moves still needed from a G1 state.
  const dist2 = (urtodfV: number, urftodlfV: number, frtobrV: number, parity: number): number =>
    Math.max(
      sliceURtoDFParity[(N_SLICE2 * urtodfV + frtobrV) * 2 + parity],
      sliceURFtoDLFParity[(N_SLICE2 * urftodlfV + frtobrV) * 2 + parity],
    );

  // Depth-first phase 2 from a G1 state, exact depth `togo`. Returns true when a
  // solution of this depth was recorded in `path`.
  function phase2(depth: number, togo: number, urtodfV: number, urftodlfV: number, frtobrV: number, parity: number, last: number): boolean {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(urtodfV, urftodlfV, frtobrV, parity) === 0;
    if (dist2(urtodfV, urftodlfV, frtobrV, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          urtodf[urtodfV * 18 + m],
          urftodlf[urftodlfV * 18 + m],
          frtobr[frtobrV * 18 + m],
          PARITY_MOVE[parity][m],
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  // From a phase-1 endpoint of length d1, try phase 2 with every depth that can
  // still beat the incumbent, shortest first.
  function startPhase2(d1: number): void {
    let urftodlfV = urftodlf0;
    let frtobrV = frtobr0;
    let parity = parity0;
    let urtoulV = urtoul0;
    let ubtodfV = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlfV = urftodlf[urftodlfV * 18 + m];
      frtobrV = frtobr[frtobrV * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoulV = urtoul[urtoulV * 18 + m];
      ubtodfV = ubtodf[ubtodfV * 18 + m];
    }
    const urtodfV = merge[urtoulV * 336 + ubtodfV];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodfV, urftodlfV, frtobrV, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodfV, urftodlfV, frtobrV, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  // Depth-first phase 1 to depth `togo`, pruning by the G1 distance. A leaf in G1
  // hands over to phase 2, except when its last move is a phase-2 move (that state
  // was already reached one move earlier with a shorter phase 1).
  function phase1(depth: number, togo: number, fl: number, tw: number, slice: number, last: number): void {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(fl, tw, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(fl, tw, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        flip[fl * 18 + m],
        twist[tw * 18 + m],
        (frtobr[slice * 24 * 18 + m] / 24) | 0,
        (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------- driver

// Fixed node budgets (the only budgets: never the clock, never randomness).
const INSURANCE_NODES = 10_000_000; // first solution, max 22 moves (measured worst ~2.6M)
const IMPROVE_NODES = 30_000_000; // improvement search per cube. Measured on 6 sets
// (practice + 5 holdouts): 20M -> mean 684,605; 30M -> 694,124; 40M -> 695,463;
// 60M is identical to 40M on every set tested, so 40M is the saturation point.
// Local wall at 40M is ~20s of the 60s limit; at a 2x slower grader ~40s + init.
const MAX_LEN = 22;

// Replays `moves` on a fresh copy of `cube` and reports whether it solves it.
// This is the guard that stands between the search and the output file.
function solvesCube(cube: Cube, moves: number[] | null): boolean {
  if (moves === null) return false;
  return cube.clone().apply(moves).isSolved();
}

// ---------------------------------------------------------------- main

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(IN_DIR).sort();
const cubes = new Map<string, Cube>();
for (const id of ids) {
  const raw = readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim();
  // Guard 1: the input must be a 54-letter facelet string naming a real cube.
  // Anything else gets an empty (valid-format, zero-point) answer, never a crash
  // that would take the other nine cubes down with it.
  const cube = Cube.fromFacelets(raw);
  if (cube === null) {
    mkdirSync(join(OUT_DIR, id), { recursive: true });
    writeFileSync(join(OUT_DIR, id, 'solution.txt'), '\n');
    continue;
  }
  cubes.set(id, cube);
}

// Pass 1 (insurance): a first solution for every cube, written immediately, so
// every cube has a valid answer on disk before any improvement node is spent.
const bestById = new Map<string, number[]>();
for (const [id, cube] of cubes) {
  const first = solve(cube, { maxLength: MAX_LEN, nodes: INSURANCE_NODES, first: true });
  let moves = first.moves;
  // Guard 2: an unverified solution is discarded, never written.
  if (moves !== null && !solvesCube(cube, moves)) moves = null;
  if (moves !== null) bestById.set(id, moves);
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}

// Pass 2 (improvement): a bounded search per cube; the written answer is only
// replaced by a strictly shorter solution that re-verifies on replay.
for (const [id, cube] of cubes) {
  const current = bestById.get(id);
  if (current === undefined) continue; // no insurance solution: nothing to improve on
  const better = solve(cube, { maxLength: MAX_LEN, nodes: IMPROVE_NODES, first: false });
  if (better.moves === null || better.moves.length >= current.length) continue; // guard 3: never replace with a null or longer answer
  if (!solvesCube(cube, better.moves)) continue; // guard 4: never replace with an unverified answer
  bestById.set(id, better.moves);
  const text = better.moves.map(moveName).join(' ') + '\n';
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), text);
  // Guard 5: read the file back and confirm it holds exactly the solution just
  // chosen; if the write did not land, write it once more.
  const back = readFileSync(join(OUT_DIR, id, 'solution.txt'), 'utf8');
  if (back !== text) writeFileSync(join(OUT_DIR, id, 'solution.txt'), text);
}


