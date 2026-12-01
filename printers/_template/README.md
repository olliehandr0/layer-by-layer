# Printer folder

This folder holds one printer's part of the guide. It starts as a **text-only** printer: fixes as numbered
steps, with no 3D model. Everything here is data; the shared engine in `engine/` renders it.

Made from `printers/_template/` by `tools/new_printer.py`. See `CONTRIBUTING.md` ("Add a new printer") and
`docs/CONTRACT.md` for the formats (sections 8-11 for Maintain, Upgrade and Materials), and `docs/GENERATE_WITH_AI.md` if an AI coding agent helps you.

| File | What goes in it |
|---|---|
| `printer.json` | Name, maker, status, maintainers, home-page texts, error-code format, data paths, official hosts |
| `content/procedures.json` | The fixes. Every step needs a `source`: an official `https://` URL, `community: https://...` or `inferred` |
| `content/families.json` | Fix families (groups of procedures) and the official pages for each |
| `content/maintenance.json` | Maintain: tasks with intervals (whichever comes first), triggers and sources; can include shared tasks from `shared/maintenance/` |
| `content/procedures-maintenance.json` | Walkthroughs for maintenance tasks: the fix format with `"kind": "maintenance"` and no family |
| `content/upgrades.json` | Upgrade: mods and part swaps with compatibility, cost, warranty, parts, risks and sources |
| `content/procedures-upgrades.json` | Walkthroughs for upgrades: `"kind": "upgrade"`, no family |
| `content/materials.json` | Materials: which shared `materials/` profiles this printer lists, and its own adjustments |
| `data/code-index.json` | Optional: error code -> family -> official page. Codes and ids only, never the maker's message text |
| `data/<source>/` | Optional: the maker's error-message table, unmodified, with its `LICENSE` and a `SOURCE.md` (where, which version, SHA-256, licence). Name them in `printer.json` `codes.messages` |
| `photos/<procedure-id>/` | Optional: your own photos, metadata stripped (see `CONTRIBUTING.md`) |
| `model/` | Later, optional: 3D model scripts. List them in `printer.json` `model.scripts` and set `status` to `complete` |

Check your work with `python3 -I tools/validate.py --printer <this-folder-name>`.
