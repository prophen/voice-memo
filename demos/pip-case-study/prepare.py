"""Create the dialogue edit; leave the original recording untouched."""
import json
import subprocess
import sys
from pathlib import Path

project = Path(__file__).resolve().parent
source = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / 'Downloads/Memo Summary and Analysis.mp4'
# Retain spoken exchanges at original speed, with breathing room at each cut.
intervals = [(9.5, 23.2), (28.6, 49.0), (51.8, 62.7), (72.9, 82.3)]
filters = []
for i, (start, end) in enumerate(intervals):
    filters += [f'[0:v]trim=start={start}:end={end},setpts=PTS-STARTPTS,scale=1920:1080[v{i}]',
                f'[0:a]atrim=start={start}:end={end},asetpts=PTS-STARTPTS[a{i}]']
filters += [''.join(f'[v{i}][a{i}]' for i in range(len(intervals))) + f'concat=n={len(intervals)}:v=1:a=1[v][a]']
subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', str(source),
                '-filter_complex', ';'.join(filters), '-map', '[v]', '-map', '[a]',
                '-c:v', 'libx264', '-crf', '18', '-preset', 'fast', '-g', '30',
                '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
                '-movflags', '+faststart', str(project / 'assets/conversation.mp4')], check=True)
(project / 'edit.json').write_text(json.dumps({'source': source.name, 'intervals': intervals,
    'duration': round(sum(b-a for a,b in intervals), 3), 'speed': 1}, indent=2) + '\n')
