# Build contract

The shared rules for the engine, the printer folders and the tools. `tools/validate.py` enforces most of them; the JSON Schemas in `schema/` are the exact field lists. If something you need is not here, choose the simplest option that fits the existing code and explain it in your pull request.

## 1. Legal and privacy rules (blocking)

- **No vendor images**: no manufacturer photos, screenshots, diagrams or logos, whether embedded, hotlinked or traced. Link official **pages**, never image or PDF files on vendor CDNs. Each printer lists its vendor's image/CDN hosts as regexes in `printer.json` `sources.forbidden_hosts`; the validator applies them to the whole tree (for the P2S: `bblmw.com`, `bblcdn.com`, image URLs on `bambulab.com`).
- **No branding on 3D models**: no logos, wordmarks or certification labels in drawn text (`printer.json` `model.forbidden_text` is the regex). A plain model name and generic safety marks are fine.
- **Our own words**: all procedure text is ours. Quote only error codes, short error messages (in quotation marks), on-screen labels, part names, screw sizes and temperatures.
- **Vendor error data** stays a separate, unmodified file in the printer's `data/<source>/` folder with its licence and a `SOURCE.md` (URL, commit or version, SHA-256, licence). It is named in `printer.json` `codes.messages` and never merged into MIT or CC BY files. `code-index.json` holds codes, family ids and reviewed links only.
- **Privacy**: no serial numbers, IP addresses, access codes, owner names, e-mail addresses, local paths, session ids or room photos. Photos have their metadata stripped. Write for any owner of the printer.
- **Disclaimers**: the site's unofficial and safety notices (`site.json`) and the printer's trademark notice (`printer.json` `disclaimer`) appear in the footer and on About. The safety notice shows before the first step of a procedure until dismissed.
- **Licences**: code MIT; content (manifests, procedures, families, maintenance, upgrades, `materials/`, `shared/maintenance/`, photos, code index, screenshots) CC BY 4.0; vendor data under its own licence; three.js MIT.

## 2. Hosting rules (the page must run on a claude.ai Artifact host and on GitHub Pages)

- `index.html` has **no** `<!doctype>`, `<html>`, `<head>` or `<body>` (the host adds them). It starts with `<title>`, then `<meta name="claude:viewport-fit-sides" content="cover">`, the stylesheet and the markup; scripts at the end. `tools/make_standalone.py` wraps it into a normal page in `dist/` for other hosts.
- Relative URLs only. No external scripts (three.js is vendored), stylesheets only from Google Fonts (we use system fonts), `fetch()` only for our own files. Model scripts are loaded by injecting `<script src>` with paths from `printer.json`.
- Hash routes use only letters, digits and hyphens. Never `#settings`, `#sidebar`, `#customize`, `#upgrade`, `#downloads` or `#comment-*`.
- No `alert`/`confirm`/`prompt`, `window.print`, download links or iframes. External links open in a new tab with `rel="noopener"`.
- `localStorage` only for per-viewer conveniences (theme, last printer, checklist ticks, safety dismissal), every access in try/catch; the page works without it.
- Theme: every colour is a token on `:root`; dark values under `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {...} }` and again under `:root[data-theme="dark"]`; `body` has an explicit background. The 3D view reads its colours from the tokens.
- Masthead nav: Fix · Maintain · Upgrade · Materials · Error codes · About. Below 1080 px it wraps to its own full-width second row; below 370 px the About link hides (the footer links it). A separate **Vibe** link sits before the theme button, for printers with a 3D model only (section 13).
- Side gutter `max(16px, env(safe-area-inset-left/right))`; works at 400 px wide with no horizontal scroll; respects `prefers-reduced-motion`; visible keyboard focus.
- **Complete at rest**: `tools/prerender_home.py` writes the default printer's home view into `index.html`, so the first frame is a working page.
- Copy: plain, active voice. Semantic colours: touch amber, hot red, info cyan, the same in the page and the 3D view.

## 3. Layout and loading

```
site.json                 {name, wordmark?, tagline, description, default_printer, legacy_routes_printer, disclaimer, safety}
                          (wordmark: the masthead's text, set in capitals; name stays the plain name for titles and screen readers)
printers/index.json       {printers: [{id, name, maker, status, path}]}
printers/<id>/printer.json  manifest (schema/printer.schema.json); paths in it are relative to the folder
engine/app.js             boot: site.json + printers/index.json, then per printer: printer.json, procedures, families,
                          code index, message table (lazily), then the model scripts in order
printers/<id>/content/    procedures*.json, families.json, maintenance.json, upgrades.json, materials.json (sections 8-11)
shared/maintenance/<id>.json  maintenance tasks for an accessory several printers use (section 9)
materials/index.json      brands, material types, and the list of materials/<id>.json files (section 11)
engine/viewer.js          PrinterViewer.create(canvas, {registry, camera, ringParts, ...}), PrinterViewer.rig(...)
parts/*.js                model modules more than one printer can use
engine/printkit.js        PrintKit (shapes for prints, PrintKit.check) and PrintLibrary (section 13)
engine/printsim.js        PrintSim: a model with printing hooks prints a print layer by layer (section 13)
engine/prints/            the prints: index.json lists the files; each file calls PrintLibrary.add()
engine/vibe.js            the Vibe room (section 13), loaded only on #<id>--vibe
media/vibe/               the Vibe room's music: tracks.json and the audio files
```

Printer `status`: `complete` (procedures and a 3D model), `text-only` (no `model` section: steps render as text with an empty-state panel instead of the 3D view; the validator skips view and anchor checks), `in-progress`.

Printer ids are lowercase words joined by single hyphens, must not contain `--`, must not be `home`, `about`, `printers`, `codes`, `top`, `main` or a host-reserved word, and must not start with `p-`, `f-` or `c-`.

## 4. Routes

```
#home (or empty)          the remembered printer's home, else site.json default_printer; with several printers a picker bar
#printers                 all printers, plus "add your printer"
#about
#<id>                     printer home
#<id>--p-<proc>[-step-N]  procedure (optional step)
#<id>--f-<family>         family
#<id>--c-<code>           code page (hex digits, any length the printer's format allows)
#<id>--codes              browse all codes
#<id>--maintain           Maintain: tasks by area and the "what's due" planner
#<id>--m-<task>           one maintenance task (its walkthrough is #<id>--p-<procedure>)
#<id>--upgrades           Upgrade list (never a bare #upgrade: the host reserves it)
#<id>--u-<upgrade>        one upgrade
#<id>--materials          Materials for this printer (shared materials with its overrides applied)
#<id>--mat-<material>     one material, with its slicer-profile export
#<id>--vibe               the Vibe room: the model prints, start to finish, to music (printers with a 3D model)
```

Site nav: Fix · Maintain · Upgrade · Materials (Fix is the printer home). Walkthroughs of every kind use the `p-` route and the same step player.

`--` separates the printer from the page. Old single-printer links (`#p-…`, `#f-…`, `#c-…`, `#codes`) are rewritten with `history.replaceState` to `#<site.json legacy_routes_printer>--…`. The last printer opened is remembered in `localStorage` (`fixit-printer`).

## 5. Model module contract

- Model scripts register on `window.PrinterModel`. The engine sets a fresh `PrinterModel = {}` before loading a printer's scripts, so registries never mix. A module is an IIFE that captures the namespace at load time: `var NS = (G.PrinterModel = G.PrinterModel || {}); NS.buildX = function (THREE, opts) { ... }`.
- Builders return `{ group, parts, anchors, applyState(state), stateKeys, stateValues?, optionalParts? }`. `parts[key]` is an Object3D with its own materials (highlights recolour them); `anchors[key]` is a `Vector3` (or an array) in the module's frame. `applyState` handles only its own keys, instantly and idempotently.
- The printer's last scripts register `assemble(THREE) -> world` (with `modules`, `part(spec)`, `anchor(spec)`, `applyState`, `root`, optional `buildRoute`) and `DEFAULT_STATE`, and optionally `camera(W, env, THREE, presets) -> { pose, labelPoint, skipHighlight, anims }` for printer-specific camera behaviour. DOM-free except canvas textures guarded by a document check.
- Units mm; +X right facing the printer, +Y up, +Z toward the viewer, floor y = 0. Don't move existing parts; keep every part and anchor key that content uses (the validator lists any that break).
- Camera presets and ring parts are data in `printer.json` `model.camera`; the state vocabulary is `model.state` (`enum` values, `position` with names from the model and a range, `height` with names and a range, `screen` with names or `{path, tap, note}`). Keep under `model.triangle_budget`.
- P2S state keys: `power door topLid rearPanel sidePanel printerPose plate frontCover housing hotend sock smallCover toolheadTube cutter extruder amsLid ams externalSpool usbDrive e1 exhaustFan head bed screen`. Defaults: power on, door closed, every part in place, head `centre`, bed `mid`, ams `ams2pro`, accessories off, screen home.
- **Exploded view** (engine, any model): the Explode button pushes each module out from the model's centre, then each module's top-level parts out from the module's centre, two levels deep; a part that wraps its parent's centre (a shell, a liner) stays and its own pieces spread instead, further for bigger wrappers. The offsets are added just before a frame is drawn and removed right after, so state code, anchors and highlights never see them. An object with `userData.noExplode` rides with its parent. `viewer.linkExplode(obj, follow)` makes an object move out as far as another does (the live print rides with the nozzle, so the nozzle stays on the print). Nothing to do in a model, but keep parts grouped the way a person would take the printer apart.
- **Printing hooks** (optional): `world.printer = { volume: [x, y, z], parent, nozzle, nozzleY, setHead(X, Y), setZ(z), setBedTop(y), bedTop(), head(), park: [X, Y], wipe: [[X, Y], [X, Y]], reach?: [X0, X1, Y0, Y1], door(t) }`. `reach` (optional) keeps prints where the head may go while printing. `nozzle` is the nozzle tip's Object3D (optional; with it the print follows the nozzle in the exploded view). `parent` is the plate's Object3D (local frame: x right, y up, z to the front, origin at the centre of the plate surface); `setHead` takes G-code XY; `setZ(z)` puts the plate top z mm under the nozzle tip (`nozzleY`, world y); `door(t)` opens the door 0..1. A model with these hooks prints on the home figure and has a Vibe room; without them, both are skipped.
- **Collision rules** (models): moving parts stay inside the printer and clear of each other in every state content or the shows can set. The toolhead, over its whole travel (P2S: G-code X 0..256, Y 0..252; `setHead` clamps to it), `park` and `wipe` included, clears the chamber's walls, beams, columns, chain mount, AP board cover, cutter stopper and door. The cable chain and the PTFE tube on it stay inside the chamber (under its top rim) and clear of the toolhead's own tube, the chain mount, the AP board cover and the cutter stopper at every head position; the tube rides over the links and through the chain clip; and the chain moves smoothly with the head: on the P2S the chain's shapes are relaxed ahead of time by `tools/fit_chain.js` (`L.chainRoom` is the room it may use, `L.chainShapes` the result), which refuses to write a table with a shape outside its room or a link that jumps. The P2S table has two parts that meet at X 220 (`seamX`): near the right wall there is no room for the chain to curl round the head, so it lies another way there, and crossing X 220 swaps one shape for the other at once. A step may put the head right of the seam, but nothing that moves the head continuously (live prints, the Vibe show) may cross it: the P2S's `reach` stops at X 216. A print stays on the plate, and nothing of it shows above the nozzle.

## 6. Content

`procedures.json` (see `schema/procedures.schema.json`):

```
{ id, kind?: fix|maintenance|upgrade, family (fix only), title, summary, symptoms[], typical_codes[], difficulty: easy|moderate|advanced, minutes, tools[],
  safety: [{level: hot|power|sharp|care, text}],
  steps: [{ text (HTML: strong, em, code, br), source: "https://..." | "community: https://..." | "inferred",
            view: { cam, touch[], hot[], info[], hide[], show[], labels: [{at, text, cls}], state, note, where, anim } }],
  verify[], if_still_failing[] (ids or text), sources: [{title, url, official}], photos: [{src, alt, caption}], model_requests[] }
```

- **Procedure files and kinds.** `printer.json` `content.procedures` is one path or a list of paths (fix files, merged in order). Each section block also names a walkthrough file: `content.maintenance.procedures` holds only `"kind": "maintenance"`, `content.upgrades.procedures` only `"kind": "upgrade"`; `kind` absent means `fix`. All files share **one id space** (a bare id or `see <id>` links across files). Maintenance and upgrade walkthroughs use the exact fix format (steps, `view`, `view.state` carry-forward, photos) but have **no `family`**, **no `typical_codes`**, and need `safety`. They never appear in Fix lists, families, search-by-code, `home.common` or `home.feature`; they are reached from their task or upgrade. A task may also point at an existing fix (e.g. a cold pull), and an upgrade at an existing fix (e.g. a hotend swap).
- `engine/app.js`, `tools/build_codes.py` (fixes only), `tools/prerender_home.py` and `tools/dump_registry.js` accept a string or a list for `content.procedures`; every file listed there must hold fixes only.
- `view.state` carries forward: step N's state is defaults + step 1..N states. `where` is `printer` (default), `computer` or `phone`. Text-only printers use only `note` and `where`.
- A bare procedure id or `see <id>` in step text becomes a link. Photos live in `printers/<id>/photos/<procedure-id>/`.
- Step badge: *Official* when the URL's host is in `sources.official_hosts` (not in `community_hosts`), *Community*, *Inferred*.
- `families.json`: `{ id, title, subsystem, place?, description, procedures[], applies, official_urls[], model? }`. `applies: false` = codes for hardware this printer doesn't have. A printer that builds its families with `tools/build_codes.py` sets `place` in `build/families.raw.json`.
- **Places: 3D figures outside the step player.** `printer.json` `model.places` maps a place id to `{title, view}`. The view is a step view (`cam`, `info` / `touch` / `hot`, `show`, `hide`, `state`, `labels`) shown on its own from the default state, without `note` or `where`. A place named `printer` frames the explorers while nothing is picked. Pages use it like this:
  - The printer home has an explorer beside the search: one button per subsystem that has fixes and a place. Picking one turns the model to it and offers a jump to that subsystem's fix list. The first visit eases in from the other side of the printer, except under reduced motion.
  - Maintain and Upgrade have the same explorer, by area and by category. On Upgrade, a pick also filters the list.
  - Family, code, task, upgrade and material pages show a "where it is" figure.
  - A page finds its place from an explicit `place` field, else from the id of its subsystem, area or category: `home.subsystems[].place`, `families[].place`, `maintenance.json` `areas[].place` / `tasks[].place`, an include's `place` (all its tasks) or `places` (task id to place), `upgrades[].place`. A task without its own place uses its area's. Material pages use `content.materials.places` (`{yes, limited, no}` by AMS status). Places belong to a printer, so a `place` inside a shared maintenance file is ignored (the validator warns): give included tasks a place in the include, and a shared area one by adding an area with the same id and a `place` to the printer's own `areas`. A page with no place, or a text-only printer, shows no figure. `home.feature.photo` picks the case study photo shown beside it.
  - Figures reuse the step player's canvas, so the site keeps one WebGL context. The mouse wheel scrolls the page; drag turns the model. On touch screens the model stays still until the reader presses Rotate, so a swipe scrolls the page. Wherever the model can be turned (the step player, the Vibe room, a figure after Rotate), a one-finger swipe that starts up or down still scrolls the page and one that starts sideways turns the model; two fingers pinch to zoom and turn it.
  - The validator checks each place's view like a step view. In the built model, every highlighted part must be visible and its centre inside the frame of a wide desktop figure (about 630 x 360) and of a phone figure (343 x 258). Every place a page names must exist. A place no page shows is a warning, including one whose id a page would fall back to but an explicit `place` wins over.
- `code-index.json`: `[{c, f, u}]`. `u` is a reviewed official page and must also be cited somewhere in the printer's procedures (`tools/build_codes.py` enforces this through `build/code-links.json`).

## 7. Search and codes

One box takes codes in any grouping the printer's `codes.format` allows (non-hex stripped, uppercased, `strip_prefixes` removed) and keywords (titles, symptoms, families, message text). A code result shows the vendor's message in quotation marks with its label, the family, the fixes that list the code, the reviewed official page when there is one, and the printer's `codes.lookup` page otherwise.

## 8. Sources and labels (Maintain, Upgrade, Materials)

Shared definitions: `schema/common.schema.json`. Every task, upgrade, material and material override carries its own `sources` list, and every claim inside it cites entries of that list by id in `src`.

```
sources: [{ id, label: official|community|inferred, url?, title?, note?, checked?: "YYYY-MM[-DD]" }]   (at least one)
src:     ["source-id", ...]                                                                           (at least one)
```

- **official**: a page by the maker of the thing described, and only when that page really says it. `url` required; its host must be an official host for the item (below) and not a community host. Never label a forum, video, retailer or our own reasoning official.
- **community**: a forum thread, owner report, video, or the maintainer's own test prints, that you read. `url` required.
- **inferred**: worked out by us. `note` required: say how (for example "from the 0.4 mm nozzle range and our own test prints"). `url` optional.
- Official hosts per item: printer files use `printer.json` `sources.official_hosts` + `official_page_hosts` (minus `community_hosts`); an upgrade adds its `part_maker_hosts`; a shared maintenance file names its own `official_hosts`; a material uses its brand's `official_hosts` (`materials/index.json`) plus every printer's official hosts (a printer maker's page about generic PLA is official).
- Links: `https://` only; no affiliate, tracking or short links (`?tag=`, `ref=`, `utm_*`, `amzn.to`, `bit.ly`...); no image or PDF files on vendor CDNs (each printer's and brand's `forbidden_hosts`).
- Text fields are **plain text** (no HTML). Write short sentences in our own words; quote only on-screen labels, part names, temperatures and short error messages in quotation marks.
- A `claim` is `{ text, src }`; notes and risks are lists of claims.
- Safety: tasks, upgrades and their walkthroughs need `safety` (at least one `{level: hot|power|sharp|care, text}`). Anything with heat, mains, blades or moving parts says power off / unplug / let it cool, unless a step needs power.

## 9. Maintain: `maintenance.json` and shared tasks

Registered in `printer.json`: `"content": { "maintenance": { "file": "content/maintenance.json", "procedures": "content/procedures-maintenance.json" } }`. Schema: `schema/maintenance.schema.json`.

Top level: `{ "$schema"?, "areas": [{id, title, blurb?, place?}], "include": [{shared, skip?, procedures?, place?, places?}], "tasks": [task] }`.

```json
{
 "id": "toolhead-clean-nozzle-wiper",
 "title": "Clean the nozzle wiper",
 "summary": "Pick the filament bits off the wiper so it can clean the nozzle before each print.",
 "area": "toolhead",
 "interval": { "print_hours": 200, "months": 3, "src": ["wiki-care"] },
 "triggers": [{ "event": "symptom", "text": "When the first layer shows blobs from a dirty nozzle.", "src": ["owner-thread"] }],
 "difficulty": "easy",
 "minutes": 10,
 "tools": ["Tweezers"],
 "consumables": [{ "name": "Nozzle wiper", "origin": "official", "url": "https://...", "note": "only if worn" }],
 "safety": [{ "level": "hot", "text": "Let the nozzle cool to room temperature first." }],
 "procedure": "nozzle-wiper-clean",
 "notes": [{ "text": "A worn wiper looks flattened.", "src": ["owner-thread"] }],
 "src": ["wiki-care"],
 "sources": [
  { "id": "wiki-care", "label": "official", "url": "https://wiki.example-maker.com/...", "checked": "2026-11-30" },
  { "id": "owner-thread", "label": "community", "url": "https://forum.example-maker.com/t/..." }
 ]
}
```

- `area` must be an id in the same file's `areas`. Required: `id title summary area difficulty minutes safety src sources`, plus an `interval`, `triggers` or both, plus `procedure` or `how` (`{text, src}`, one to three sentences).
- **Interval = whichever first.** Keys `print_hours` (1-20000), `filament_kg` (0.1-1000), `days` (1-3650) or `months` (1-120; not both days and months); at least one, and its own `src`. The task is due when any limit is reached since it was last done. `triggers[].event` is `nozzle-change material-change abrasive-material after-clog after-crash after-move firmware-update error-code symptom first-use other`, with plain `text` and `src`. Triggers are shown as "also do this when...", not counted by the planner.
- `procedure` names a walkthrough in this printer of kind `maintenance` (or an existing `fix`).
- `consumables[].origin`: `official`, `third-party` or `generic`.
- **Planner** (engine): per printer, the reader enters current print hours and filament used (or the date only) and ticks "done" per task; the engine stores `{taskId: {date, hours, kg, late?}, _now: {hours, kg}}` in `localStorage` key `fixit-maint-<printer-id>` (`_now` holds the last entered readings; it can't clash with a task id because ids start with a letter or digit) (try/catch, works without it) and lists tasks as overdue, due soon or OK. Usage limits: overdue once reached, due soon in the last 10%. Time limits: overdue after the due day, due soon in the last 10% of the interval or the last 14 days, whichever is shorter (so a 7-day task is due soon only on its last day); days are added on the calendar, not as fixed 24-hour blocks. A usage task marked done before any reading was entered starts counting from the first reading entered after that (`late: {hours|kg: true}` marks it, and the page says so). Nothing leaves the browser.

**Shared tasks** live in `shared/maintenance/<id>.json` (schema `schema/maintenance-shared.schema.json`) for accessories several printers use, such as the AMS 2 Pro:

```json
{ "id": "ams-2-pro", "title": "AMS 2 Pro", "maker": "Bambu Lab",
  "official_hosts": ["bambulab.com"], "community_hosts": ["forum.bambulab.com"],
  "areas": [{ "id": "ams", "title": "AMS 2 Pro" }],
  "tasks": [ task, ... ] }
```

Shared tasks have the same fields minus `procedure` and `place` (walkthroughs and places are per printer because their 3D views are). A printer includes the file in its `maintenance.json`:

```json
"include": [{ "shared": "ams-2-pro", "skip": ["ams-task-this-printer-lacks"], "procedures": { "ams-clean-feeder": "ams-feeder-clean-walkthrough" } }]
```

A shared task without `how` must be mapped to a walkthrough in `procedures` (or skipped). Task ids must be unique across the printer's own tasks and everything it includes.

## 10. Upgrade: `upgrades.json`

Registered as `"upgrades": { "file": "content/upgrades.json", "procedures": "content/procedures-upgrades.json" }`. Schema `schema/upgrades.schema.json`. Top level: `{ "$schema"?, "upgrades": [upgrade] }`.

```json
{
 "id": "hardened-steel-hotend",
 "title": "Fit a hardened steel hotend",
 "summary": "Swap to a hardened nozzle so you can print carbon- and glass-filled filament without wearing it out.",
 "category": "nozzle",
 "improves": ["Prints abrasive filaments such as PLA-CF and PA-CF"],
 "compatibility": { "text": "Made for this printer's quick-swap hotend.", "firmware": "any", "requires": [], "conflicts": [], "src": ["store-page"] },
 "cost": { "currency": "USD", "min": 30, "max": 45, "as_of": "2026-11", "note": "maker's store price, before shipping", "src": ["store-page"] },
 "difficulty": "easy",
 "minutes": 15,
 "reversible": { "value": true, "how": "Fit the old hotend again the same way.", "src": ["wiki-swap"] },
 "warranty": { "status": "check-with-maker" },
 "parts": [{ "name": "Hardened steel hotend, 0.4 mm", "origin": "official", "url": "https://store.example-maker.com/...", "qty": 1 }],
 "procedure": "hotend-remove-refit-cold",
 "risks": [{ "text": "A hardened nozzle can need a few degrees more heat.", "src": ["owner-test"] }],
 "safety": [{ "level": "hot", "text": "Let the hotend cool to room temperature before you touch it." }],
 "src": ["wiki-swap", "store-page"],
 "sources": [
  { "id": "wiki-swap", "label": "official", "url": "https://wiki.example-maker.com/..." },
  { "id": "store-page", "label": "official", "url": "https://store.example-maker.com/...", "checked": "2026-11-30" },
  { "id": "owner-test", "label": "community", "url": "https://forum.example-maker.com/t/..." }
 ]
}
```

- `category`: `nozzle hotend plate enclosure-cooling ams-spool motion electronics camera-lighting quality-of-life other`.
- `cost` is optional (omit it rather than guess): ISO currency, `min <= max`, `as_of` not in the future.
- `reversible.value: true` needs `how`.
- `warranty.status`: `no-effect`, `may-void`, `voids` or `check-with-maker`. Anything but `check-with-maker` needs `text` and `src`, and at least one cited source must be official or community: only state what a source says.
- `parts[].origin`: `official` (its `url` must be on the printer's official hosts), `third-party`, `printed` (link the model page) or `generic`. No affiliate links.
- `part_maker_hosts`: hosts of a third-party part's maker; their docs count as official for this upgrade only.
- `procedure`: a walkthrough of kind `upgrade` (or an existing `fix`) in this printer.

## 11. Materials: `materials/` (shared) and per-printer `materials.json`

**One file per material**: `materials/<id>.json` (schema `schema/material.schema.json`), listed in `materials/index.json` (schema `schema/materials-index.schema.json`) because static hosts can't list folders. Ids: `generic-<type>` (`generic-pla`, `generic-pla-cf`) or `<brand>-<product>` (`bambu-pla-basic`). Generic types and branded products use the same format: `kind: "generic"` goes with `brand: "generic"`.

`materials/index.json`:

```
{ "brands":    [{ id, name, official_hosts[], community_hosts?[], forbidden_hosts?[] (regexes), disclaimer? }],
  "types":     [{ id: "PLA-CF", title, base?: "PLA" }],
  "materials": [{ id, file: "<id>.json", kind, type, brand, name }]   (must match the file) }
```

A material file:

```json
{
 "id": "generic-pla",
 "kind": "generic",
 "type": "PLA",
 "brand": "generic",
 "name": "Generic PLA",
 "diameter_mm": 1.75,
 "summary": "Easy, low-warp filament for most everyday prints.",
 "colour_notes": [{ "text": "Silk and glitter colours often like a slower outer wall.", "src": ["owner-test"] }],
 "nozzle_temp": { "min": 190, "max": 230, "recommended": 220, "src": ["maker-guide"] },
 "bed_temp": { "min": 35, "max": 65, "recommended": 55, "src": ["maker-guide"] },
 "plates": [{ "plate": "textured-pei", "fit": "recommended", "glue": "none", "bed_temp": { "min": 50, "max": 65, "src": ["maker-guide"] }, "src": ["maker-guide"] }],
 "chamber": { "enclosure": "open", "temp_max": 35, "note": "Open the door or lid for long prints.", "src": ["maker-guide"] },
 "cooling": { "fan_min_pct": 50, "fan_max_pct": 100, "src": ["maker-guide"] },
 "max_volumetric_speed": { "value": 21, "nozzle_mm": 0.4, "src": ["maker-guide"] },
 "drying": { "temp": 55, "hours": 8, "note": "Only if it has taken on moisture.", "src": ["maker-guide"] },
 "storage": { "text": "Keep it sealed with desiccant.", "humidity_max_pct": 20, "src": ["maker-guide"] },
 "nozzle": { "hardened_required": false, "src": ["maker-guide"] },
 "ams": { "status": "yes", "units": ["AMS 2 Pro"], "src": ["maker-guide"] },
 "density": { "value": 1.24, "src": ["maker-guide"] },
 "notes": [],
 "slicer": {
  "inherits": { "bambu-studio": "Generic PLA @System", "orcaslicer": "Generic PLA @System" },
  "settings": { "filament_type": "PLA", "nozzle_temperature": 220, "nozzle_temperature_initial_layer": 220, "textured_plate_temp": 55 },
  "src": ["maker-guide"]
 },
 "src": ["maker-guide"],
 "sources": [
  { "id": "maker-guide", "label": "official", "url": "https://wiki.example-maker.com/...", "checked": "2026-11-30" },
  { "id": "owner-test", "label": "community", "url": "https://forum.example-maker.com/t/..." }
 ]
}
```

- Required: `id kind type brand name summary nozzle_temp bed_temp src sources`. Leave out any block you can't source; never fill it with a guess labelled official.
- Units: degrees C, hours, mm3/s, g/cm3, percent. Ranges need `min <= recommended <= max`; nozzle 150-450, bed and plate 0-150, chamber 0-120, drying 30-150 C for 0.5-72 h and below the nozzle minimum.
- `plates[].plate`: `textured-pei smooth-pei cool-plate cool-plate-supertack engineering-plate glass other` (Bambu's "High Temp Plate" is `smooth-pei`); `fit`: `recommended ok not-recommended`; `glue`: `none optional recommended required`.
- `chamber.enclosure`: `open` (door/lid open helps), `either`, `closed` (enclosure needed), `heated`.
- `nozzle.hardened_required`: true for abrasive (CF/GF) types when the source says so; the validator warns when a `-CF`/`-GF` type says false.
- `ams.status`: `yes limited no unknown` for automatic material systems and similar feeders, with `units` naming which.
- `type` must be in `materials/index.json` `types`; add a type there when you need one.

**Per-printer file** `printers/<id>/content/materials.json` (schema `schema/printer-materials.schema.json`), registered as `"materials": { "file": "content/materials.json" }`:

```json
{
 "show": "all",
 "hide": ["generic-pa-cf"],
 "overrides": [{
  "material": "generic-pla",
  "fit": { "value": "recommended", "src": ["printer-guide"] },
  "cooling": { "fan_min_pct": 60, "fan_max_pct": 100, "src": ["printer-guide"] },
  "slicer": {
   "inherits": { "bambu-studio": "Generic PLA @BBL P2S" },
   "compatible_printers": { "bambu-studio": ["Bambu Lab P2S 0.4 nozzle"] },
   "settings": { "nozzle_temperature": 215 },
   "src": ["slicer-presets"]
  },
  "sources": [
   { "id": "printer-guide", "label": "official", "url": "https://wiki.example-maker.com/..." },
   { "id": "slicer-presets", "label": "community", "url": "https://github.com/...", "note": "preset name as listed in the slicer's own profile files" }
  ]
 }]
}
```

- `show`: `"all"` (then optional `hide`) or a list of material ids. `fit.value`: `recommended ok limited not-recommended`.
- An override block (`nozzle_temp bed_temp plates chamber cooling max_volumetric_speed drying nozzle ams notes`) **replaces** the shared block of the same name. `slicer.inherits` and `compatible_printers` replace per slicer; `slicer.settings` **merge** key by key over the material's. An override's `src` ids refer to its own `sources`.
- **Slicer export** (engine): build a user filament preset per slicer (`bambu-studio`, `orcaslicer`): `{ "type": "filament", "name": "<material name> (<printer short name>) - Layer x Layer", "inherits": <inherits>, "from": "User", "instantiation": "true", "compatible_printers": [...], <each setting as a one-item string list, e.g. "nozzle_temperature": ["220"]> }`. Offer it only when `inherits` is known for that slicer. Settings keys are the slicers' own, from an **allow-list** with a range per key (`tools/validate.py` `SLICER_*`, mirrored in the schema and in the engine, which drops anything else before showing or exporting): `filament_type`, `filament_vendor`, `nozzle_temperature*`, `<plate>_plate_temp[_initial_layer]`, `chamber_temperature(s)`, fan and slow-down settings, `filament_max_volumetric_speed`, `filament_flow_ratio`, `filament_density`, `filament_diameter`, `filament_cost`, `temperature_vitrification`, `filament_soluble`, `filament_is_support`. No G-code key is ever accepted. `name`, `inherits`, `from`, `type`, `version`, `instantiation`, `setting_id`, `filament_settings_id`, `filament_id`, `compatible_printers`, `user_id`, `updated_time` are reserved for the engine. The engine also adds `filament_settings_id` (the preset name) and a `filament_notes` entry marking it an unofficial starting point; booleans export as `"1"`/`"0"`. For a branded product `<material name>` is `<brand name> <name>`. Section 2 forbids download links, so show the JSON in a code block with a Copy button and tell the reader to save it as `<name>.json` and import it (File > Import > Import Configs). The engine has a Blob download button that appears only when the page carries `<meta name="lxl:downloads" content="on">` (`tools/make_standalone.py --allow-downloads`, off by default); it stays off for the Artifact host and needs a maintainer decision before it is turned on anywhere.
- **Known gap:** Bambu's P2S presets keep some settings (`nozzle_temperature`, `nozzle_temperature_initial_layer`, `filament_max_volumetric_speed`, ...) as one value per extruder variant (3 for the P2S: Direct Drive Standard / High Flow / E3D High Flow). The export writes one-item lists; whether both slicers apply a one-item value to every variant on import is untested.
- The validator checks `nozzle_temperature*` against the effective nozzle range, `*_plate_temp*` against 0..bed max (0 means "plate not supported"), `filament_max_volumetric_speed` 0.5-100, and warns when `filament_type` differs from `type`.

## 12. What the validator checks for sections 8-11

`python3 -I tools/validate.py --warn` must end with 0 errors and 0 warnings. On top of sections 1-7: every new file against its schema; procedure kinds match their file, walkthroughs have no family or codes and do have safety, families and `home` name fixes only, all procedure files share one id space and get the full view/state/anchor checks (the 3D checks run on the merged set); task, upgrade, material, brand, type and area ids are unique and every reference resolves (areas, includes, skips, include procedure maps, `procedure`, `show`, `hide`, override `material`, index entries and files both ways); intervals and temperature ranges are sane; every `src` id exists in its item's `sources` (an uncited source is a warning); official labels sit on official hosts; no affiliate or short links; plain text only; the maker's error messages only inside quotation marks; and the repository-wide host, image and privacy scans (sections 1 and 5) cover `materials/` and `shared/` like everything else (brand `forbidden_hosts` included).

## 13. Prints, the live print and the Vibe room

- **Prints** (`engine/prints/*.js`, listed in `engine/prints/index.json`): original, generic objects only (useful tools, organisers, simple humanoid toys, industrial parts). Never a copy of an existing model, character, mascot or brand (no benchmark boats, no licensed toys, no logos or text). Each file calls `PrintLibrary.add({ id, title, category: tools|toys|organisers|industrial, blurb, build(K) })`; `build` returns upright solids from the kit in `engine/printkit.js` (units mm, print frame x right, y to the back, z up, origin at the plate centre). `node tools/check_prints.js --list` (run by `tools/validate.py`): everything stands on the plate or on material of another solid (not over a hole), fits 190 x 190 x 150 mm, at most 24 solids and 9000 triangles, unique ids, a plain one-sentence blurb of 140 characters or fewer, no en or em dashes. Colours are AMS slots 0-3; a print picks one, a solid can name another for a detail.
- **Live print** (home figure): after the model, the engine loads `printkit.js`, `printsim.js` and the prints, picks one at random and prints it, then another. Picking a part pauses it, with the bed left under the print; the whole printer again rejoins the print. A tag in the stage's top-left corner names the print and its progress, and a Pause / Resume button. The reader's choice is kept for the visit (sessionStorage). Reduced motion: a still print, half done, and no button. A paused print draws nothing: viewer tickers return false when they changed nothing. It renders at 30 frames a second at most (24 on touch screens) and stops when the figure is off screen.
- **Vibe room** (`#<id>--vibe`, an Easter egg linked from the masthead): the model goes through load filament, heat, level, purge and wipe, print, cool down and take it off, then starts again with another print. Five tracks from `media/vibe/tracks.json` (`{ credit, tracks: [{ id, title, style, bpm?, composer?, mood, file, length?, loop? }] }`, mood one of `deep moon drive rise day`); each track sets the scene colour, the page accent and the chamber lamp, and the lamp follows the bass while it plays. Music never starts by itself. The picked track loops until another is picked: with Web Audio, the decoded file loops at exact sample points between `loop` `[start, end]` (seconds of the file) or over the whole file, so there is no gap; `tools/make_vibe_loop.py` makes a loop file and its `loop` from a one-cycle master. Loop points are snapped to whole frames of the decoded audio, so every pass plays the same samples at any output rate. `length` is the loop's length in whole seconds, shown before the file loads. Without Web Audio, when the host refuses `fetch()` or Web Audio can't decode the file, and on iPhones and iPads before iOS 16.4 (no `navigator.audioSession`; they mute Web Audio when the ringer is off), an `<audio>` element plays it and jumps back at the loop's end; only that element answers media keys and lock-screen controls. When the system stops the sound (a call, another app), the player shows Play and keeps its place. The time shown and the lamp keep up while the 3D view is off screen. "Pause scene" holds the show, the view's own animation included, and a view the reader turned to stays until "Run scene"; Reset view flies back to the show. Reduced motion (even when turned on later) starts it held, with no camera drift and no lamp pulse. Music must be original work under CC BY 4.0 or CC0, or a new recording of a public-domain score, credited in `tracks.json`, `THIRD_PARTY_NOTICES.md` and on the About page.
