## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

Printer(s): <!-- e.g. bambu-p2s, or "engine" -->

## Checklist

- [ ] `python3 -I tools/validate.py --warn` prints `0 errors`
- [ ] Every new or changed step is in my own words and has a source label (official URL, `community: <url>` or `inferred`)
- [ ] No manufacturer text, images, logos or CDN links; no scrapers
- [ ] No personal data (serials, IP addresses, access codes, names, e-mail addresses, local paths); photos have their metadata stripped
- [ ] Every commit is signed off (`git commit -s`, DCO)
- [ ] I clicked through the changed fixes in a browser (desktop and phone width)

## For a new printer

- [ ] Tier: <!-- 1 text-only / 2 with error codes / 3 complete -->
- [ ] `printer.json` lists a maintainer, and `.github/CODEOWNERS` has the folder
- [ ] Vendor data (if any) is unmodified, with its licence file and `SOURCE.md`, and listed in `THIRD_PARTY_NOTICES.md`

## AI assistance

- [ ] No AI tool was used, **or** it was, following `docs/GENERATE_WITH_AI.md`, and I checked every step it wrote
