// The landing page's "Hear an example" memo. A real Thoughtjar recording,
// with the title, summary, quote, tags, mood and energy exactly as the app
// produced them. Line start times come from word-level timestamps.
export const sampleMemo = {
  audioSrc: "/thoughtjar/sample-memo.m4a",
  durationMs: 45100,
  title: "Testing the Bakery Waters",
  summary:
    "The speaker is reconsidering their plans for starting a bakery and is now leaning towards testing the waters with a Saturday market instead of signing a lease. They plan to offer sourdough and cardamom buns as a trial to gauge demand. If successful, it could inform their future decisions about a bakery.",
  pullQuote:
    "Okay, so the bakery thing again. I keep coming back to it. I don't think I should sign a lease yet.",
  tags: [
    "bakery",
    "market trial",
    "sourdough",
    "cardamom buns",
    "business decision",
  ],
  mood: "reflective",
  energy: "steady",
  lines: [
    { start: 0.9, text: "Okay, so the bakery thing again." },
    { start: 3.5, text: "I keep coming back to it." },
    { start: 5.54, text: "I don't think I should sign a lease yet." },
    { start: 7.82, text: "That's too big a jump." },
    { start: 9.4, text: "What if I just did the Saturday market first?" },
    {
      start: 13.48,
      text: "One table, a few loaves of sourdough, maybe the cardamom buns.",
    },
    { start: 19.28, text: "That would be the test." },
    {
      start: 20.98,
      text: "If the sourdough sells out by 10, that's the answer.",
    },
    { start: 24.92, text: "If it doesn't, fine." },
    { start: 26.96, text: "I learned something and it cost me a Saturday." },
    {
      start: 31.16,
      text: "Oh, and I need to email the market people and ask what a stall costs and whether they've got a spot in March.",
    },
    { start: 39.32, text: "Okay, that's it." },
    { start: 40.96, text: "Saturday market first." },
  ],
} as const;
