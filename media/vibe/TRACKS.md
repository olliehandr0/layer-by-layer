# Vibe room music

Five instrumentals for the Vibe room (`#<printer>--vibe`), listed for the page in `tracks.json`.

| # | File | Title | BPM | Key | Length | In the room | Mood in the room |
|---|------|-------|-----|-----|--------|-------|------------------|
| 1 | `vibe-01-first-layer.mp3` | First Layer | 112 | D minor | 2:17 (64 bars) | loops without a gap | deep |
| 2 | `vibe-02-night-print.mp3` | Night Print | 98 | D minor (Dorian colour) | 2:36 (64 bars) | loops without a gap | moon |
| 3 | `vibe-03-infill.mp3` | Infill | 128 | F minor | 2:30 (80 bars) | loops without a gap | drive |
| 4 | `vibe-04-thermal-runaway.mp3` | Thermal Runaway | 129 | A minor | 2:28 (80 bars) | loops without a gap | rise |
| 5 | `vibe-05-cello-suite-1-prelude.mp3` | Cello Suite No. 1 in G major, BWV 1007: I. Prelude (J. S. Bach) | about 64 to 69, with rubato | G major | 2:41 | ends, rings out, starts again | day |

1. **First Layer.** Warm and patient: a deep dub-techno filter opens slowly as the bed and nozzle heat up and the first layer goes down, then a glowing peak and a cool-down back to the start.
2. **Night Print.** Calm and nocturnal: a printer working alone at night, with airy pads, a lonely bell motif, distant stepper motors singing in the key, and a low fan hum.
3. **Infill.** Driving printer techno with no lead line: kick, rolling bass, tight hats, FM stabs, pads and printer sounds (fan, relays, purge blips). The breakdown is a darker pause of pad and fan.
4. **Thermal Runaway.** Peak-time acid techno, the hotend overheating: a resonant acid bassline whose filter, resonance and drive climb until the machine runs away, with a heavy kick and rumble, rolling toms, claps, stepper pulses, relay ticks and a fan spinning up as the riser. No lead and no chords.
5. **Cello Suite No. 1: Prelude.** Bach for solo cello, played the way a person plays it, in a small warm room: rubato that leans into each climax and broadens into the cadences, a swell for every phrase, bow changes that are never quite alike, vibrato only on the held notes, and open strings ringing in sympathy. It opens on ringing open strings, builds through the bariolage over the A pedal and the chromatic climb, and ends on a rolled G chord that rings out to silence.

## How they were made

Every sound is synthesised in code: the drums, bass, pads, the acid bassline, the cello, and the printer sounds (stepper whine and pulses, fans, relay clicks, the purge blip). No samples, loops, soundfonts, presets, recordings or AI music tools were used. The Bach is a new rendition played from the public-domain score of BWV 1007 (the Mutopia Project edition) on a cello modelled in code, not based on any recording.

## Credit and licence

All five recordings are licensed under CC BY 4.0, like the rest of the guide's content. When you reuse them, use this credit line and link the licence:

> Music: the Vibe tracks, original music for Layer × Layer, CC BY 4.0.

## Files

MP3, 128 kbit/s, 44.1 kHz stereo. Loudness is about -14.5 LUFS integrated with true peaks at or below -1 dBTP, so the tracks sit at an even level (the 24-bit masters are kept out of the repository). The files carry only a title and "Layer × Layer" as metadata.

The room loops the picked track until another is picked (`engine/vibe.js`). Tracks 1 to 4 come from one-cycle masters, a whole number of bars whose last sample runs into the first, with every effect tail already sounding at the start. `tools/make_vibe_loop.py` turns a master into the MP3 here: one second of the cycle's end, the cycle, then two seconds of its start, so the file starts one second before the music's own 0:00. `tracks.json` gives each loop's start and end in seconds of the file, and the room loops the decoded audio between them at exact sample points. The cello piece has no loop: it rings out to silence and starts again.

## Clip windows

For a short video, these stretches have a build and a strong hit (times in the music's own time; in files 1 to 4 add one second):

| Track | 45 s window | The hit | Short teaser (6 to 8 s) |
|-------|-------------|---------|-------------------------|
| First Layer | 0:51.4 to 1:36.4 | 1:08.6 | 1:04.3 to 1:12.3, the end of the riser into the hit |
| Night Print | 1:15.9 to 2:00.9 | 1:38.0 | 0:09.6 to 0:16.9, the motif's first quiet statement |
| Infill | 0:52.5 to 1:37.5 | 1:15.0 | 1:13.1 to 1:20.6, the snare roll, the purge blip and the drop |
| Thermal Runaway | 1:21.9 to 2:06.9 | 1:44.2 | 1:40.5 to 1:47.9, the relay clack in the gap, then the hit |
| Cello Suite No. 1: Prelude | 1:56.3 to 2:41.3 | 2:22.7, the big arpeggios | 0:00.3 to 0:08.0, the opening; or 2:33.5 to 2:41.3, the final chord and its ring-out |
