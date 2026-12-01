# Adding content with an AI coding agent

You can use an AI coding agent to draft a printer folder, or maintenance tasks, upgrades and material profiles. This page is written for you **and** for the agent: give the agent this file, `CONTRIBUTING.md` and `docs/CONTRACT.md`, and tell it which printer you own. You stay responsible for what gets submitted: check every step, and say in the pull request that an AI helped.

## What the agent may and may not do

- Work only inside `printers/<id>/` (and `printers/index.json`, `.github/CODEOWNERS`), plus `materials/` and `shared/maintenance/` when adding a material or a shared accessory task. Don't change `engine/`, `parts/`, `schema/`, `tools/` or another printer's folder in the same pull request.
- Write every step in its own words. Never paste text from the maker's manuals, wiki, forum posts or videos. Quote only error codes, short error messages (in quotation marks), on-screen labels, part names, screw sizes and temperatures.
- **An AI model is never a source.** A step's `source` is an official page URL the owner has opened and checked, `community: <url>` for an owner report the owner has read, or `inferred`. When in doubt, use `inferred`.
- Maintain, Upgrade and Materials use per-item `sources` with a `label` (`official`, `community`, `inferred`) and `src` ids on every claim (`docs/CONTRACT.md` section 8). `official` only when the maker's page, on an official host, says it; `inferred` always gets a `note` saying how it was worked out. An AI's own estimate is `inferred` at best.
- Don't invent URLs. Only use links the owner gave you or that you fetched and read. A made-up link is worse than `inferred`.
- Don't download, scrape or mirror the maker's websites, images, PDFs or firmware, and don't add scripts that do. Don't link image or PDF files on the maker's CDN; link the page.
- Add vendor data (an error-message table) only if the owner has confirmed its licence allows redistribution. Keep it unmodified in `data/<source>/` with its licence and a `SOURCE.md`, and name both in `printer.json` `codes.messages`.
- No personal data: no serial numbers, IP addresses, access codes, names, e-mail addresses or local paths, even from the owner's own printer or logs.
- Never invent numbers: no made-up maintenance intervals, temperatures, prices, slicer preset names or warranty statements. Leave the field out (cost, density, a whole material block) or mark the reasoning `inferred`. Keep `warranty.status` at `check-with-maker` unless a cited page says otherwise.
- Read pages one at a time. Don't bulk-query lookup services or store pages.
- Safety first: say when the printer must be off and unplugged, when parts are hot, when a blade is involved, and how to avoid damage.

## Steps

1. **Scaffold.** Run `python3 tools/new_printer.py --maker "<Maker>" --model "<Model>" --id <id> --yes`. The id is lowercase words joined by single hyphens (for example `acme-x1`).
2. **Manifest.** In `printers/<id>/printer.json` set `sources.official_hosts` (the maker's support and wiki hosts), `sources.forbidden_hosts` (regexes for the maker's image/CDN hosts), the `codes.format` the printer shows (`lengths` in hex digits, `group`, an `example`), `home.headline`, `home.lede`, `home.subsystems` and the `disclaimer`. Leave `model` out: the printer is text-only.
3. **Families.** In `content/families.json`, group fixes by what fails (`nozzle-clog`, `bed-adhesion`, `wifi`), each with a `subsystem` from `home.subsystems` and the official pages for it.
4. **Procedures.** In `content/procedures.json`, write the fixes the owner most often needs. One action per step, in the order a person does it, with tools, minutes, difficulty and safety notes. Steps use only `text`, `source` and `view: {where, note}`. List the codes each fix handles in `typical_codes`, and add their families to `data/code-index.json` (`{"c": "<hex>", "f": "<family>", "u": ""}`).
5. **Check.** Run `python3 -I tools/validate.py --printer <id> --warn` until it prints `0 errors, 0 warnings`. Then serve the repository (`python3 -m http.server`) and open `#<id>` to click through each fix.
6. **Review with the owner.** Go through every step together. Change a step's source to an official URL only for steps the owner has checked against that page.
7. **Pull request.** Fill in the template: which tier, what the owner checked, and that AI was used. Add the owner as the folder's maintainer in `printer.json` and `.github/CODEOWNERS`.

## Maintain, Upgrade and Materials

8. **Maintenance.** Add tasks to `content/maintenance.json`, registered in `printer.json` as `content.maintenance`. Point `procedure` at an existing fix when there is one; otherwise write a walkthrough with `"kind": "maintenance"` in `content/procedures-maintenance.json`, or a one-to-three-sentence `how`. Accessory tasks shared between printers go in `shared/maintenance/<id>.json` and are pulled in with `include`.
9. **Upgrades.** Add them to `content/upgrades.json` (`content.upgrades`), walkthroughs with `"kind": "upgrade"` in `content/procedures-upgrades.json`. Printed parts link the model page and name the creator and licence.
10. **Materials.** Reuse the shared profiles in `materials/`; add this printer's differences as `overrides` in `content/materials.json` (`content.materials`). Only add a new `materials/<id>.json` (and its `index.json` entry) for a material that isn't there yet. Slicer `inherits` names must be real presets from the slicer's own profile files.
11. **Check** with `python3 -I tools/validate.py --warn`, then open `#<id>--maintain`, `#<id>--upgrades` and `#<id>--materials` and click through.

## Prompt you can start from

> I own a <Maker> <Model>. Read CONTRIBUTING.md, docs/CONTRACT.md and docs/GENERATE_WITH_AI.md in this repository and follow them exactly. Scaffold a text-only printer folder for it with tools/new_printer.py, then draft families and procedures for these problems: <list>. Use only these official pages as sources: <links>. Mark every step you can't tie to one of those pages as "inferred". Don't fetch images or add vendor data. Run tools/validate.py --printer <id> until it passes, then list every step whose source is "inferred" so I can check it.

For maintenance, upgrades or materials:

> Read CONTRIBUTING.md (section "Maintain, Upgrade and Materials"), docs/CONTRACT.md sections 8-12 and docs/GENERATE_WITH_AI.md. Add maintenance tasks for my <Maker> <Model> from these official pages: <links>. Give every interval and step a source with an honest label; where the maker gives no number, use "inferred" with a note, or leave the interval out and use triggers. Reuse existing fixes as walkthroughs where they fit. Run tools/validate.py --warn until it passes, then list every inferred value so I can check it.
