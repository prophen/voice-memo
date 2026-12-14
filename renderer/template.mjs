import { z } from "zod";
import {
  defaultAppearance,
  fonts,
  fontNames,
  palettes,
  paletteNames,
} from "./caption-style.mjs";
import { dimensions } from "./fixture.mjs";
const times = { startMs: z.int().nonnegative(), endMs: z.int().positive() };
export const timeline = z
  .strictObject({
    version: z.enum(["1", "2"]),
    skillVersion: z.enum(["1", "2"]),
    style: z.enum(["illustrated-memories", "caption-story", "scrapbook"]),
    appearance: z
      .strictObject({ font: z.enum(fontNames), palette: z.enum(paletteNames) })
      .optional(),
    aspect: z.enum(["portrait", "landscape"]),
    durationMs: z.int().positive().max(180000),
    // Where this video starts in a longer original recording.
    audioStartMs: z
      .int()
      .positive()
      .max(15 * 60 * 1000)
      .optional(),
    scenes: z
      .array(
        z.strictObject({
          ...times,
          direction: z
            .strictObject({
              motion: z.enum([
                "hold",
                "push-in",
                "pull-back",
                "pan-left",
                "pan-right",
              ]),
              transition: z.enum(["cut", "fade"]),
            })
            .optional(),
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
    if (data.appearance && data.style !== "caption-story") return false;
    if (data.version !== data.skillVersion) return false;
    let end = 0;
    const seen = new Set();
    for (const item of data.scenes) {
      if (
        (data.version === "2") !== Boolean(item.direction) ||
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
    ...(board.appearance && { appearance: board.appearance }),
    durationMs: board.durationMs,
    ...(settings.clip?.startMs && { audioStartMs: settings.clip.startMs }),
    captions: board.captions,
    scenes: board.scenes.map((s) => ({
      startMs: s.startMs,
      endMs: s.endMs,
      id: s.id,
      ...(s.direction ? { direction: s.direction } : {}),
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

// X is a percentage of the moving layer. Leave enough room for the full
// landscape image at both endpoints. Portrait pans use overscan instead.
export function camera(scene, next, portrait) {
  const duration = (scene.endMs - scene.startMs) / 1000;
  const fade = Math.min(0.25, duration / 4);
  const motion = scene.direction?.motion;
  const fill = portrait || !scene.image;
  const near = fill ? 1.12 : 1,
    far = fill ? 1 : 0.88;
  const dx = motion === "pan-left" ? 5 : motion === "pan-right" ? -5 : 0;
  let start = 1,
    end = 1;
  if (!motion && scene.image) {
    start = portrait ? 1 : 0.96;
    end = portrait ? 1.045 : 1;
  }
  if (motion === "push-in") {
    start = far;
    end = near;
  }
  if (motion === "pull-back") {
    start = near;
    end = far;
  }
  if (dx) start = end = fill ? 1.12 : 0.89;
  return {
    from: { scale: start, xPercent: dx },
    to: { scale: end, xPercent: dx ? -dx : 0 },
    fadeIn: scene.startMs && scene.direction?.transition === "fade" ? fade : 0,
    fadeOut: next?.direction?.transition === "fade" ? fade : 0,
  };
}

export function template(raw, preview) {
  const data = timeline.parse(raw);
  const [w, h] = dimensions(data.aspect);
  const portrait = w < h;
  const appearance = data.appearance ?? defaultAppearance;
  const palette = palettes[appearance.palette];
  const fullFrame =
    data.style === "illustrated-memories" && data.version === "2";
  const moves = data.scenes.map((scene, i) =>
    camera(scene, data.scenes[i + 1], portrait || fullFrame),
  );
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
      return `<section id="s-${item.id}" class="clip" data-move="${i}" data-track-index="0" ${timing(item)}>
 ${url ? `<figure style="--tilt:${i % 2 ? 2 : -2}deg"><img alt="" src="${url}" style="object-position:${portrait || fullFrame ? item.x : 50}% ${portrait || fullFrame ? item.y : 50}%"></figure>` : `<div class="glow" style="--hue:${175 + i * 9}"></div>`}</section>`;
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
            ? fullFrame
              ? 76
              : 55
            : fullFrame
              ? 80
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
 figure{overflow:hidden}img{width:100%;height:100%;object-fit:${portrait || fullFrame ? "cover" : "contain"}}
 .caption{z-index:2;display:flex;align-items:end;justify-content:center;text-align:center;inset:10%;font-weight:700;line-height:1.22}
 .caption span{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%;text-wrap:balance;background:#101b24ed;padding:.38em .58em;border-radius:.3em}
 .scrapbook{background:#f5edda;background-image:repeating-linear-gradient(0deg,transparent 0 47px,#83653316 47px 48px)}
 .scrapbook .caption span,.caption-story .caption span{background:none;padding:0}
 .scrapbook .caption{color:#442c23}
 .caption-story{background:${palette.base};color:${palette.text};font-family:${fonts[appearance.font]}}
 .caption-story .caption{align-items:center}
 .glow{background:radial-gradient(ellipse at 20% 110%,${palette.glow},transparent 67%),${palette.base}}
 ${
   portrait
     ? `.scrapbook figure{inset:auto;top:42%;left:50%;transform:translate(-50%,-50%) rotate(var(--tilt));width:83%;height:60%;border:23px solid white;border-bottom-width:56px;box-shadow:0 14px 55px #39241338}`
     : `
 .illustrated-memories{background:radial-gradient(ellipse at 50% 25%,#345052,#101b24 85%)}
 .illustrated-memories figure{inset:4% 5% 26%}
 .illustrated-memories .caption span{background:none;padding:0}
 .scrapbook figure{inset:5% 6% 29%;display:grid;grid-template:100% / 100%;place-items:center;overflow:visible;transform:rotate(var(--tilt))}
 .scrapbook img{width:auto;height:auto;max-width:100%;max-height:100%;border:20px solid white;border-bottom-width:48px;box-shadow:0 14px 55px #39241338}
 ${fullFrame ? "" : "main:not(.caption-story) .caption{inset:74% 10% 8%;align-items:center}"}
 `
 }
 ${
   fullFrame
     ? `
 .illustrated-memories figure{inset:0}
 .illustrated-memories .caption{inset:0;align-items:end;padding:${portrait ? "0 6% 10%" : "0 7% 5%"};text-shadow:0 3px 14px #211000}
 .illustrated-memories .caption span{background:none;padding:0}
 .illustrated-memories .caption:before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(transparent 38%,#211000db)}
 .illustrated-memories #line{display:none}
 `
     : ""
 }
 #line{position:absolute;z-index:3;left:10%;bottom:6%;width:80%;height:6px;background:${data.style === "scrapbook" ? "#af6032" : palette.accent};transform-origin:left}
 </style></head><body><main class="${data.style}" data-composition-id="story" data-width="${w}" data-height="${h}" data-start="0" data-duration="${duration}">
 ${scenes}${caps}<div id="line"></div>
 ${preview ? "" : `<audio id="original" class="clip" src="original.wav" data-track-index="2" data-start="0" data-duration="${duration}"></audio>`}
 </main><script>
 const moves=${JSON.stringify(moves)};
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
 const move=moves[el.dataset.move];
 if(move&&!el.hidden){
 const layer=el.querySelector("img,.glow"),t=(time-start)/length;
 const mix=key=>move.from[key]+(move.to[key]-move.from[key])*t;
 layer.style.transform="translateX("+mix("xPercent")+"%) scale("+mix("scale")+")";
 el.firstElementChild.style.opacity=Math.min(1,move.fadeIn?(time-start)/move.fadeIn:1,move.fadeOut?(start+length-time)/move.fadeOut:1);
 }
 }
 document.querySelector("#line").style.transform="scaleX("+time/${duration}+")";
 }
 seek(0);addEventListener("message",e=>{if(e.source===parent&&Number.isFinite(e.data))seek(e.data)});`
     : `const tl=gsap.timeline({paused:true});
 tl.fromTo("#line",{scaleX:0},{scaleX:1,duration:${duration},ease:"none"},0);
 for(const el of document.querySelectorAll("section")){
 const {from,to,fadeIn,fadeOut}=moves[el.dataset.move];
 const start=Number(el.dataset.start),duration=Number(el.dataset.duration);
 tl.fromTo(el.querySelector("img,.glow"),from,{...to,duration,ease:"none"},start);
 if(fadeIn)tl.fromTo(el.firstElementChild,{opacity:0},{opacity:1,duration:fadeIn,ease:"none"},start);
 if(fadeOut)tl.fromTo(el.firstElementChild,{opacity:1},{opacity:0,duration:fadeOut,ease:"none",immediateRender:false},start+duration-fadeOut);
 }
 window.__timelines={story:tl};`
 }
 </script></body></html>`;
}
