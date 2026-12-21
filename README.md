# kcs2-assets

Frequently used scripts and assets for the KanColle HTML5 client.

## Contents

| Path | Contents |
| --- | --- |
| `api_info/` | API notes from ElectronicObserver (EO74) |
| `api_start2/` | Sub repo that tracks the master data: [Tibowl/api_start2](https://github.com/Tibowl/api_start2) |
| `kcs2/gadget_html5/js/` | `kcs_const.js` (server list and version) |
| `kcs2/version.json` | Asset versions from the game server |
| `kcs2/img/` | Image assets and the crop script |
| `kcs2/resources/map/` | Assets of past event maps |
| `kcs2/js/main.*.js` | Versions of the client code |
| `kcs2/js/kancolle-main/` | Changed copy of [kcwiki/kancolle-main](https://github.com/kcwiki/kancolle-main), the deobfuscator of `main.js` |
| `scripts/` | Node.js scripts: decompile `main.js` and check gear bonuses |

> [!NOTE]
> `main.js` is obfuscated with `obfuscator.io`, so a beautifier is not sufficient. Use `kcs2/js/kancolle-main/`, or one of these deobfuscators:
>
> - [ben-sb/obfuscator-io-deobfuscator](https://github.com/ben-sb/obfuscator-io-deobfuscator)
> - [Billons007/decode_kcmain](https://github.com/Billons007/decode_kcmain)

## Update scripts

The `.bat` scripts use relative paths, so run each script from its own folder. In PowerShell, start the name with `.\`. In cmd, do not use `.\`.

### Download the version files

Downloads `kcs_const.js` and `version.json`:

```powershell
cd kcs2
.\update-version.bat
```

### Deobfuscate main.js

Downloads `main.js` and deobfuscates it into `kcs2/js/main.patched.js`:

```powershell
cd kcs2/js
.\js-deobfuscate.bat <path/to/main.js> [-s]
```

- Give the path of `main.js`. The default path (`\Project\kancolle-html5\kcs2\js\main.js`) is on the original author's computer. Git ignores `kcs2/js/main.js`.
- Add `-s` to skip the download and use a `main.js` that you have already.
- The script opens `dist/version` in Notepad. Type the new version, then save and close Notepad. The script continues when Notepad closes.

Before the first run, install the deobfuscator dependencies one time:

```powershell
cd kcs2/js/kancolle-main
npm install --ignore-scripts
```

The deobfuscator does not use `canvas`, so `--ignore-scripts` skips its native build. Without this flag, the install fails on new Node.js versions, because the build needs Visual Studio.

## Node.js scripts

`scripts/` has three Node.js scripts. See [`scripts/README.md`](scripts/README.md) for the requirements, the configuration and the update order after a game update.

| Script | Command | Does |
| --- | --- | --- |
| `main-decompile.js` | `npm run decompile` | Deobfuscates `public/main.js` into `public/main.patched.js`, and writes one readable `.ts` file for each webpack module into `public/main.decompile/` |
| `gearbonus.js` | `npm run gearbonus -- check` | Compares the game gear bonuses with KC3Kai `GearBonus.js`, and writes a report to `logs/gearbonus/` |
| `compare.js` | `npm run compare` | Compares two bonus sources (game, KC3Kai, kancolle-replay), and writes a report to `logs/compare/` |

```powershell
cd scripts
npm install
npm run decompile
npm run gearbonus -- check
npm run compare -- --origin kc3 --target replay
npm test
```
