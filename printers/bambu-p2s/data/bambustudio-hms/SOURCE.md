# Source of hms_en_22E.json (printer: bambu-p2s)

| | |
|---|---|
| Repository | https://github.com/bambulab/BambuStudio |
| File path | `resources/hms/hms_en_22E.json` (22E is the P2S serial-number prefix in Bambu Studio's `resources/printers/N7.json`) |
| Commit | `67050fc0709461b59af79f715f4f679d2ca83896` (the latest commit on `master` that touched this file when it was fetched) |
| Commit date | 2025-10-14T10:04:48Z (committer), 2025-10-10T09:04:18Z (author), message "ENH: update HMS for 22E" |
| Pinned URL | https://raw.githubusercontent.com/bambulab/BambuStudio/67050fc0709461b59af79f715f4f679d2ca83896/resources/hms/hms_en_22E.json |
| Git blob SHA-1 | `c3f7417cc79d5761487ba1cf95b27ae5721bd56a` (matches the GitHub contents API at that commit) |
| SHA-256 | `87426021aea2bd4e8d721e46e1c86808fd7c6fc06f52baf6d952ead9e8d14d1e` |
| Size | 1,083,628 bytes |
| Table version | `"ver": 202510142200`, 4,455 `device_hms` codes (16 hex) and 595 `device_error` codes (8 hex) |
| Fetched | 2026-11-29 |

**Licence: AGPL-3.0, unmodified, aggregated separately from this project's MIT/CC content.**

`LICENSE` in this folder is the AGPL-3.0 text from the BambuStudio repository's `LICENSE` file at the same commit.

This file is kept exactly as published: no edits, no reformatting, no merging into the project's own files. The guide reads it at run time to show Bambu Lab's message for a code. The project's own code-to-fix mapping lives in `printers/bambu-p2s/data/code-index.json` (CC BY 4.0) and holds codes, family ids and links only, with no message text.

To update: find the newest commit that touches the file, download it from `raw.githubusercontent.com` at that commit, replace it here unmodified, update this note and the `LICENSE` copy, then run `python3 -I tools/build_codes.py --printer bambu-p2s` from the repository root.

```sh
curl -s 'https://api.github.com/repos/bambulab/BambuStudio/commits?path=resources/hms/hms_en_22E.json&per_page=1' | jq -r '.[0].sha'
```
