"""Write small, independently editable HyperFrames scenes from the shot list."""
from pathlib import Path
import html, json
p=Path(__file__).resolve().parent
scenes=[
('home',6,'Keep the thought.<br>Find the thread.','Record a voice memo.<br>Or upload audio.',False),
('memo',7,'More than<br>a recording.','Replay the original.<br>Read a summary.<br>Scan tags and mood.',False),
('quote',4,'Your own<br>words.','A quote worth<br>coming back to.',True),
('transcript',5,'Keep the<br>context.','Follow the quote into<br>the full transcript.',False),
('search',6,'Find it<br>again.','Search the words<br>you said.',False),
('todo',8,'Give it<br>a next step.','Turn a memo into<br>a to-do list.',True),
('blog',8,'Start with<br>what you said.','Draft a blog outline.<br>Or a post for X.',False),
('reminder',5,'Make time<br>for it.','Choose a time.<br>Download a reminder.<br>Import to your calendar.',False),
('share',5,'Share the<br>words.','Public links or email.<br>Audio stays private.',True),
('rewind',4,'Pick up<br>the thread.','Morning rewind revisits<br>yesterday’s memos.',False),
]
hosts=[]; start=0
for name,dur,title,body,gold in scenes:
 bg='#f4b43c' if gold else '#21184f'; fg='#24194e' if gold else '#fff9e8'; secondary='#39285d' if gold else '#ded7ee'
 note='<p class="note">Real app footage · waits shortened</p>' if name=='home' else ''
 content=f'''<template>
<style>
#root {{ position:absolute; inset:0; background:{bg}; color:{fg}; font-family:Nunito,sans-serif; }}
#{name}-copy {{ position:absolute; left:120px; top:200px; width:445px; }}
#{name}-copy h1 {{ font-size:64px; font-weight:800; line-height:1.08; letter-spacing:-1.8px; margin:0; }}
#{name}-copy p {{ font-size:32px; line-height:1.45; color:{secondary}; margin:36px 0 0; }}
#{name}-frame {{ position:absolute; left:600px; top:125px; width:1200px; height:830px; }}
#{name}-video {{ position:absolute; inset:0; width:1200px; height:830px; object-fit:contain; }}
.note {{ position:absolute; left:120px; bottom:100px; font-size:28px; }}
</style>
<div id="root" data-composition-id="{name}" data-width="1920" data-height="1080">
<div id="{name}-copy"><h1>{title}</h1><p>{body}</p></div>
<div id="{name}-frame"><video id="{name}-video" class="clip" src="assets/{name}.mp4" data-start="0" data-duration="{dur}" data-track-index="0" muted playsinline></video></div>{note}
</div>
<script>
const tl=gsap.timeline({{paused:true}});
tl.fromTo('#{name}-frame',{{clipPath:'inset(0 8% 0 0)'}},{{clipPath:'inset(0 0% 0 0)',duration:0.5,ease:'power2.out'}},0);
window.__timelines['{name}']=tl;
</script>
</template>'''
 (p/'compositions'/f'{name}.html').write_text(content)
 hosts.append(f'<div id="{name}" class="clip" data-composition-id="{name}" data-composition-src="compositions/{name}.html" data-start="{start}" data-duration="{dur}" data-width="1920" data-height="1080" data-track-index="0" data-track-kind="graphics"></div>')
 start+=dur
pip_start=start
captions=[(0.5,5.5,'You','Can you find a memo that was more positive?'),(7.6,3.3,'Pip',"Sure, I’ll see if there’s one with a more positive tone."),(11.4,5.3,'Pip','I found this memo from November 30th, called “Discussion on Job Searching and Networking.”'),(16.7,3.6,'Pip','You said it was nice to make a new connection.')]
cap='\n'.join(f'<div id="pip-caption-{i}" class="clip caption" data-start="{a}" data-duration="{d}" data-track-index="2"><span>{who}</span><p>{html.escape(txt)}</p></div>' for i,(a,d,who,txt) in enumerate(captions))
(p/'compositions/pip.html').write_text(f'''<template>
<style>
#root {{position:absolute;inset:0;background:#21184f;color:#fff9e8;font-family:Nunito,sans-serif;}}
#pip-title {{position:absolute;left:140px;top:150px;width:760px;font-size:66px;line-height:1.1;font-weight:800;margin:0;}}
#pip-mascot {{position:absolute;left:140px;top:335px;width:145px;height:145px;object-fit:contain;}}
#pip-video {{position:absolute;left:1050px;top:115px;width:700px;height:850px;object-fit:contain;}}
.caption {{position:absolute;left:140px;top:520px;width:760px;}}
.caption span {{color:#ffd260;font-size:30px;font-weight:800;}}
.caption p {{font-size:40px;line-height:1.3;margin:16px 0 0;}}
</style>
<div id="root" data-composition-id="pip" data-width="1920" data-height="1080">
<h1 id="pip-title">Ask for another<br>perspective.</h1>
<img id="pip-mascot" src="assets/pip.png" alt="Pip" />
<video id="pip-video" class="clip" src="assets/pip-exchange.mp4" data-start="0" data-duration="20.3" data-track-index="0" data-has-audio="true" playsinline></video>
{cap}
</div>
<script>const tl=gsap.timeline({{paused:true}});tl.fromTo('#pip-mascot',{{scale:0.9}},{{scale:1,duration:0.5,ease:'power2.out'}},0);window.__timelines.pip=tl;</script>
</template>''')
hosts.append(f'<div id="pip" class="clip" data-composition-id="pip" data-composition-src="compositions/pip.html" data-start="{start}" data-duration="20.3" data-width="1920" data-height="1080" data-track-index="0" data-track-kind="graphics"></div>')
start+=20.3
(p/'compositions/end.html').write_text('''<template>
<style>
#root {position:absolute;inset:0;background:#21184f;color:#fff9e8;font-family:Nunito,sans-serif;text-align:center;}
#end-logo {position:absolute;left:660px;top:220px;width:600px;height:300px;object-fit:contain;}
#end-line {position:absolute;left:240px;top:575px;width:1440px;font-size:52px;font-weight:800;margin:0;}
#end-url {position:absolute;left:240px;top:695px;width:1440px;font-size:44px;color:#ffd260;margin:0;}
</style>
<div id="root" data-composition-id="end" data-width="1920" data-height="1080">
<img id="end-logo" src="assets/logo.png" alt="Thoughtjar" />
<p id="end-line">A private place for your thoughts.</p>
<p id="end-url">thoughtjar.app</p>
</div>
<script>const tl=gsap.timeline({paused:true});tl.fromTo('#end-logo',{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)',duration:0.7,ease:'power2.out'},0);window.__timelines.end=tl;</script>
</template>''')
hosts.append(f'<div id="end" class="clip" data-composition-id="end" data-composition-src="compositions/end.html" data-start="{start}" data-duration="5" data-width="1920" data-height="1080" data-track-index="0" data-track-kind="graphics"></div>')
start+=5
lane={'version':1,'lanes':[{'target':'volume','points':[{'t':0,'v':0.75},{'t':pip_start-0.7,'v':0.75},{'t':pip_start,'v':0.12},{'t':pip_start+20.3,'v':0.12},{'t':pip_start+21,'v':0.75},{'t':start-1.5,'v':0.75},{'t':start,'v':0}]}]}
(p/'index.html').write_text(f'''<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script><style>*{{box-sizing:border-box;}}html,body{{margin:0;width:1920px;height:1080px;overflow:hidden;background:#21184f;}}#root{{position:relative;width:1920px;height:1080px;}}</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-duration="{start}" data-width="1920" data-height="1080">
{chr(10).join(hosts)}
<audio id="music" src="assets/music-bed.wav" data-start="0" data-duration="{start}" data-track-index="1" data-volume="1" data-fade-in="0.3" data-automation="{html.escape(json.dumps(lane),quote=True)}"></audio>
</div><script>window.__timelines=window.__timelines||{{}};window.__timelines.main=gsap.timeline({{paused:true}});</script></body></html>''')
print(f'Built {len(scenes)+2} scenes, {start}s; Pip starts at {pip_start}s.')
