# scripts

Two Node.js scripts:

- `main-decompile.js`: deobfuscates the game's `main.js` and splits it into one readable `.ts` file for each webpack module.
- `gearbonus.js`: compares the equipment bonuses of the game (`SlotItemEffectUtil` in `main.js`) with KC3Kai `GearBonus.js`, and can add missing ship ids to `GearBonus.js`.

## Requirements

- Node.js 18 or newer.
- Dependencies of this folder:

  ```powershell
  cd scripts
  npm install
  ```

- `main-decompile.js` also uses the old deobfuscator in `kcs2/js/kancolle-main` (`src/decode-patched.js`, `src/patch.js`). Install its dependencies one time:

  ```powershell
  cd kcs2/js/kancolle-main
  npm install --ignore-scripts
  ```

- `gearbonus.js` also needs:
  - a clone of https://github.com/Tibowl/api_start2 for the master data (`start2.json`);
  - a checkout of https://github.com/KC3Kai/KC3Kai.

Put the inputs in `public/` (git ignores it):

```powershell
git clone https://github.com/Tibowl/api_start2 public/api_start2
# Download main.js from the game server into public/main.js
```

## Configuration

Each script has a `CONFIG` object at the top of the file. Change the paths there. A relative path starts at the repo root, so you can run the scripts from any folder.

`main-decompile.js`:

| Key | Default | Use |
|---|---|---|
| `input` | `public/main.js` | Raw `main.js` from the game server |
| `patchedOutput` | `public/main.patched.js` | Deobfuscated `main.js` that runs in Node.js. Input of `gearbonus.js` |
| `outDir` | `public/main.decompile` | One `.ts` file for each module. The script deletes this folder first, so the name must end in `decompile` |
| `workDir` | `public/.work` | Temp folder for the decoder. The script deletes it at the end |
| `kcsConst` | `kcs2/gadget_html5/js/kcs_const.js` | Gives the version (`VersionInfo.scriptVesion`) |
| `deobfuscatorDir` | `kcs2/js/kancolle-main/src` | Folder of `decode-patched.js` and `patch.js` |
| `decoderPasses` | `9` | Passes of the string decoder |
| `unminify` | `true` | Run wakaru (`@wakaru/unminify`) on each `.ts` file: `a && (b += 1)` becomes `if`, comma code becomes statements. It adds about 5 min. Local names (`_jbn`) stay, because the obfuscator removed the original names. Set `false` for a fast run |

`gearbonus.js`:

| Key | Default | Use |
|---|---|---|
| `mainPatched` | `public/main.patched.js` | Output of `main-decompile.js` |
| `start2` | `public/api_start2/start2.json` | Master data |
| `kc3Root` | `F:/repo/KC3Kai` | KC3Kai checkout. Change this |
| `gearBonusFile` | `src/library/objects/GearBonus.js` | File inside `kc3Root` |
| `gameJson` | `public/gearbonus/game.json` | Game bonus of each case, made by `extract` |
| `progressMd` | `logs/gearbonus/progress.md` | Report, with one log line for each run |
| `failsJson` | `logs/gearbonus/fails.json` | All failed cases of the last full check |
| `failsShown` | `40` | Fails that `check --gear` and `show` print |
| `examplesMax` | `3` | Fails for each gear in the report table |

`compare.js` (it takes `start2`, `kc3Root` and `gameJson` from `gearbonus.js`):

| Key | Default | Use |
|---|---|---|
| `replayRoot` | `public/kancolle-replay` | kancolle-replay clone. The script makes a shallow clone with only `js/` when it does not exist |
| `replayRepo` | `https://github.com/KC3Kai/kancolle-replay.git` | Repo of that clone |
| `outDir` | `logs/compare` | Reports: `<origin>-vs-<target>.md` and `.fails.json` |
| `failsShown` | `40` | Fails that `--gear` prints |
| `examplesMax` | `3` | Fails for each gear in the report table |

## Commands

Run from `scripts/`. Put `--` before the arguments of `npm run`.

```powershell
npm test                                  # unit tests (the KC3Kai tests are skipped when a CONFIG path is missing)
npm run decompile                         # main.js -> main.patched.js -> main.decompile/
npm run gearbonus -- extract              # game bonus of each case -> game.json
npm run gearbonus -- check                # compare with KC3Kai, write the report
npm run gearbonus -- check --gear 586,587 # only these gears, print the fails
npm run gearbonus -- show 586             # game function, KC3Kai entry with line numbers, fails
npm run gearbonus -- patch                # dry run: print the proposed GearBonus.js edits
npm run gearbonus -- patch --write        # write the edits to GearBonus.js
npm run compare                           # game vs kancolle-replay, write logs/compare/game-vs-replay.md
npm run compare -- --origin kc3 --target replay --gear 525,526 # any two of game, kc3, replay; print the fails
```

`check` and `patch` run `extract` again when `game.json` is missing or older than `main.patched.js`. If you change `lib/game.js`, delete `game.json` yourself.

A full `check` takes about 4 minutes. Most of the time goes to the KC3Kai side.

## Update order after a game update

1. Download the new `main.js` into `public/main.js`, and update `kcs_const.js` (`kcs2/update-version.bat`).
2. `npm run decompile`.
3. `git -C public/api_start2 pull`, and pull KC3Kai.
4. `npm run gearbonus -- check`. Read `logs/gearbonus/progress.md`.
5. `npm run gearbonus -- patch`. Read the diff. Then `patch --write`.
6. Fix the other fails by hand (see [Fix by hand](#fix-by-hand)). Use `show <gear>` to compare the game function with the KC3Kai entry. Then `check --gear <id>` again.
7. Run a full `check` again. It must give no new fails. Then `npm test`.
8. Commit in KC3Kai on a new branch from `upstream/develop`, not on `develop`.

## Compare sources

`compare.js` gives a second opinion. It runs the game cases of `gearbonus extract` through two sources and lists the cases where they differ:

- `game`: the bonus that `main.js` gives (`gameJson`).
- `kc3`: KC3Kai `GearBonus.js`. `game` vs `kc3` gives the same fails as `gearbonus check`, without MISSING/EXTRA and without `patch`.
- `replay`: kancolle-replay `js/data/mst_slotitem_bonus.json`, through its own `getBonusStats` in `js/kcEQDATA.js` (run in a Node `vm` context, not a port).

When `game` and `kc3` agree but `replay` differs, the case is a known gap in replay, or an error that our extract and our KC3Kai fix share. Check it in the game (see [Check in the game](#check-in-the-game)).

The first run clones `public/kancolle-replay`. Later runs do not change it: run `git -C public/kancolle-replay pull` to get new replay data. A case is skipped (and counted in the report) when a source does not know the ship, for example a new ship that replay does not have yet.

Result on main.js 6.3.9.0 (2026-12-20): `game` vs `replay` OK 374, MISMATCH 3:

- 151 (Keiun recon): replay gives 0. The data rule has `types: [9]`, but replay gives 151 the type `94` (`CARRIERSCOUT2`), so the rule never matches.
- 525/526: the game client function counts 525 at ★N+ too when a 526 is at ★N+. Replay counts only 526. For ★2 (FP) the server agrees with replay: I-13 Kai with 526★3 + 525★3 gets FP+4 on the status screen, but the client (visible fits) shows +5. KC3Kai counts only 526 for ★2 and keeps the client rule in a comment, so `gearbonus check` gives MISMATCH for 525/526 (FP −1 for each 525 at ★2+). ★4 (TP) and ★8 (FP) follow the client and are not tested in the game.

## Cases and status

For each gear that has a game function, `extract` makes these cases:

- each ship that can equip the gear (KC3Kai `equip_on_ship`), with the gear alone and two of the gear, at ★0 and at ★10;
- the gear with each partner gear that the game function names (for example a radar or a second gear id), only for ships where the gear alone gives a bonus or where the function names the ship id.

Status of each gear in the report:

| Status | Meaning |
|---|---|
| `OK` | All cases give the same bonus |
| `MISSING` | Some cases fail, and `GearBonus.js` has no entry for the gear id or its type |
| `MISMATCH` | Some cases fail, and the game gives a bonus in at least one failed case |
| `EXTRA` | Some cases fail, and in all failed cases KC3Kai gives a bonus but the game does not |

## Safe patch rule

`patch` only adds ship ids. It does not make new entries and does not change values:

1. For each failing ship S of a `MISMATCH` or `MISSING` gear G, find the closest remodel sibling T that passes for G.
2. In the entry of G only, add S after T in each `ids` list that holds T.
3. Check G again with the new source. Keep the edit only if at least one failed case passes now and no case that passed before fails.

Fails that this rule cannot fix (new entries, other values, partner bonuses) need a fix by hand.

## Fix by hand

### Read the game function

- The game functions are in `public/main.decompile/item/` (for example `getSlot517PersonalEffect.ts`, `getSlotTokuYonPersonalEffect.ts`). The count helpers are in `SlotItemEffectParamModel.ts`.
- One function often handles a gear family (for example 379 + 572, 286 + 577, 525 + 526). A part that is added once gives the bonus once for the whole family. A part with `multiply(count)` multiplies by the count of all gears in the family.
- `get_each_level_nums(id)` / `get_each_level_over_nums([ids])` give the count of gears at each ★ or more. A condition such as `_ihp[267][3] > 0` means "a 267 at ★3 or more is equipped".

### KC3Kai engine (`Gear.js`, `GearBonus.js`)

| Game rule | KC3Kai tool |
|---|---|
| Bonus once for the family | `distinctGears: [ids]` on the item, the same item in each entry of the family. The item counts once for each different item (all keys are compared) |
| Bonus × count of the family | `distinctGears` + `multiple`. The count includes all gears in the list (with `minStars`: all gears at that ★ or more) |
| Needs another gear | `synergy: { flags: [ ... ], single / multiple }` |
| Needs another gear at ★N or more | a new flag in `synergyGears` with `<flag>Ids` and `<flag>MinStars: N` (for example `twin127SmallGunMountModelDKaiStars3`) |
| Needs gear A, and not gear B | `<flag>Nonexist: 1` on the flag of B |
| Bonus by the ★ of another gear | `synergy.byStars` with `gearId`. The entry of that gear must have `starsDist: []` |

`synergy.multiple` without `countFlag` uses the count of the item itself (with `distinctGears` and `minStars`). With `countFlag: n` it uses the count of the flag `flags[n]`.

### Cases with three or more gears

`extract` makes cases with at most two gears. Test cases with more gears by hand, with the same functions as the script:

```js
// node d:/tmp/case.js (run after "extract", from any folder)
const gb = require('f:/repo/kcs2-assets/scripts/gearbonus.js')
const { gameBonus } = require('f:/repo/kcs2-assets/scripts/lib/game.js')
const { kc3Bonus } = require('f:/repo/kcs2-assets/scripts/lib/kc3.js')
const ctx = gb.loadContext({ withGame: true })
const ship = ctx.master.ships.get(144)
const gears = [
  { id: 517, level: 0 },
  { id: 450, level: 8 },
  { id: 366, level: 4 },
]
console.log('game', gb.formatStats(gameBonus(ctx.game, ctx.master, ship, gears)))
console.log('kc3', gb.formatStats(kc3Bonus(ctx.kc3, ship, gears)))
```

To compare with the KC3Kai code before your edits, export it and load it with `loadKc3`:

```powershell
New-Item -ItemType Directory -Force d:/tmp/kc3-old
git -C F:/repo/KC3Kai archive upstream/develop src | tar -x -C d:/tmp/kc3-old
```

```js
const { loadKc3 } = require('f:/repo/kcs2-assets/scripts/lib/kc3.js')
const oldKc3 = loadKc3('d:/tmp/kc3-old', ctx.start2)
```

### Check in the game

- The ship status screen shows the total stats. Bonus = stat change − base stats of the equipped gears (`api_mst_slotitem` in `start2.json`).
- Accuracy (`houm`) does not show on the status screen. The gear change preview shows it.
- Stat order on the status screen: 火力 `houg`, 装甲 `souk`, 雷装 `raig`, 回避 `houk`/`kaih`, 対空 `tyku`, 対潜 `tais`, 索敵 `saku`.

### KC3Kai files

- `GearBonus.js` has LF line endings and tabs. `Gear.js` has CRLF line endings and tabs. Keep them. Stage with `git -c core.autocrlf=false add <file>`.
- English names for reports are in `src/data/lang/data/en/` (`ships.json`, `items.json`).
