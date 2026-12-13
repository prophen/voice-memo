import { z } from "zod";

// Only bundled media is accepted. No user HTML, paths, URLs or upload bytes.
export const manifest = z.strictObject({
  version: z.literal(1),
  fixture: z.literal("pulse-60-v1"),
  aspect: z.enum(["portrait", "landscape"]),
  durationMs: z.literal(60000),
  fps: z.literal(30),
  id: z.uuid(),
});
export function dimensions(aspect) {
  return aspect === "portrait" ? [1080, 1920] : [1920, 1080];
}
export function composition(aspect) {
  const [width, height] = dimensions(aspect);
  return `<!doctype html><html><head><meta charset="utf-8">
 <style>
 *{box-sizing:border-box}body{margin:0;background:#142830;color:#fdf1ce;font-family:"DejaVu Sans",sans-serif}
 main{position:relative;overflow:hidden;display:grid;place-items:center}
 #sun{position:absolute;width:530px;height:530px;border:16px solid #f9be75;border-radius:50%;background:#e67d5c}
 .caption{position:absolute;inset:0;display:grid;place-items:center;font-size:128px;font-weight:bold;color:#142830}
 header,footer{position:absolute;letter-spacing:7px;font-size:30px}header{top:14%}footer{bottom:14%}
 #bar{position:absolute;bottom:7%;height:8px;width:80%;background:#9bd6c6;transform-origin:left}
 </style><script src="gsap.min.js"></script></head><body>
 <main data-composition-id="pulse" data-start="0" data-duration="60" data-width="${width}" data-height="${height}" style="width:${width}px;height:${height}px">
 <header>THOUGHTJAR</header><div id="sun"></div>
 ${Array.from({ length: 60 }, (_, i) => `<div class="clip caption" id="second-${i}" data-track-index="1" data-start="${i}" data-duration="1">${String(i).padStart(2, "0")}</div>`).join("")}
 <footer>SYNC TEST / 30 FPS</footer><div id="bar"></div>
 <audio id="original" class="clip" src="pulse.wav" data-start="0" data-duration="60" data-track-index="2"></audio>
 </main><script>
 const tl=gsap.timeline({paused:true});
 tl.fromTo("#bar",{scaleX:0},{scaleX:1,duration:60,ease:"none"},0);
 tl.fromTo("#sun",{scale:1.16},{scale:1,duration:1,repeat:59,ease:"power3.out"},0);
 window.__timelines={pulse:tl};
 </script></body></html>`;
}
