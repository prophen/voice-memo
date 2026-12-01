// The landing page's "Hear an example" memo. A real Thoughtjar recording,
// with the title, summary, quote, tags, mood and energy exactly as the app
// produced them. Line start times come from word-level timestamps.
export const sampleMemo = {
  audioSrc: "/thoughtjar/sample-memo.m4a",
  durationMs: 42962,
  title: "Exploring Saturday Market Before Committing",
  summary:
    "The speaker reflects on the idea of starting a bakery and decides against signing a lease for a physical space at this time. Instead, they propose testing the waters by participating in a Saturday market, selling a few items to gauge interest. This approach allows for valuable insights without a significant financial commitment.",
  pullQuote: "If the sourdough sells out by 10, that's the answer.",
  tags: [
    "bakery",
    "market test",
    "business decision",
    "sourdough",
    "entrepreneurship",
  ],
  mood: "reflective",
  energy: "steady",
  lines: [
    { start: 1.16, text: "Okay, so the bakery thing again." },
    { start: 3.84, text: "I keep coming back to it." },
    { start: 5.72, text: "I don't think I should sign a lease yet." },
    { start: 7.96, text: "That's too big a jump." },
    { start: 9.94, text: "What if I just did the Saturday market first?" },
    {
      start: 12.92,
      text: "One table, a few loaves of sourdough, maybe the cardamom buns.",
    },
    { start: 18.46, text: "That would be the test." },
    {
      start: 19.98,
      text: "If the sourdough sells out by 10, that's the answer.",
    },
    { start: 23.54, text: "If it doesn't, fine." },
    { start: 25.72, text: "I learned something and it cost me a Saturday." },
    {
      start: 29.26,
      text: "Oh, and I need to email the market people and ask what a stall costs and whether they've got a spot in March.",
    },
    { start: 37.16, text: "Okay, that's it." },
    { start: 38.56, text: "Saturday market first." },
  ],
} as const;
