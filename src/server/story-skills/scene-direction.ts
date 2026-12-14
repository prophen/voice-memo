import { versions } from "./bundles";

export const sequenceDirection = [
  "Follow the speaker's actual turns of thought. Keep uncertainty, humor, mixed feelings and unfinished endings intact. Do not impose a hook, a setback-to-triumph arc or an inspirational final beat.",
  "Before returning the sequence, compare neighboring scenes and the ending with the opening. Remove interchangeable beats. Give each cut, hold and camera move a reason in the recording. Avoid mechanical alternation, equal-length cuts and a repeated zoom or fade on every sentence. Keep repetition when it carries meaning.",
].join("\n");

const visualDirection = [
  "Build the frame around one specific action, relationship or detail supported by this moment. If it could illustrate almost any story on the topic, choose a more particular gesture, viewpoint or change in the surroundings. When evidence is sparse, simplify. Do not invent events or personal facts.",
  "Keep imagery explicitly present in the source or chosen in the scene description. Otherwise avoid stock shorthand such as a laptop and coffee for work, a head in hands or a rainy window for sadness, and a glowing path or sunrise for hope. Avoid decorative icons, floating symbols and motivational scenery.",
  "Let posture, gaze and the physical task carry emotion. Use light appropriate to the setting. Avoid default golden backlight, a centered smiling portrait, exaggerated reactions or a camera-facing pose unless the moment calls for it.",
].join("\n");

export function illustrationDirection(cartoon: boolean) {
  return [
    cartoon ? versions["3"].cartoon : versions["3"]["illustrated-memories"],
    "Draw a single edge-to-edge scene. Extend the illustration to all four edges. Continue the scenery, surfaces, colors and textures naturally through the foreground to the bottom edge. Keep faces and key actions above the bottom quarter while fully illustrating the area beneath them. No blank strips, solid-color bands, reserved text areas, panels, borders, lettering or logos. Keep character proportions, clothing, hairstyle and accessories consistent. Never infer identity or invent personal traits from speech.",
    visualDirection,
  ].join("\n");
}
