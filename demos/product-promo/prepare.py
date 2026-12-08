"""Prepare real UI shots and the existing Pip exchange; no simulated product states."""
from pathlib import Path
import subprocess, json
p=Path(__file__).resolve().parent
A=p/'assets'; A.mkdir(exist_ok=True)
shots=[
 ('home',0,6,(280,115,720,285)),
 ('memo',31,7,(280,190,720,520)),
 ('quote',38,4,(280,510,720,400)),
 ('transcript',55.5,5,(280,205,720,305)),
 ('search',18.5,6,(280,238,720,575)),
 ('todo',74,8,(280,0,720,445)),
 ('blog',84.5,8,(280,45,720,495)),
 ('reminder',138,5,(280,55,720,480)),
 ('share',149.8,5,(280,210,720,470)),
 ('rewind',0,4,(280,417,720,289)),
]
for name,start,dur,crop in shots:
 x,y,w,h=crop
 subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-ss',str(start),'-i',str(A/'live-capture.mp4'),'-t',str(dur),'-an','-vf',(('trim=duration=5,setpts=PTS-STARTPTS,' if name=='home' else '') + f'crop={w}:{h}:{x}:{y},scale=1200:-2' + (',tpad=stop_mode=clone:stop_duration=1' if name=='home' else '') + ',fps=30'),'-c:v','libx264','-crf','18','-preset','fast','-g','30','-pix_fmt','yuv420p',str(A/f'{name}.mp4')],check=True)
# Shorten generation waits but show both the real working state and its real output.
for name, parts in [('todo', [(66,1.5,375,445),(74,6.5,0,445)]), ('blog',[(86.3,2,45,495),(111,6,45,495)])]:
 filters=[]
 for i,(a,d,y,h) in enumerate(parts):
  filters.append(f'[0:v]trim=start={a}:duration={d},setpts=PTS-STARTPTS,crop=720:{h}:280:{y},scale=1200:-2,fps=30[v{i}]')
 filters.append('[v0][v1]concat=n=2:v=1:a=0[out]')
 subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(A/'live-capture.mp4'),'-filter_complex',';'.join(filters),'-map','[out]','-an','-c:v','libx264','-crf','18','-preset','fast','-g','30','-pix_fmt','yuv420p',str(A/f'{name}.mp4')],check=True)

# Reuse the established, original-speed second exchange from the separate Pip edit.
subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-ss','34.1','-i',str(p.parent/'pip-case-study/assets/conversation.mp4'),'-t','20.3','-vf','crop=510:620:1400:440,scale=700:-2,fps=30','-af','loudnorm=I=-16:TP=-2:LRA=11','-c:v','libx264','-crf','18','-preset','fast','-g','30','-c:a','aac','-b:a','192k',str(A/'pip-exchange.mp4')],check=True)
subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(A/'music.wav'),'-i',str(A/'music.wav'),'-i',str(A/'music.wav'),'-filter_complex','[0:a][1:a]acrossfade=d=1:c1=tri:c2=tri[a];[a][2:a]acrossfade=d=1:c1=tri:c2=tri,loudnorm=I=-18:TP=-2:LRA=11[out]','-map','[out]','-t','83.3',str(A/'music-bed.wav')],check=True)
manifest={'shots': shots, 'overrides': {
 'home': {'sourceDuration':5,'holdLastFrame':1},
 'todo': [{'start':66,'duration':1.5,'crop':[280,375,720,445]},{'start':74,'duration':6.5,'crop':[280,0,720,445]}],
 'blog': [{'start':86.3,'duration':2,'crop':[280,45,720,495]},{'start':111,'duration':6,'crop':[280,45,720,495]}]
}, 'pip': {'source':'../pip-case-study/assets/conversation.mp4','start':34.1,'duration':20.3,'crop':[1400,440,510,620]},'outputDuration':83.3}
(p/'shots.json').write_text(json.dumps(manifest,indent=2)+'\n')
