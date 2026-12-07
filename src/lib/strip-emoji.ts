/**
 * Removes emoji pictures from short UI text such as notification titles (patient pages use line icons,
 * never emojis; rezhina 2026-12-07). Text symbols that are only emoji with a variation selector,
 * like ©, ® and digits, are kept unless they are shown as emoji.
 */
const EMOJI =
  /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️)(?:\p{Emoji_Modifier}|️|⃣|‍(?:\p{Emoji_Presentation}|\p{Extended_Pictographic})️?)*/gu;

export const stripEmoji = (text: string): string => text.replace(EMOJI, '').replace(/\s{2,}/g, ' ').trim();
