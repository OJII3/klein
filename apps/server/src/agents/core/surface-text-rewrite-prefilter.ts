export type SurfaceTextRewritePrefilter = "wordlist" | "off";

export const SURFACE_TEXT_REWRITE_SLOP_PATTERNS: readonly RegExp[] = [
  /そのまま効(?:く|い|か)/u,
  /効いてくる/u,
  /効かせ(?:る|て|よう)/u,
  /(?:て|で)おいてあ(?:る|った)/u,
  /することができ(?:る|ます|た)/u,
  /を可能に(?:する|した|してい)/u,
  /が可能(?:です|だ|になる)/u,
  /(?:ている|という)状態(?:です|だ)/u,
  /でしょう(?:[。、！？!?\s]|ね|よ|$)/u,
  /と考えられます/u,
  /と思われます/u,
  /させていただき(?:ます|たい|ました)/u,
  /ということになります/u,
  /(?:効果的|効率的|包括的|積極的|実現可能|親和性)/u,
  /を活用(?:する|し|でき|した)/u,
  /に(?:貢献|寄与)(?:する|し|でき|した)/u,
  /する必要があります/u,
  /していく必要/u,
  /に取り組(?:む|み|んで|もう)/u,
  /という点で/u,
  /の観点から/u,
  /という側面/u,
  /(?:における|において(?!お))/u,
  /を実現(?:する|し|した|でき|します)/u,
  /が求められ(?:る|ます|ている)/u,
  /を通じて/u,
  /ていく中で/u,
  /を行(?:う|い|った)/u,
  /を実施(?:する|し|した|します)/u,
  /(?:ことが|のが)(?:重要|必要|可能)(?:です|だ)/u,
  /必要(?:です|となります)/u,
  /(?:いただけますと幸い|よろしくお願いいたします|いたします)/u,
];

const DEMONSTRATIVE = /それ|これ|その|あの|あれ/u;
const SENTENCE_BOUNDARY = /[。！？!?\n]/u;
const DEMONSTRATIVE_CHAIN_LENGTH = 3;

function hasDemonstrativeChain(text: string): boolean {
  return text
    .split(SENTENCE_BOUNDARY)
    .some((sentence) => sentence.split(DEMONSTRATIVE).length - 1 >= DEMONSTRATIVE_CHAIN_LENGTH);
}

export function shouldRewriteSurfaceText(
  text: string,
  prefilter: SurfaceTextRewritePrefilter,
): boolean {
  if (prefilter === "off") return true;
  if (hasDemonstrativeChain(text)) return true;
  return SURFACE_TEXT_REWRITE_SLOP_PATTERNS.some((pattern) => pattern.test(text));
}
