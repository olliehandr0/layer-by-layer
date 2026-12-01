# Layer × Layer

**Get a new angle on your printer.** Repair videos and photos show each step from one fixed angle, in one fixed order. Layer × Layer puts the printer itself on screen as a 3D model you can turn, zoom and take apart, so you can follow every step from the angle that makes sense to you.

It is an unofficial, open-source community guide for 3D printers, with four sections:

- **Fix**: type an error code or describe the problem, then follow a numbered list of steps.
- **Maintain**: regular care tasks with intervals, and a "What's due" planner that works from your print hours and filament used.
- **Upgrade**: mods and part swaps, with compatibility, reversibility, warranty notes and risks.
- **Materials**: filament profiles shared by every printer, with per-printer adjustments and a slicer profile you can copy into Bambu Studio or OrcaSlicer.

The guides in Fix, Maintain and Upgrade are step by step. Where a printer has a 3D model, each step moves it: the camera turns to the right spot, the parts you handle light up, and the printer's state (door, covers, hotend, screen) changes with the step.

The guide is **one shared engine plus one folder per printer**. The first printer is the **Bambu Lab P2S** (with its AMS 2 Pro, AMS HT and filament buffer), complete with a 3D model. If you own another printer, you can add a folder for it: start with text-only fixes, and add a 3D model later if you like.

**Live site:** https://olliehandr0.github.io/layer-by-layer/

> **Unofficial.** This is a community project. No printer maker has made, endorsed or checked it. Follow the linked official pages when they disagree with this guide. See [Disclaimers](#disclaimers).

![Search for an error code on the home page](docs/img/home-search.png)

![A procedure: the steps on the left, the 3D model on the right with the hotend highlighted](docs/img/procedure-step.png)

<p>
<img src="docs/img/toolhead-closeups.png" alt="Two close-ups of the toolhead model: front cover hung on the rod, and the silicone sock highlighted for removal" width="640">
<img src="docs/img/phone-dark.png" alt="A procedure on a phone in dark mode" width="200">
</p>

![An error-code page: the maker's message, the fix family, the fixes and the official link](docs/img/code-page.png)

![Maintain: the "What's due" planner with overdue and due-soon tasks](docs/img/maintain.png)

![Upgrade: adding an AMS 2 Pro, with compatibility, reversibility and warranty status](docs/img/upgrade.png)

![Materials: generic PETG with the P2S values marked and their sources](docs/img/material.png)

All pictures above are screenshots of this project's own page and 3D model. The toolhead close-ups are older renders of the same model. The repository contains no manufacturer photos, diagrams or logos.

## What's in it

| Printer | Status | Fixes | Error codes | 3D model |
|---|---|---|---|---|
| Bambu Lab P2S (+ AMS 2 Pro, AMS HT, filament buffer) | complete | 240 fixes in 58 families, 2,094 steps | 5,156 (Bambu Studio's table plus codes the fixes name) | yes, about 355,000 triangles |

| Section | P2S content |
|---|---|
| Maintain | 26 tasks (18 for the printer, 6 for the AMS 2 Pro, 2 for the AMS HT), 10 new 3D walkthroughs; the rest link existing fixes |
| Upgrade | 13 upgrades (official parts and two printed community mods), 5 new 3D walkthroughs |
| Materials | 19 shared profiles (15 generic types, 4 branded PLA spools) and 18 P2S adjustments |

- **A source on every step and value**: *Official* (the maker's page, linked), *Community* (a linked owner report, forum thread or the maintainer's own prints) or *Inferred* (this guide's reasoning, with a note saying how). The guide links official pages and never copies them. Maintenance intervals the maker doesn't publish are marked *Inferred* or *Community*, not *Official*.
- **Error-code lookup** per printer, in the printer's own code format, mapped to fix families and, where a person has checked one, to the official page.
- **A case study** for the P2S: how a small PLA plug in the hotend inlet caused four error codes across two AMS slots, with the owner's photos.

## How to use it

1. Pick your printer (the guide remembers it). Type the code from the printer screen into the search box, in any format the printer uses. For the P2S: `0700-2000-0002-0009`, `0700200000020009`, `0700-8016` or `07008016`. You can also type words, such as `clog`, `clicking` or `wifi`.
2. A code result shows the maker's message (in quotation marks), the fix family, the fixes that list the code and an official page for it.
3. Open a fix. Read the safety notes, then step through it with **Next** and **Back**, or click a step number. In the 3D view, **amber** marks where your hands go, **red** marks hot parts and **cyan** shows where to look. Drag to turn the model, scroll to zoom, press **Explode** to push every module and its parts apart (and **Assemble** to put them back), and press **Reset view** to go back. Printers without a model show each step as text.

4. **Maintain**: enter the print hours and filament used so far (the printer's screen or app shows them), then press **Done today** after each task. An interval means "whichever limit comes first". The planner keeps its numbers only in your browser (`localStorage`); nothing leaves your device, and it still works for the visit if storage is blocked.
5. **Materials**: filter by type, brand, AMS support, enclosure or hardened nozzle. On a material's page, values marked with the printer's name replace the shared profile for that printer. Under **Slicer profile**, pick Bambu Studio or OrcaSlicer, press **Copy JSON**, save it as the file name shown and import it (File > Import > Import Configs). It is an unofficial starting point built on the slicer's own preset: print a small test first.

Every page has its own address that includes the printer:

| Route | Page |
|---|---|
| `#bambu-p2s` | Fix: home and search |
| `#bambu-p2s--p-<id>` (`-step-<n>`) | a fix or a maintenance/upgrade walkthrough |
| `#bambu-p2s--c-07008016`, `#bambu-p2s--codes` | an error code, all codes |
| `#bambu-p2s--maintain`, `#bambu-p2s--m-<task>` | Maintain list and planner, one task |
| `#bambu-p2s--upgrades`, `#bambu-p2s--u-<id>` | Upgrade list, one upgrade |
| `#bambu-p2s--materials`, `#bambu-p2s--mat-<id>` | Materials table, one material |
| `#bambu-p2s--vibe` | Vibe: the 3D printer runs through a whole print, to music |
| `#about` | About, credits and disclaimers |

 Links from before the multi-printer layout (`#p-...`, `#c-...`, `#f-...`, `#codes`) still work: they open the P2S.

## Project layout

```
index.html               page shell (no <html>/<head>/<body>: one host adds them; see docs/CONTRACT.md)
site.json                the guide's name and defaults: rename the guide here
engine/                  shared and printer-agnostic: app.js (routing, search, pages), viewer.js (3D viewer),
                         guide.css (light and dark themes), printsim.js and printkit.js (the live print on the
                         model), prints/ (the original objects it prints), vibe.js (the Vibe room),
                         vendor/three/ (three.js r128, MIT), vendor/fonts/ (Archivo and JetBrains Mono, OFL 1.1)
parts/                   3D parts shared between printers: ams.js (AMS 2 Pro), amsht.js (AMS HT)
printers/
  index.json             the printers: id, name, maker, status, path
  bambu-p2s/             printer.json (manifest), model/ (chassis, toolhead, accessories, assemble, camera),
                         content/ (procedures.json, families.json, maintenance.json, procedures-maintenance.json,
                         upgrades.json, procedures-upgrades.json, materials.json), photos/, data/ (code-index.json and
                         bambustudio-hms/ with its AGPL licence and SOURCE.md), build/ (code build inputs)
  _template/             a text-only printer skeleton; tools/new_printer.py copies it
materials/               shared filament profiles: index.json (brands, types, list) and one <id>.json per material
shared/maintenance/      maintenance tasks for accessories several printers use (ams-2-pro.json, ams-ht.json)
media/vibe/              the Vibe room's music: tracks.json, TRACKS.md (how each track was made) and the MP3s
schema/                  JSON Schemas (draft 2020-12) for site.json, printers/index.json, printer.json,
                         procedures.json, families.json, code-index.json, maintenance, upgrades, materials
                         (common, maintenance, maintenance-shared, upgrades, material, materials-index,
                         printer-materials)
tools/                   validate.py, new_printer.py, build_codes.py, prerender_home.py, make_standalone.py,
                         dump_registry.js, check_prints.js (checks the printable objects), fit_chain.js (fits the
                         P2S cable chain), find_coplanar.js (finds faces that z-fight), make_vibe_loop.py (makes a gapless loop file
                         for the Vibe room)
docs/                    CONTRACT.md (data formats), GENERATE_WITH_AI.md, img/ (screenshots)
.github/                 issue and pull request templates, CODEOWNERS, validate and Pages workflows
```

## Run it locally

You need Python 3 (and Node.js only to run the checks).

```sh
python3 -I tools/make_standalone.py        # writes dist/ (a full HTML page plus every file it loads)
python3 -m http.server 8000 -d dist        # then open http://localhost:8000/
```

The page loads its data with `fetch()`, so open it through a web server, not straight from disk. `index.html` in the repository root is written without `<!doctype>`, `<html>`, `<head>` and `<body>`, because one of the hosts it is published on adds them. `tools/make_standalone.py` wraps it into a normal page for GitHub Pages or any other static host: publish the `dist/` folder as it is (it includes a `.nojekyll` file). Serving the repository root also works for quick checks.

To rename the guide, change `"name"` in `site.json` and run `python3 -I tools/prerender_home.py`.

## Check your changes

```sh
python3 -I tools/validate.py --warn                     # every printer, must print "0 errors"
python3 -I tools/validate.py --printer bambu-p2s        # one printer
```

The validator checks every printer folder against the JSON Schemas and, for printers with a model, builds the 3D model in Node.js (`tools/dump_registry.js`) to check that every camera, highlight, label and state in the steps exists and is visible. It also checks that no two faces of the model lie in the same plane and overlap (they would flicker), checks sources, ids and photos, and scans the whole tree for vendor image links, image metadata (EXIF, GPS), personal data and external scripts. A GitHub workflow runs it on every pull request and every push to `main`. Each push to `main` also rebuilds the live site with the Pages workflow.

## Contributing

Corrections, new fixes, maintenance tasks, upgrades, materials and new printers are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. In short: write every step in your own words, give it a source, don't add manufacturer text, images or scrapers, sign off your commits (DCO) and make sure `tools/validate.py` passes. To add a printer, run `python3 tools/new_printer.py`. If an AI coding agent helps you, give it [docs/GENERATE_WITH_AI.md](docs/GENERATE_WITH_AI.md).

## Licences

| Part | Licence |
|---|---|
| Code: `index.html`, `engine/` (except `engine/vendor/`), `parts/`, `printers/*/model/`, `tools/`, and the build inputs in `printers/*/build/` | MIT, see [LICENSE](LICENSE) |
| Content: `site.json`, `printers/*/printer.json`, `printers/*/content/`, `materials/`, `shared/`, the photos in `printers/*/photos/`, `printers/*/data/code-index.json`, the step text and the screenshots in `docs/img/` | CC BY 4.0, see [LICENSES/CC-BY-4.0.txt](LICENSES/CC-BY-4.0.txt) |
| Each printer's vendor error data, kept unmodified in its own folder with its licence and `SOURCE.md`. P2S: `printers/bambu-p2s/data/bambustudio-hms/hms_en_22E.json` from Bambu Studio | that data's own licence. P2S: AGPL-3.0, see [its LICENSE](printers/bambu-p2s/data/bambustudio-hms/LICENSE) and [SOURCE.md](printers/bambu-p2s/data/bambustudio-hms/SOURCE.md) |
| The music in `media/vibe/` | CC BY 4.0, see [LICENSES/CC-BY-4.0.txt](LICENSES/CC-BY-4.0.txt) and [media/vibe/TRACKS.md](media/vibe/TRACKS.md) |
| `engine/vendor/three/` (three.js r128) | MIT, see [engine/vendor/three/LICENSE](engine/vendor/three/LICENSE) |
| `engine/vendor/fonts/` (Archivo, JetBrains Mono) | SIL Open Font License 1.1, see [OFL-Archivo.txt](engine/vendor/fonts/OFL-Archivo.txt) and [OFL-JetBrainsMono.txt](engine/vendor/fonts/OFL-JetBrainsMono.txt) |

### About the P2S error data (AGPL)

`printers/bambu-p2s/data/bambustudio-hms/` holds one file from [Bambu Studio](https://github.com/bambulab/BambuStudio), `resources/hms/hms_en_22E.json` ("22E" is the P2S device code), pinned to commit `67050fc0` and kept byte for byte as published (its SHA-256 is in [SOURCE.md](printers/bambu-p2s/data/bambustudio-hms/SOURCE.md), and `tools/build_codes.py` stops if it changes). It is licensed AGPL-3.0, and its licence text sits next to it. The guide reads it at run time to quote Bambu Lab's message for a code. It is never merged into this project's own files: `code-index.json` holds only codes, family ids and links, with no message text. If you redistribute the guide, keep that folder with its LICENSE and SOURCE.md, and pass on the AGPL-3.0 terms for that file. Another printer's error data lives in that printer's folder under whatever licence it has, recorded in its own `SOURCE.md` and `printer.json`.

## Credits

- 3D rendering: [three.js](https://threejs.org/) r128 by the three.js authors (MIT), with its OrbitControls and RoundedBoxGeometry examples.
- Type: [Archivo](https://github.com/Omnibus-Type/Archivo) by the Archivo Project Authors and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) by the JetBrains Mono Project Authors (both SIL OFL 1.1), self-hosted.
- Music: the Vibe tracks, original music made for Layer × Layer (CC BY 4.0), and a new rendition of J. S. Bach's Cello Suite No. 1 Prelude, BWV 1007 (the score is in the public domain). See [media/vibe/TRACKS.md](media/vibe/TRACKS.md).
- P2S error-message table: [Bambu Studio](https://github.com/bambulab/BambuStudio) by Bambu Lab (AGPL-3.0).
- Material profiles cite numbers and preset names from the filament presets of [Bambu Studio](https://github.com/bambulab/BambuStudio) and [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer) (both AGPL-3.0), linked by commit. No preset file is copied; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Printed upgrades link the community model page and credit its creator. No model files or images are copied.
- The P2S procedures are written from Bambu Lab's public wiki pages at [wiki.bambulab.com](https://wiki.bambulab.com/). Every step links the page it is based on. The text is our own, and nothing is copied from those pages apart from error codes, short error messages in quotation marks, on-screen labels, part names, screw sizes and temperatures.
- Community steps credit the owner report they come from, linked on the step. The one exception is the anonymised P2S case study (`case-inlet-plug`): it is the owner report, so its Community steps name it instead of linking it.
- The P2S 3D model is drawn from simple shapes, placed from Bambu Lab's public maintenance pages and measurements of an owner's printer. Positions of many internal parts are approximate.

## Disclaimers

**Unofficial project and trademarks.** Layer × Layer is an independent, unofficial community project. No printer maker has made, endorsed, sponsored or approved it, and the project has no connection to any of them. Bambu Lab, P2S, AMS, AMS 2 Pro, AMS HT, Bambu Studio and related names, and the names of any other printers covered here, are trademarks of their owners. They appear here only to name the products this guide covers. Error codes and short error messages are quoted from the makers' materials so you can identify them. They belong to the makers and this project's licences do not cover them. For official instructions, follow the linked official pages or contact the maker's support.

**Safety and warranty.** You use this guide at your own risk. It comes as is, without any warranty (see LICENSE). Printer repairs involve mains electricity, parts hot enough to burn you (nozzle, hotend, heatbed), moving parts and sharp tools. Unless a step says the printer must stay on, switch it off and unplug it first, and let the hotend and heatbed cool to room temperature. Never force a part or a tool. If something won't move, stop and check the linked official page. Steps marked Community or Inferred don't come from the printer's maker, and the maker hasn't checked them. If this guide and the maker's official page disagree, follow the maker's. If your printer is under warranty, contact the maker's support before you open it or replace parts.
