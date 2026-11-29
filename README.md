# rubiks-cube-solver-01-run-20261129

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/gryota/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/gryota/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261129` bounty: one program answers a set of 10 scrambled cubes with short move strings (half-turn metric). It implements Herbert Kociemba's two-phase algorithm from scratch in a single `main.ts` (Node 22, standard library only, no dependencies, no network).

## How it works

- **Cubie model** with the standard Kociemba move tables; the 54-letter facelet string is parsed into corner/edge permutation and orientation.
- **Two-phase search (IDA\*)**: phase 1 reaches the subgroup H (corner twist, edge flip and UD-slice solved); phase 2 solves inside H with the ten moves U, U2, U', D, D2, D', R2, L2, F2, B2.
- **Combined pruning tables**, computed at start-up by BFS: (twist, slice) and (flip, slice) for phase 1, (corner permutation, slice permutation) and (edge permutation, slice permutation) for phase 2. These bound the search far tighter than single-coordinate tables.
- **Deterministic node budget, never the clock**: the search counts recursive calls, so two runs write byte-identical answers. The budget (5,000,000 calls per cube) keeps a whole 10-cube set well inside the 60-second wall.
- **Six deterministic views of each cube** — the cube itself, its inverse, and two whole-cube rotations that change which pair of faces is the two-phase U/D axis (each also inverted). Phase A secures a first solution of at most 22 moves; phase B spends the rest of the budget on improvement rounds that ask every view for a strictly shorter solution.

## Practice-set result

On the kit's practice set (scored with the kit's own scorer): **663,276** — every instance solved, solutions of 16–21 moves — against the house baseline's **564,967** (solutions of 20–22 moves).

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/cube.txt` for every instance and writes `/output/<id>/solution.txt` (moves separated by spaces, e.g. `R U' F2`).

## Files

- `main.ts` — the whole solver (entrypoint, run as `node /bot/main.ts`)
- `LICENSE` — MIT
- `.makefun/owner.json` — claim file naming the entry's payout wallet

---

<sub>Entered on [make.fun](https://make.fun/?ref=7mqjt4kw&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
