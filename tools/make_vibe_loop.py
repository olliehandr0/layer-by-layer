#!/usr/bin/env python3
"""Make a Vibe track's web file from a one-cycle master, so the Vibe page can loop it without a gap.

    python3 -I tools/make_vibe_loop.py CYCLE.wav media/vibe/vibe-03-infill.mp3 --title Infill

CYCLE.wav is exactly one cycle of the track: its last sample flows into its first. The MP3 gets PRE seconds of the
cycle's end before it and POST seconds of its beginning after it, so every stretch of the file is the cycle's own
music. The page loops between the start and end this prints (seconds of the file, for media/vibe/tracks.json
"loop"); a browser that keeps or trims the MP3 encoder's delay shifts both by the same few milliseconds and
the loop still joins the cycle's end to its beginning. Needs ffmpeg with libmp3lame. Standard library only.
"""
import argparse
import json
import subprocess
import sys


def probe(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries',
                          'stream=sample_rate,channels,duration_ts', '-of', 'json', path],
                         check=True, capture_output=True, text=True).stdout
    s = json.loads(out)['streams'][0]
    return int(s['sample_rate']), int(s['channels']), int(s['duration_ts'])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('cycle')
    ap.add_argument('out')
    ap.add_argument('--title', required=True)
    ap.add_argument('--pre', type=float, default=1.0, help='seconds of the cycle end before it (default 1)')
    ap.add_argument('--post', type=float, default=2.0, help='seconds of the cycle start after it (default 2)')
    ap.add_argument('--bitrate', default='128k')
    ap.add_argument('--gain', type=float, default=0.0, help='dB, e.g. -0.3 to keep the MP3 true peak under -1 dBTP')
    a = ap.parse_args()
    sr, ch, n = probe(a.cycle)
    if a.pre < 0.1 or a.post < 0.1:
        sys.exit('--pre and --post must be at least 0.1 s (they cover the MP3 encoder delay)')
    pre, post = int(round(a.pre * sr)), int(round(a.post * sr))
    if pre >= n or post >= n:
        sys.exit('the cycle is shorter than the pre- or post-roll')
    graph = ('[0:a]asplit=3[x][y][z];'
             '[x]atrim=start_sample=%d,asetpts=N/SR/TB[a];'
             '[y]asetpts=N/SR/TB[b];'
             '[z]atrim=end_sample=%d,asetpts=N/SR/TB[c];'
             '[a][b][c]concat=n=3:v=0:a=1,volume=%sdB[o]') % (n - pre, post, a.gain)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', a.cycle, '-filter_complex', graph, '-map', '[o]',
                    '-map_metadata', '-1', '-metadata', 'title=' + a.title, '-metadata', 'artist=Layer × Layer',
                    '-metadata', 'album=Layer × Layer', '-c:a', 'libmp3lame', '-b:a', a.bitrate, a.out], check=True)
    loop = [round(pre / sr, 6), round((pre + n) / sr, 6)]
    # length in whole seconds, as the page's clock shows it
    print(json.dumps({'loop': loop, 'length': n // sr, 'cycle_samples': n, 'sample_rate': sr}))


if __name__ == '__main__':
    main()
