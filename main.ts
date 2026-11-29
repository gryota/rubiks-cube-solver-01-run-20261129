// Rubik's Cube solver — Kociemba two-phase algorithm, implemented from scratch.
//
// One program answers a set of 10 scrambled cubes (cube.txt, 54-letter facelet
// string) with short move strings (half-turn metric). Strategy: iterative
// two-phase search under a fixed node budget (never the wall clock, so two runs
// agree byte for byte), over several deterministic views of each cube (the
// cube itself, its inverse, and two whole-cube rotations that change which pair
// of faces is the two-phase U/D axis), always keeping the shortest solution
// found. Move tables and pruning tables are computed at start-up by BFS, so
// the repository ships code only.
//
// Run: node main.ts  (reads $MAKEFUN_INPUT_DIR or /input, writes
// $MAKEFUN_OUTPUT_DIR or /output). Node 22, standard library only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FACES = 'URFDLB';

// ---------------------------------------------------------------------------
// Cubie model. A cube is cp/co (8 corners) and ep/eo (12 edges).
// Corners: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edges:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A move m is face*3 + power (0 = clockwise quarter, 1 = half, 2 = counter).
// Applying a move table T to a cube: newCp[i] = cp[T.cp[i]],
// newCo[i] = (co[T.cp[i]] + T.co[i]) % 3 (edges likewise mod 2).
// The six quarter-turn tables below are Kociemba's standard data.
// ---------------------------------------------------------------------------

const CPB = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const COB = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EPB = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EOB = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

/** Compose two cubie moves: apply a, then b. */
function compose(a, b) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = a.cp[b.cp[i]];
    co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = a.ep[b.ep[i]];
    eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}

const BASE = CPB.map((cp, f) => ({ cp, co: COB[f], ep: EPB[f], eo: EOB[f] }));
const IDENTITY = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };

/** The 18 moves: index face*3 + power. */
export const MOVES18 = [];
for (let f = 0; f < 6; f++) {
  let acc = IDENTITY;
  for (let p = 0; p < 3; p++) {
    acc = compose(acc, BASE[f]);
    MOVES18.push(acc);
  }
}
/** Inverse of move m. */
export const INV = [];
for (let m = 0; m < 18; m++) INV.push((m - (m % 3)) + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1));
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export const faceOf = (m) => (m / 3) | 0;
const oppFace = (f) => (f < 3 ? f + 3 : f - 3);

/** Apply move m to cubie arrays, allocation-free: the result is written into
 * one of two scratch buffer sets and the references swap. Undo is the same
 * operation with the inverse move (it recomputes the old state). */
const _BUF = [
  { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) },
  { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) },
];
let _cur = 0;
function applyCubie(c, m) {
  const t = MOVES18[m];
  const nxt = _BUF[1 - _cur];
  for (let i = 0; i < 8; i++) {
    nxt.cp[i] = c.cp[t.cp[i]];
    nxt.co[i] = (c.co[t.cp[i]] + t.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    nxt.ep[i] = c.ep[t.ep[i]];
    nxt.eo[i] = (c.eo[t.ep[i]] + t.eo[i]) % 2;
  }
  c.cp = nxt.cp;
  c.co = nxt.co;
  c.ep = nxt.ep;
  c.eo = nxt.eo;
  _cur = 1 - _cur;
}

export function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

export function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

export function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

/** Inverse cube: the moves that undo c, as a cube. */
export function invertCube(c) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[c.cp[i]] = i;
    co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[c.ep[i]] = i;
    eo[c.ep[i]] = c.eo[i];
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Facelets. Order U, R, F, D, L, B; nine facelets each, row by row as the face
// is seen from outside (U with F at the bottom of its picture, D with F at
// the top of its). Solved cube: U*9 R*9 F*9 D*9 L*9 B*9.
// ---------------------------------------------------------------------------

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The cube a 54-letter facelet string names, or null when it names none. */
export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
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
  const seenE = new Set();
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
  if (toFacelets(c) !== s) return null;
  return c;
}

/** The facelet string of a cubie cube. */
export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates. Phase 1: corner twist (3^7), edge flip (2^11), UD-slice
// positions of the four slice edges (C(12,4) = 495). Phase 2 (inside the
// subgroup H where twist/flip/slice are solved): corner permutation (8!),
// permutation of the eight U/D edges (8!), permutation of the four slice
// edges (4!). Each coordinate has a move table and a BFS pruning table.
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 12; k++) BINOM[n][k] = k === 0 ? 1 : k > n ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}

export function twistIdx(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
export function twistUnrank(v) {
  const co = new Array(8);
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = v % 3;
    s += co[i];
    v = (v / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}

export function flipIdx(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
export function flipUnrank(v) {
  const eo = new Array(12);
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = v % 2;
    s += eo[i];
    v = (v / 2) | 0;
  }
  eo[11] = s % 2;
  return eo;
}

/** Rank of the sorted positions of the four slice edges (ep values 8..11). */
export function sliceIdx(ep) {
  let v = 0;
  let r = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      v += BINOM[i][r + 1];
      r++;
    }
  }
  return v;
}
export function sliceUnrank(v) {
  const mask = new Array(12).fill(false);
  let rem = v;
  for (let r = 3; r >= 0; r--) {
    // largest p with C(p, r+1) <= rem
    let p = r;
    while (BINOM[p + 1][r + 1] <= rem) p++;
    rem -= BINOM[p][r + 1];
    mask[p] = true;
  }
  return mask;
}

/** Lehmer rank of a permutation of 0..n-1. */
function permIdx(a) {
  const n = a.length;
  let v = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    v += c * FACT[n - 1 - i];
  }
  return v;
}
function permUnrank(v, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (v / f) | 0;
    v -= c * f;
    a[i] = avail.splice(c, 1)[0];
  }
  return a;
}

export const cpIdx = (cp) => permIdx(cp);
export function ep8Idx(ep) {
  return permIdx([ep[0], ep[1], ep[2], ep[3], ep[4], ep[5], ep[6], ep[7]]);
}
export function slicePermIdx(ep) {
  return permIdx([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
}

/** Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (indices into MOVES18). */
export const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Move tables (built once at start-up).
let TW_MV; let FL_MV; let SL_MV; let CP_MV; let EP_MV; let SP_MV;
// Combined pruning tables (BFS depths from the solved coordinate pair).
// Phase 1: (twist, slice) and (flip, slice) — the exact distance to solve
// both coordinates at once, far tighter than the max of the separate tables.
// Phase 2: (corner perm, slice perm) and (edge perm, slice perm).
let SLTW_PR; let SLFL_PR; let CPSP_PR; let EPSP_PR;
let SL_SOLVED = 0;

/** BFS depths over a pair of coordinates (index a*sizeB + b). */
function bfsPair(sizeA, sizeB, moveA, moveB, nMoves, startA, startB) {
  const total = sizeA * sizeB;
  const pr = new Uint8Array(total).fill(255);
  const start = startA * sizeB + startB;
  pr[start] = 0;
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const v = queue[head++];
    const a = (v / sizeB) | 0;
    const b = v % sizeB;
    const d = pr[v] + 1;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const w = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (pr[w] === 255) {
        pr[w] = d;
        queue[tail++] = w;
      }
    }
  }
  return pr;
}

function buildTables() {
  TW_MV = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistUnrank(t);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES18[m];
      const co2 = new Array(8);
      for (let i = 0; i < 8; i++) co2[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      TW_MV[t * 18 + m] = twistIdx(co2);
    }
  }
  FL_MV = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = flipUnrank(f);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES18[m];
      const eo2 = new Array(12);
      for (let i = 0; i < 12; i++) eo2[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2;
      FL_MV[f * 18 + m] = flipIdx(eo2);
    }
  }
  SL_MV = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const mask = sliceUnrank(s);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES18[m];
      const mask2 = new Array(12);
      for (let i = 0; i < 12; i++) mask2[i] = mask[mv.ep[i]];
      let v = 0;
      let r = 0;
      for (let i = 0; i < 12; i++) if (mask2[i]) {
        v += BINOM[i][r + 1];
        r++;
      }
      SL_MV[s * 18 + m] = v;
    }
  }
  SL_SOLVED = sliceIdx(solvedCube().ep);
  CP_MV = new Uint16Array(40320 * 10);
  EP_MV = new Uint16Array(40320 * 10);
  SP_MV = new Uint16Array(24 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = permUnrank(c, 8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES18[P2[k]];
      const cp2 = new Array(8);
      for (let i = 0; i < 8; i++) cp2[i] = cp[mv.cp[i]];
      CP_MV[c * 10 + k] = permIdx(cp2);
    }
  }
  for (let e = 0; e < 40320; e++) {
    const e8 = permUnrank(e, 8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES18[P2[k]];
      const e2 = new Array(8);
      for (let i = 0; i < 8; i++) e2[i] = e8[mv.ep[i]];
      EP_MV[e * 10 + k] = permIdx(e2);
    }
  }
  for (let s = 0; s < 24; s++) {
    const sp = permUnrank(s, 4);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES18[P2[k]];
      const s2 = new Array(4);
      for (let i = 0; i < 4; i++) s2[i] = sp[mv.ep[8 + i] - 8];
      SP_MV[s * 10 + k] = permIdx(s2);
    }
  }
  SLTW_PR = bfsPair(2187, 495, TW_MV, SL_MV, 18, 0, SL_SOLVED);
  SLFL_PR = bfsPair(2048, 495, FL_MV, SL_MV, 18, 0, SL_SOLVED);
  CPSP_PR = bfsPair(40320, 24, CP_MV, SP_MV, 10, 0, 0);
  EPSP_PR = bfsPair(40320, 24, EP_MV, SP_MV, 10, 0, 0);
}

/** Test/debug accessors (unused by the driver). */
export function debugTables() {
  return { TW_MV, FL_MV, SL_MV, CP_MV, EP_MV, SP_MV, SLTW_PR, SLFL_PR, CPSP_PR, EPSP_PR, SL_SOLVED };
}
export function debugSearch(cube, maxTot, budget) {
  const sol = searchVariant(cube, maxTot, budget);
  return { sol, nodesUsed: nodes, aborted };
}
export function debugNodes() {
  return nodes;
}

// ---------------------------------------------------------------------------
// Search. Node-budgeted IDA* (never the clock, so runs are deterministic).
// Phase 1: reach the subgroup H (twist, flip, slice solved) at increasing
// depth; at each phase-1 leaf, phase 2 searches inside H with the ten moves
// U U2 U' D D2 D' R2 L2 F2 B2. Two moves on the same face never follow each
// other; two opposite faces appear only in increasing face order (they
// commute, so one order covers both).
// ---------------------------------------------------------------------------

let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let foundSol = false;
let depthDone = false;
let leavesSeen = 0;
let leafCap = 1000000000;
let maxTotal = 22;
let bestMoves = null;

/** Phase-1 distance bound: exact distance to solve (twist, slice) and (flip, slice) at once. */
const dist1 = (tw, fl, sl) => Math.max(SLTW_PR[tw * 495 + sl], SLFL_PR[fl * 495 + sl]);
/** Phase-2 distance bound: exact distance to solve (corner perm, slice perm) and (edge perm, slice perm) at once. */
const dist2 = (cp, ep8, sp) => Math.max(CPSP_PR[cp * 24 + sp], EPSP_PR[ep8 * 24 + sp]);
const IN_P2 = new Uint8Array(18);
for (const m of P2) IN_P2[m] = 1;

const W = { cp: [], co: [], ep: [], eo: [], tw: 0, fl: 0, sl: 0 };
const path1 = new Array(24);
const path2 = new Array(24);

function dfs2(cp, ep8, sp, depth, maxD, prevFace) {
  if (++nodes > nodeLimit) {
    aborted = true;
    return false;
  }
  const h = dist2(cp, ep8, sp);
  if (depth + h > maxD) return false;
  if (depth === maxD) return cp === 0 && ep8 === 0 && sp === 0;
  for (let k = 0; k < 10; k++) {
    const m = P2[k];
    const f = faceOf(m);
    if (f === prevFace) continue;
    if (oppFace(f) === prevFace && f < prevFace) continue;
    path2[depth] = m;
    if (dfs2(CP_MV[cp * 10 + k], EP_MV[ep8 * 10 + k], SP_MV[sp * 10 + k], depth + 1, maxD, f)) return true;
    if (aborted) return false;
  }
  return false;
}

function phase2(cp, ep8, sp, maxD, prevFace) {
  const lb = dist2(cp, ep8, sp);
  for (let d = lb; d <= maxD; d++) {
    if (dfs2(cp, ep8, sp, 0, d, prevFace)) return d;
    if (aborted) return -1;
  }
  return -1;
}

function dfs1(depth, maxD, prevFace) {
  if (++nodes > nodeLimit) {
    aborted = true;
    return;
  }
  if (aborted || depthDone || foundSol) return;
  const h = dist1(W.tw, W.fl, W.sl);
  if (depth + h > maxD) return;
  if (depth === maxD) {
    if (W.tw === 0 && W.fl === 0 && W.sl === SL_SOLVED) {
      leavesSeen++;
      // A phase-1 solution ending in a phase-2 move has a one-move-shorter
      // prefix that is a phase-1 solution too (already tried at a smaller
      // depth), so there is nothing new to find from it here.
      if (depth === 0 || !IN_P2[path1[depth - 1]]) {
        const cp = cpIdx(W.cp);
        const e8 = ep8Idx(W.ep);
        const sp = slicePermIdx(W.ep);
        const maxD2 = maxTotal - depth;
        if (dist2(cp, e8, sp) <= maxD2) {
          const d2 = phase2(cp, e8, sp, maxD2, prevFace);
          if (d2 >= 0) {
            bestMoves = path1.slice(0, depth).concat(path2.slice(0, d2));
            foundSol = true;
            return;
          }
        }
      }
      if (aborted) return;
      if (leavesSeen >= leafCap) depthDone = true;
    }
    return;
  }
  for (let m = 0; m < 18; m++) {
    const f = faceOf(m);
    if (f === prevFace) continue;
    if (oppFace(f) === prevFace && f < prevFace) continue;
    const otw = W.tw;
    const ofl = W.fl;
    const osl = W.sl;
    W.tw = TW_MV[otw * 18 + m];
    W.fl = FL_MV[ofl * 18 + m];
    W.sl = SL_MV[osl * 18 + m];
    applyCubie(W, m);
    path1[depth] = m;
    dfs1(depth + 1, maxD, f);
    applyCubie(W, INV[m]);
    W.tw = otw;
    W.fl = ofl;
    W.sl = osl;
    if (aborted || depthDone || foundSol) return;
  }
}

/** First solution of at most maxTot moves for `cube`, within `budget` nodes. */
function searchVariant(cube, maxTot, budget) {
  nodes = 0;
  nodeLimit = budget;
  aborted = false;
  foundSol = false;
  maxTotal = maxTot;
  bestMoves = null;
  W.cp = cube.cp.slice();
  W.co = cube.co.slice();
  W.ep = cube.ep.slice();
  W.eo = cube.eo.slice();
  W.tw = twistIdx(cube.co);
  W.fl = flipIdx(cube.eo);
  W.sl = sliceIdx(cube.ep);
  const lb1 = dist1(W.tw, W.fl, W.sl);
  for (let d1 = lb1; d1 < maxTot; d1++) {
    leavesSeen = 0;
    depthDone = false;
    dfs1(0, d1, -1);
    if (foundSol) return bestMoves;
    if (aborted) return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations, as 3D rotations of the facelet positions. A rotation
// changes which pair of faces is the two-phase U/D axis, so the same search
// finds different-length solutions on the rotated cube; moves map back
// through the inverse face map (a rotation keeps clockwise clockwise).
// ---------------------------------------------------------------------------

const FACE_POS = [
  (r, c) => [c - 1, 1, r - 1], // U
  (r, c) => [1, 1 - r, 1 - c], // R
  (r, c) => [c - 1, 1 - r, 1], // F
  (r, c) => [c - 1, -1, 1 - r], // D
  (r, c) => [-1, 1 - r, c - 1], // L
  (r, c) => [1 - c, 1 - r, -1], // B
];
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const RX90 = (p) => [p[0], -p[2], p[1]];
const RZ90 = (p) => [-p[1], p[0], p[2]];
const RX270 = (p) => RX90(RX90(RX90(p)));
const RX270_INV = RX90;
const RZ90_INV = (p) => [p[1], -p[0], p[2]];

function buildRotation(rot, invRot) {
  // A facelet is identified by its 3D position AND its outward normal (three
  // facelets share each corner position, one per face).
  const keyToIdx = new Map();
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const p = FACE_POS[f](r, c);
        const n = FACE_NORMAL[f];
        keyToIdx.set(p[0] + ',' + p[1] + ',' + p[2] + '|' + n[0] + ',' + n[1] + ',' + n[2], f * 9 + r * 3 + c);
      }
    }
  }
  const src = new Array(54);
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const j = f * 9 + r * 3 + c;
        const q = invRot(FACE_POS[f](r, c));
        const nq = invRot(FACE_NORMAL[f]);
        src[j] = keyToIdx.get(q[0] + ',' + q[1] + ',' + q[2] + '|' + nq[0] + ',' + nq[1] + ',' + nq[2]);
      }
    }
  }
  const normalToFace = new Map(FACE_NORMAL.map((n, i) => [n[0] + ',' + n[1] + ',' + n[2], i]));
  const faceMap = new Array(6);
  for (let f = 0; f < 6; f++) {
    const n = invRot(FACE_NORMAL[f]);
    faceMap[f] = normalToFace.get(n[0] + ',' + n[1] + ',' + n[2]);
  }
  // Colour relabelling: the centre of old face f moves to face rot(f), so the
  // sticker colour f is renamed to rot(f) — this keeps the centres in place,
  // which a facelet string of a cube state needs (face turns never move a
  // centre). Without it a rotated cube is not a state the solver can read.
  const kappa = new Array(6);
  for (let f = 0; f < 6; f++) {
    const n = rot(FACE_NORMAL[f]);
    kappa[f] = normalToFace.get(n[0] + ',' + n[1] + ',' + n[2]);
  }
  return { src, faceMap, kappa };
}

const ROT_Z = buildRotation(RZ90, RZ90_INV); // R becomes U (axis R/L)
const ROT_X = buildRotation(RX270, RX270_INV); // F becomes U (axis F/B)
export { ROT_Z, ROT_X };

export function rotateFacelets(facelets, rot) {
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = FACES[rot.kappa[FACES.indexOf(facelets[rot.src[j]])]];
  return out.join('');
}

function invertSeq(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = INV[moves[moves.length - 1 - i]];
  return out;
}

const VARIANTS = [
  { rot: null, inv: false },
  { rot: null, inv: true },
  { rot: ROT_Z, inv: false },
  { rot: ROT_Z, inv: true },
  { rot: ROT_X, inv: false },
  { rot: ROT_X, inv: true },
];

function solveVariant(cube, variant, maxTot, budget) {
  let c = cube;
  if (variant.rot) c = fromFacelets(rotateFacelets(toFacelets(cube), variant.rot));
  if (variant.inv) c = invertCube(c);
  const sol = searchVariant(c, maxTot, budget);
  if (!sol) return null;
  let out = variant.inv ? invertSeq(sol) : sol;
  if (variant.rot) out = out.map((m) => variant.rot.faceMap[faceOf(m)] * 3 + (m % 3));
  return out;
}

/**
 * Solve one cube within `totalBudget` calls. Phase A secures a first solution
 * (the identity view gets the largest slice, it is the most reliable one);
 * phase B spends the rest on improvement rounds that ask every view for a
 * strictly shorter solution, until the budget runs out or no view improves.
 */
export function solveCube(cube, totalBudget) {
  let best = null;
  let bestLen = Infinity;
  let spent = 0;
  const take = (v, maxTot, slice) => {
    const budget = Math.min(slice, totalBudget - spent);
    if (budget <= 0) return null;
    const sol = solveVariant(cube, v, maxTot, budget);
    spent += nodes;
    if (sol && sol.length < bestLen) {
      best = sol;
      bestLen = sol.length;
    }
    return sol;
  };
  // Phase A: first solution of at most 22 moves. The identity view gets a
  // large slice (a slice is a cap, not a spend: a quick first solution
  // leaves the rest for phase B), the other views only run if it fails.
  take(VARIANTS[0], 22, Math.floor(totalBudget * 0.6));
  if (!best) {
    for (let i = 1; i < VARIANTS.length && !best; i++) {
      take(VARIANTS[i], 22, Math.floor(totalBudget * 0.1));
    }
  }
  if (bestLen <= 16) return best;
  // Phase B: improvement rounds, round-robin over all views, each asked for
  // a strictly shorter solution; a smaller cap per call prunes the search
  // harder, so the budget reaches further than one long call would.
  let round = 0;
  while (best && bestLen > 16 && spent < totalBudget && round < 12) {
    let improved = false;
    const slice = Math.max(1, Math.floor((totalBudget - spent) / (VARIANTS.length * 2)));
    for (const v of VARIANTS) {
      if (spent >= totalBudget || bestLen <= 16) break;
      const before = bestLen;
      take(v, bestLen - 1, slice);
      if (bestLen < before) improved = true;
    }
    if (!improved) break;
    round++;
  }
  if (!best) {
    for (let mt = 23; mt <= 30 && !best; mt++) {
      take(VARIANTS[0], mt, totalBudget - spent);
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Driver: one run answers every instance under /input (or $MAKEFUN_INPUT_DIR).
// The node budget is a constant, so the run is deterministic.
// ---------------------------------------------------------------------------

export const PER_CUBE_NODES = 5000000;

export function initTables() {
  buildTables();
}

function main() {
  initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let sol = null;
    try {
      const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
      if (cube) sol = solveCube(cube, PER_CUBE_NODES);
    } catch {
      sol = null;
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (sol ?? []).map(moveName).join(' ') + '\n');
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
