import { socialAlt, socialCard, socialSize } from "./_og/social-card";

export const alt = socialAlt;
export const size = socialSize;
export const contentType = "image/png";

export default async function Image() {
  return socialCard();
}
