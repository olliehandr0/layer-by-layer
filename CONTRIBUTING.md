# Contributing to Layer × Layer

Thank you for helping. Corrections from people who have done the repair are the most useful thing you can send: a wrong screw size, a missing step, a menu that moved in new firmware, a part in the wrong place on the model. Maintenance tasks, upgrades and filament profiles are welcome too (see [Maintain, Upgrade and Materials](#maintain-upgrade-and-materials)). Fixes for a printer the guide doesn't cover yet are welcome as well: see [Add a new printer](#add-a-new-printer).

## Ground rules

1. **Our own words only.** Write every step yourself. Don't paste text from the maker's wiki, manuals, forum posts or videos. The only things you may quote are error codes, short error messages (in quotation marks), on-screen labels, part names, screw sizes and temperatures.
2. **No manufacturer images.** No photos, screenshots, diagrams, logos or traced drawings from a printer maker, whether added as files or linked. Don't link image or PDF files on the maker's servers or CDNs (for the P2S: `bblmw.com`, `bblcdn.com`, image URLs on `bambulab.com`; each printer lists its own in `printer.json` `sources.forbidden_hosts`). Link the **page** instead.
3. **No scrapers.** Don't add scripts that download or mirror a maker's websites. Look up pages by hand and link them.
4. **No branding on the model.** A 3D model carries no maker logo, wordmark (for the P2S: "Bambu Lab", "AMS 2 PRO") or certification label. A plain model name and generic safety marks are fine.
5. **No personal data.** No serial numbers, IP addresses, access codes, owner names, e-mail addresses, room photos or anything else that identifies a person or a printer. Write for any owner of that printer.
6. **Every step needs a source label** in its `source` field:
   - an `https://` URL of the official page the step is based on (shown as *Official* when its host is in the printer's `sources.official_hosts`, for the P2S `wiki.bambulab.com` and `bambulab.com`),
   - `community: <link>` for an owner report, forum thread or video you checked (shown as *Community*),
   - `inferred` when the step is this guide's own reasoning (shown as *Inferred*).
7. **Safety first.** Say when the printer must be off and unplugged, when parts are hot, and when a blade is involved. If a step can damage the printer, say how to avoid it.

## Sign your commits (DCO)

This project uses the [Developer Certificate of Origin](https://developercertificate.org/). Add a sign-off line to every commit to certify that you wrote the change or have the right to submit it under the project's licences:

```sh
git commit -s -m "Fix the screw size in hotend-fan-replace step 4"
```

This adds `Signed-off-by: Your Name <you@example.com>` to the message. Pull requests with unsigned commits can't be merged.

By contributing you agree that code is licensed under MIT and content (printer manifests, procedures, families, maintenance tasks, upgrades, material profiles, step text, photos, screenshots) under CC BY 4.0. Don't change a printer's vendor data folder (for the P2S `printers/bambu-p2s/data/bambustudio-hms/`, Bambu Studio's AGPL-3.0 file): it is kept unmodified.

## Add or change a procedure

Each printer's procedures live in `printers/<id>/content/procedures.json`, an array of objects (the full field list is `schema/procedures.schema.json`). This example is from the P2S:

```json
{
  "id": "hotend-fan-clean-reseat",
  "family": "hotend-fan",
  "title": "Clean and reseat the hotend fan",
  "summary": "One or two sentences on what this fixes and how.",
  "symptoms": ["Hotend fan speed warning"],
  "typical_codes": ["0300-0300-0001-0001"],
  "difficulty": "moderate",
  "minutes": 20,
  "tools": ["H1.5 hex key"],
  "safety": [{ "level": "power", "text": "Switch off and unplug the printer first." }],
  "steps": [
    {
      "text": "Take off the toolhead <strong>front cover</strong> and hang it on the X rod.",
      "source": "https://wiki.bambulab.com/en/p2s/...",
      "view": {
        "cam": "toolheadWide",
        "touch": ["toolhead.frontCover"],
        "labels": [{ "at": "toolhead.frontCover", "text": "pull from the lower sides", "cls": "touch" }],
        "state": { "door": "open", "frontCover": "hanging", "head": "front" },
        "note": "front cover hung on the X rod",
        "where": "printer"
      }
    }
  ],
  "verify": ["The warning doesn't come back after a print."],
  "if_still_failing": ["hotend-fan-replace"],
  "sources": [{ "title": "P2S hotend fan page", "url": "https://wiki.bambulab.com/en/p2s/...", "official": true }]
}
```

- `id` uses lowercase letters, digits and hyphens. Never rename an existing id: links and the code index use it.
- `difficulty` is `easy`, `moderate` or `advanced`. `safety[].level` is `hot`, `power`, `sharp` or `care`.
- Step `text` may use `<strong>`, `<em>`, `<code>` and `<br>` only. A bare procedure id in the text (`see hotend-remove-refit-cold`) becomes a link.
- `view.cam` is a camera preset from the printer's `printer.json` `model.camera.presets` (P2S: `overview`, `ams`, `screen`, `toolheadWide`, `toolheadClose`, `toolheadRear`, `nozzle`, `rear`, `buffer`, `amsRear`, `toolheadTop`, `front`, `chamber`, `bed`, `left`, `right`, `top`, `underside`, `usb`, `leftSide`, `testOverview`), a part such as `"chassis.mcBoard"`, or `{ "t": [x, y, z], "d": [dx, dy, dz], "r": distance }` in millimetres.
- `touch` (amber, hands go here), `hot` (red) and `info` (cyan) list parts. `hide` hides parts for this step; `show` reveals parts that are hidden by default (the inlet plug, hand tools, the paper strip, the leftover print).
- `view.state` changes the printer for this step and every later step of the same procedure. The keys and values are the printer's `printer.json` `model.state`; for the P2S (see `docs/CONTRACT.md`, section 5): `power`, `door`, `topLid`, `rearPanel`, `sidePanel`, `printerPose`, `head`, `bed`, `plate`, `frontCover`, `housing`, `hotend`, `sock`, `smallCover`, `toolheadTube`, `cutter`, `extruder`, `amsLid`, `ams`, `externalSpool`, `usbDrive`, `e1`, `exhaustFan` and `screen` (`"off"` or `{ "path": ["Settings", "Calibration"], "tap": "Start" }`). Start each procedure by setting `power` and `door`. When a step removes a part the reader is holding, show the part on that step and remove it on the next one.
- `view.where` is `printer` (default), `computer` or `phone`.
- For a printer with a `build` section (the P2S), add the procedure id to its family only through the build: run `python3 -I tools/build_codes.py --printer bambu-p2s` after editing, which also updates `families.json` and `data/code-index.json`. Other printers edit `content/families.json` directly.
- Text-only printers use only `view.where` and `view.note`; the other view fields need a 3D model.

## Maintain, Upgrade and Materials

These three sections use the same rules as fixes, with one difference: every task, upgrade and material has its own `sources` list, and every claim inside it (an interval, a temperature, a risk, a warranty status) points at one or more of those sources by id in `src`. The formats are in `docs/CONTRACT.md` sections 8-12 and the schemas in `schema/`.

### Sources and labels

```json
"sources": [
  { "id": "wiki-lube", "label": "official", "url": "https://wiki.bambulab.com/en/p2s/maintenance/...", "title": "P2S: lubricate the X, Y and Z axes", "checked": "2026-11-30" },
  { "id": "owner-thread", "label": "community", "url": "https://forum.bambulab.com/t/...", "title": "Squeaking after 100 h" },
  { "id": "our-estimate", "label": "inferred", "note": "Bambu gives no interval; twice a year is our cautious starting point." }
]
```

- **official**: only when the maker's own page really says it. The URL must be on an official host (the printer's `sources.official_hosts`, a shared file's `official_hosts`, a brand's `official_hosts` in `materials/index.json`, or an upgrade's `part_maker_hosts`). A forum, video, retailer or slicer repository on GitHub is never official, even when the maker wrote it.
- **community**: a forum thread, owner report, video or your own test prints that you read or did. Link it.
- **inferred**: our own reasoning. Add a `note` that says how you got there. Use this whenever the maker gives no number: for example "Bambu says *periodically*; every 14 days is our middle ground".
- Give every source a short `title` and, for pages you read, the date you `checked` it. No affiliate, tracking or short links. Text fields are plain text (no HTML).
- Read pages one at a time and write in your own words. Don't bulk-download or query the maker's sites or lookup services, and don't add their images.

### Add a maintenance task

Tasks live in `printers/<id>/content/maintenance.json` (`areas`, `include`, `tasks`). A task needs `id`, `title`, `summary`, `area`, `difficulty`, `minutes`, `safety`, `src`, `sources`, an `interval` and/or `triggers`, and either `procedure` (a walkthrough) or a short `how`.

- `interval` means "whichever comes first": any of `print_hours`, `filament_kg`, and `days` or `months`, with its own `src`. Only use a number the source gives; if you work one out (for example hours from "monthly at 5 hours a day"), label that source *inferred* and explain it in `note`.
- `triggers` are events such as `material-change` or `after-clog` ("also do it when...").
- Prefer pointing `procedure` at an existing fix (a cold pull, rod lubrication) over writing a second copy. A new walkthrough goes in `content/procedures-maintenance.json` with `"kind": "maintenance"`: same step and `view` format as a fix, no `family` or `typical_codes`, and a `safety` list.
- Tasks for an accessory several printers use (an AMS) go in `shared/maintenance/<id>.json`, without `procedure`. A printer pulls them in through `include` in its own `maintenance.json`, can `skip` tasks it lacks, and maps shared tasks to its own walkthroughs in `include.procedures`.

### Add an upgrade

Upgrades live in `printers/<id>/content/upgrades.json`. Say honestly what it improves, what it needs (`compatibility`, with firmware if it matters), whether it can be undone (`reversible`), what it does to the warranty and what can go wrong (`risks`).

- `warranty.status` stays `check-with-maker` unless a source you cite says otherwise.
- `cost` is optional: leave it out rather than guess. When you add it, give the currency and the month you saw the price (`as_of`).
- `parts[].origin` is `official`, `third-party`, `printed` or `generic`. For a printed part, link the model page (not the file), name the creator and check its licence on the page. Don't copy model files or images.
- A walkthrough goes in `content/procedures-upgrades.json` with `"kind": "upgrade"`, or `procedure` points at an existing fix.

### Add a material

Shared profiles live in `materials/<id>.json`, one file per material, and must be listed in `materials/index.json`. Ids are `generic-<type>` or `<brand>-<product>`. A new brand goes in `index.json` `brands` with its official hosts and a short trademark `disclaimer`.

- Required: `id kind type brand name summary nozzle_temp bed_temp src sources`. Leave out any block you can't source; never fill it with a guess labelled official.
- The printer's own values (a cap on bed temperature, a slicer preset that exists only for that printer) go in `printers/<id>/content/materials.json` as an `override`. An override block replaces the shared block of the same name; `slicer.settings` merge key by key.
- `slicer.inherits` names a preset that ships with the slicer (check the name in the slicer's own profile files). `slicer.settings` use the slicer's own key names, for example `nozzle_temperature`, and only change what you have a source for. The validator checks the values against the sourced ranges.
- Your own test prints count as a *community* source: say which printer, nozzle and plate, and when.

## Add your own photos

Photos of your own printer are welcome in `printers/<id>/photos/<procedure-id>/`, listed in the procedure's `photos` field with `src`, `alt` and an optional `caption`. They are licensed CC BY 4.0 like the rest of the content, so only add photos you took.

- Remove hidden data first. Phones store GPS location, camera model and dates inside the file. `tools/validate.py` rejects any image that still has EXIF, XMP, IPTC or comment data. One way to strip it, keeping only the pixels:
  `python3 -c "from PIL import Image, ImageOps; im=ImageOps.exif_transpose(Image.open('in.jpg')).convert('RGB'); c=Image.new('RGB', im.size); c.putdata(list(im.getdata())); c.save('out.jpg', quality=88)"`
- Blur serial numbers, QR codes and access codes on labels, and crop out faces, hands where you can, and anything else in the room.
- No manufacturer photos, logos or screenshots of their website.

## Add a part to the 3D model

A printer's own modules live in `printers/<id>/model/`; modules more than one printer uses live in `parts/` (the AMS 2 Pro and AMS HT). Each registers a builder on `window.PrinterModel` (for the P2S `buildChassis`, `buildToolhead`, `buildAMS`, `buildAMSHT`, `buildAccessories`) that returns `{ group, parts, anchors, applyState, stateKeys }`, and is listed in `printer.json` `model.scripts` in load order. See `docs/CONTRACT.md`, section 5.

- Units are millimetres. +X is right when you face the printer, +Y is up, +Z points out of the front. The floor is y = 0.
- Give every new part a key in `parts`, its own material (so highlighting it doesn't light up other parts), an anchor of the same name at its visual centre and a short comment saying what it is and what its placement is based on (an official page you read, or "approximate").
- Don't move existing parts: the layout was fitted to a real printer, and content depends on it. Keep every existing part key and anchor working.
- `applyState(state)` handles only the keys the module lists in `stateKeys`. It must be instant and give the same result when called twice.
- Keep the whole model under its `model.triangle_budget` (P2S: 400,000 triangles).

## Add a print

The printer models print things on the home page and in the Vibe room. A print is a few lines of code built from simple shapes. See the comment at the top of `engine/printkit.js`, copy a print from `engine/prints/`, and keep it original: a generic tool, organiser, toy or part you designed, never a copy of an existing model, character or brand. Add your file to `engine/prints/index.json`, then run `node tools/check_prints.js --list`. It checks that everything stands on the plate and fits the printer.

## Add a new printer

Every printer is one folder in `printers/`. The engine, the search, the code pages and the checks are shared, so a new printer is mostly writing.

```sh
python3 tools/new_printer.py                      # asks for the maker, the model and an id
python3 tools/new_printer.py --maker "Acme" --model "X1" --id acme-x1 --github your-name --yes
```

This copies `printers/_template/` (a text-only printer with one example fix) to `printers/<id>/` and adds it to `printers/index.json`. Then fill in `printer.json` (official hosts, code format, home-page texts) and write fixes in `content/procedures.json`.

### Tiers

| Tier | `status` | What it has | Review |
|---|---|---|---|
| 1. Text-only | `text-only` | Procedures and families. Steps show as text with an empty-state panel instead of the 3D view | Validator passes; a maintainer reads a sample of steps against the sources |
| 2. With error codes | `text-only` | Also `data/code-index.json`, and optionally the maker's message table in `data/<source>/` with its licence and `SOURCE.md` | Plus a check that the data's licence allows redistribution |
| 3. Complete | `complete` | Also a 3D model in `model/` (and shared `parts/`), with camera presets and a state vocabulary in `printer.json` | Plus the validator's model checks, and screenshots of a few procedures at desktop and phone width |

Start at tier 1. A printer that isn't ready for readers yet can use `in-progress`.

### Maintainers

Each printer folder needs at least one maintainer: someone who owns that printer and reviews changes to its folder. List them in `printer.json` `maintainers` and add the folder to `.github/CODEOWNERS`. The project maintainers review changes to `engine/`, `parts/`, `schema/` and `tools/`. If a printer has had no maintainer for a long time, its status may go back to `in-progress`.

### Labelling rules

- Every step carries an honest source label. *Official* only when the step really follows the linked official page. *Community* links the owner report you checked. *Inferred* when the step is reasoning: yours, or an AI tool's that you checked.
- Content drafted with AI help is labelled the same way: an AI is never a source. Every step it wrote is *Inferred* unless you checked it against a page you then link. Say in the pull request that AI was used (see `docs/GENERATE_WITH_AI.md`).
- Quote the maker's error messages only in quotation marks. Name the printer as owners say it, and never call the guide official.
- Mark hardware the printer doesn't have with `applies: false` on its family, so readers aren't sent to fix parts they don't own.

### Legal rules

- Only your own words, your own photos and data whose licence allows redistribution. The rules under [Ground rules](#ground-rules) apply to every printer.
- A maker's error table or other data goes in its own folder, unmodified, with its licence file and a `SOURCE.md` (where it comes from, which version or commit, its SHA-256, its licence). Name them in `printer.json` `codes.messages`, and add an entry to `THIRD_PARTY_NOTICES.md`. If you can't find a licence that allows it, don't add the data: codes and links in `code-index.json` are enough.
- Fill in the printer's trademark notice (`printer.json` `disclaimer`) and its `sources.forbidden_hosts` (the maker's image and CDN hosts).
- Don't add scrapers or downloaded copies of the maker's pages, manuals or firmware.

## Before you open a pull request

```sh
python3 -I tools/validate.py --warn     # must print "0 errors"
python3 -I tools/prerender_home.py      # if you changed site.json or the default printer's home: refresh the static home page
python3 -I tools/make_standalone.py     # then serve dist/ and click through the fix you changed
```

Add `--printer <id>` to check one printer. `tools/validate.py` needs Node.js for printers with a 3D model. It builds the model, applies each step's state and checks that every highlighted part is visible, that every id and part key resolves, and that the legal and privacy rules above hold. If you think a rule is wrong for your change, explain why in the pull request rather than working around the check.
