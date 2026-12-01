# Materials

Filament profiles shared by every printer: one `<id>.json` per material (a generic type such as `generic-pla`, or a
branded product), listed in `index.json` with the brands and material types. Each printer lists and adjusts them in
its own `printers/<id>/content/materials.json`.

Format: `docs/CONTRACT.md` section 11 and `schema/material.schema.json`. Every value carries a source
(official, community or inferred). Check with `python3 -I tools/validate.py --warn`.
