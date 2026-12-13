import { z } from "zod";
import { dimensions } from "./fixture.mjs";
const times = { startMs: z.int().nonnegative(), endMs: z.int().positive() };
export const timeline = z
  .strictObject({
    version: z.literal("1"),
    skillVersion: z.literal("1"),
    style: z.enum(["illustrated-memories", "caption-story", "scrapbook"]),
    aspect: z.enum(["portrait", "landscape"]),
    durationMs: z.int().positive().max(180000),
    scenes: z
      .array(
        z.strictObject({
          ...times,
          id: z.uuid(),
          image: z.uuid().nullable(),
          x: z.int().min(0).max(100),
          y: z.int().min(0).max(100),
        }),
      )
      .min(1)
      .max(12),
    captions: z
      .array(
        z.strictObject({ ...times, text: z.string().trim().min(1).max(120) }),
      )
      .min(1)
      .max(1500),
  })
  .refine((data) => {
    let end = 0;
    const seen = new Set();
    for (const item of data.scenes) {
      if (
        item.startMs !== end ||
        item.endMs <= end ||
        seen.has(item.id) ||
        (item.image === null) !== (data.style === "caption-story")
      )
        return false;
      seen.add(item.id);
      end = item.endMs;
    }
    if (end !== data.durationMs) return false;
    end = 0;
    for (const item of data.captions) {
      if (
        item.startMs < end ||
        item.endMs <= item.startMs ||
        item.endMs > data.durationMs
      )
        return false;
      end = item.endMs;
    }
    return true;
  });

export function projectTimeline(settings, board) {
  return timeline.parse({
    version: settings.templateVersion,
    skillVersion: settings.skillVersion,
    style: settings.style,
    aspect: settings.aspect,
    durationMs: board.durationMs,
    captions: board.captions,
    scenes: board.scenes.map((s) => ({
      startMs: s.startMs,
      endMs: s.endMs,
      id: s.id,
      image: s.assetIds[0] ?? null,
      x: s.crop?.x ?? 50,
      y: s.crop?.y ?? 50,
    })),
  });
}
const escape = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const timing = (item) =>
  `data-start="${item.startMs / 1000}" data-duration="${(item.endMs - item.startMs) / 1000}"`;

export function template(raw, preview) {
  const data = timeline.parse(raw);
  const [w, h] = dimensions(data.aspect);
  const portrait = w < h;
  // Landscape has to accommodate portrait uploads too. Zoom up to the
  // fitted size so the final frame still contains all four edges.
  const [fromScale, toScale] = portrait ? [1, 1.045] : [0.96, 1];
  const duration = data.durationMs / 1000;
  const scenes = data.scenes
    .map((item, i) => {
      const url = item.image
        ? preview
          ? preview[item.image]
          : item.image + ".jpg"
        : null;
      if (
        item.image &&
        preview &&
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(url)
      )
        throw Error("Missing private visual");
      return `<section id="s-${item.id}" class="clip" data-track-index="0" ${timing(item)}>
 ${url ? `<figure style="--tilt:${i % 2 ? 2 : -2}deg"><img alt="" src="${url}" style="object-position:${portrait ? item.x : 50}% ${portrait ? item.y : 50}%"></figure>` : `<div class="glow" style="--hue:${175 + i * 9}"></div>`}</section>`;
    })
    .join("");
  const caps = data.captions
    .map((item, i) => {
      const size =
        data.style === "caption-story"
          ? portrait
            ? 85
            : 93
          : portrait
            ? 55
            : 51;
      const scale =
        item.text.length > 85 ? 0.63 : item.text.length > 56 ? 0.82 : 1;
      return `<div id="c-${i}" class="clip caption" data-track-index="1" ${timing(item)}><span style="font-size:${size * scale}px" dir="auto">${escape(item.text)}</span></div>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8">
 ${preview ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">` : '<script src="gsap.min.js"></script>'}
 <style>
 *{box-sizing:border-box}body{margin:0;background:#101b24;overflow:hidden}
 main{position:relative;overflow:hidden;width:${w}px;height:${h}px;transform-origin:0 0;color:#fff5da;font-family:"DejaVu Sans",Arial,sans-serif}
 section,.glow,figure,.caption{position:absolute;inset:0;margin:0}
 figure{overflow:hidden}img{width:100%;height:100%;object-fit:${portrait ? "cover" : "contain"}}
 .caption{z-index:2;display:flex;align-items:end;justify-content:center;text-align:center;inset:10%;font-weight:700;line-height:1.22}
 .caption span{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%;text-wrap:balance;background:#101b24ed;padding:.38em .58em;border-radius:.3em}
 .scrapbook{background:#f5edda;background-image:repeating-linear-gradient(0deg,transparent 0 47px,#83653316 47px 48px)}
 .scrapbook .caption span,.caption-story .caption span{background:none;padding:0}
 .scrapbook .caption{color:#442c23}
 .caption-story .caption{align-items:center}
 .glow{background:radial-gradient(ellipse at 20% 110%,hsl(var(--hue) 43% 27%),transparent 67%),#101b24}
 ${
   portrait
     ? `.scrapbook figure{inset:auto;top:42%;left:50%;transform:translate(-50%,-50%) rotate(var(--tilt));width:83%;height:60%;border:23px solid white;border-bottom-width:56px;box-shadow:0 14px 55px #39241338}`
     : `
 .illustrated-memories{background:radial-gradient(ellipse at 50% 25%,#345052,#101b24 85%)}
 .illustrated-memories figure{inset:4% 5% 26%}
 .illustrated-memories .caption span{background:none;padding:0}
 .scrapbook figure{inset:5% 6% 29%;display:grid;grid-template:100% / 100%;place-items:center;overflow:visible;transform:rotate(var(--tilt))}
 .scrapbook img{width:auto;height:auto;max-width:100%;max-height:100%;border:20px solid white;border-bottom-width:48px;box-shadow:0 14px 55px #39241338}
 main:not(.caption-story) .caption{inset:74% 10% 8%;align-items:center}
 `
 }
 #line{position:absolute;z-index:3;left:10%;bottom:6%;width:80%;height:6px;background:${data.style === "scrapbook" ? "#af6032" : "#f5bd79"};transform-origin:left}
 </style></head><body><main class="${data.style}" data-composition-id="story" data-width="${w}" data-height="${h}" data-start="0" data-duration="${duration}">
 ${scenes}${caps}<div id="line"></div>
 ${preview ? "" : `<audio id="original" class="clip" src="original.wav" data-track-index="2" data-start="0" data-duration="${duration}"></audio>`}
 </main><script>
 ${
   preview
     ? `const stage=document.querySelector("main");
 function resize(){stage.style.transform="scale("+Math.min(innerWidth/${w},innerHeight/${h})+")"}
 resize();addEventListener("resize",resize);
 function seek(seconds){
 const time=Math.min(${duration}-.0001,Math.max(0,seconds));
 for(const el of document.querySelectorAll(".clip")){
 const start=Number(el.dataset.start),length=Number(el.dataset.duration);
 el.hidden=time<start||time>=start+length;
 el.style.visibility=el.hidden?"hidden":"visible";
 const img=el.querySelector("img");
 if(img&&!el.hidden)img.style.transform="scale("+(${fromScale}+(${toScale}-${fromScale})*(time-start)/length)+")";
 }
 document.querySelector("#line").style.transform="scaleX("+time/${duration}+")";
 }
 seek(0);addEventListener("message",e=>{if(e.source===parent&&Number.isFinite(e.data))seek(e.data)});`
     : `const tl=gsap.timeline({paused:true});
 tl.fromTo("#line",{scaleX:0},{scaleX:1,duration:${duration},ease:"none"},0);
 for(const el of document.querySelectorAll("section")){
 const img=el.querySelector("img");
 if(img)tl.fromTo(img,{scale:${fromScale}},{scale:${toScale},duration:Number(el.dataset.duration),ease:"none"},Number(el.dataset.start));
 }
 window.__timelines={story:tl};`
 }
 </script></body></html>`;
}
