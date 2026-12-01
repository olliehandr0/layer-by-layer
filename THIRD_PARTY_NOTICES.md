# Third-party notices

Layer × Layer includes or uses the following third-party material. Each keeps its own licence.

## three.js r128

- Files: `engine/vendor/three/three.min.js`, `engine/vendor/three/OrbitControls.js`, `engine/vendor/three/RoundedBoxGeometry.js` (the last two from the three.js examples, in their non-module form).
- Source: https://github.com/mrdoob/three.js (release r128)
- Licence: MIT. Copyright © 2010-2021 three.js authors. Full text: `engine/vendor/three/LICENSE`.
- Use: renders the 3D model in the browser and, in `tools/dump_registry.js`, builds it in Node.js for the content checks.

## Archivo and JetBrains Mono fonts

- Files: `engine/vendor/fonts/archivo-latin-wdth.woff2` (Archivo, Latin subset, width and weight axes), `engine/vendor/fonts/jetbrains-mono-latin-wght.woff2` (JetBrains Mono, Latin subset, weight axis).
- Source: the Fontsource packages `@fontsource-variable/archivo` 5.3.0 and `@fontsource-variable/jetbrains-mono` 5.3.0 on npm, built from https://github.com/Omnibus-Type/Archivo and https://github.com/JetBrains/JetBrainsMono
- Licence: SIL Open Font License 1.1. Copyright 2020 The Archivo Project Authors; Copyright 2020 The JetBrains Mono Project Authors. Full texts: `engine/vendor/fonts/OFL-Archivo.txt`, `engine/vendor/fonts/OFL-JetBrainsMono.txt`.
- Use: the page's text, heading and reference-number faces. They're served from this site, so no font service sees who visits.

## Bambu Studio HMS message table (Bambu Lab P2S)

- File: `printers/bambu-p2s/data/bambustudio-hms/hms_en_22E.json`
- Source: https://github.com/bambulab/BambuStudio, path `resources/hms/hms_en_22E.json`, commit `67050fc0709461b59af79f715f4f679d2ca83896` (details and SHA-256 in `printers/bambu-p2s/data/bambustudio-hms/SOURCE.md`).
- Licence: GNU Affero General Public License v3.0. Full text: `printers/bambu-p2s/data/bambustudio-hms/LICENSE`.
- Use: kept unmodified as a separate file. The guide reads it at run time to show Bambu Lab's message for an error code, in quotation marks and labelled as Bambu Lab's. It is not merged into this project's MIT or CC BY files. `printers/bambu-p2s/data/code-index.json` is this project's own mapping of codes to fix families and official links and holds no message text.

## Bambu Studio and OrcaSlicer filament presets (facts and names cited, nothing copied)

- Used in: `materials/*.json` and `printers/*/content/materials.json` (the `slicer` blocks and some temperature, fan and flow values).
- Sources: https://github.com/bambulab/BambuStudio (commit `cf1945fdbcd4b12545b6c32d6d1bc220a032834e`) and https://github.com/OrcaSlicer/OrcaSlicer (commit `8ce5eb7b12c202400c16200154f881222c053c0f`), paths under `resources/profiles/`. Each value cites the preset file it comes from.
- Licence of those files: GNU Affero General Public License v3.0.
- Use: the repository holds **no copy** of any preset file. It cites preset names (for example "Generic PLA @BBL P2S"), setting key names and individual numbers as facts, with a link to the file. The slicer profile the page builds is the reader's own user preset that names the slicer's preset in `inherits`; the slicer supplies everything else at import.
- These sources are labelled *Community* in the guide because github.com is not one of Bambu Lab's official hosts.

## Community models linked from Upgrade

The Upgrade section may link printed parts by their model page. No model files, images or descriptions are copied, and each model keeps the licence shown on its own page. A model is linked only after someone has read its page and confirmed its licence. No community models are linked at the moment.

## Filament makers' names and data

SUNLU and Insignia are trademarks of their owners and are named only to identify the spools a profile is for (see each brand's `disclaimer` in `materials/index.json`). Figures from a maker's product page are cited as facts with a link; no text or images are copied.

## Creative Commons Attribution 4.0

- File: `LICENSES/CC-BY-4.0.txt`, the legal code as published by Creative Commons at https://creativecommons.org/licenses/by/4.0/legalcode.txt
- Use: the licence for this project's content (printer manifests, procedures, families, maintenance tasks, upgrades, material profiles in `materials/` and `shared/`, step text, photos, the code-to-family maps and the screenshots in `docs/img/`).

## Printer makers' names, error codes and links

Bambu Lab, P2S, AMS, AMS 2 Pro, AMS HT, Bambu Studio, Bambu Handy and related names are trademarks of their owners and are used only to name the products this guide covers. Error codes and short error messages quoted in the guide belong to Bambu Lab; they are shown so readers can identify a code and are not covered by this project's licences. The guide links to pages on wiki.bambulab.com and bambulab.com; it does not copy their text or images.

## Other printers

Each printer folder that ships vendor data (an error-message table, for example) keeps it unmodified next to its
licence and a `SOURCE.md`, and names both in its `printer.json` (`codes.messages`). Add an entry above for it.

## Vibe room music

- Files: `media/vibe/*.mp3`, listed in `media/vibe/tracks.json`, with the details in `media/vibe/TRACKS.md`.
- Made for Layer × Layer: four original tracks, and a new rendition of the Prelude from Cello Suite No. 1 in G major, BWV 1007, by J. S. Bach (the score is in the public domain). Every sound is synthesised in code; no samples, loops, presets, recordings or AI music tools were used.
- Licence: CC BY 4.0, like the rest of the content. Credit: "Music: the Vibe tracks, original music for Layer × Layer, CC BY 4.0".
