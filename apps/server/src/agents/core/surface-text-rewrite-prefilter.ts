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
  /(?:[\s\S]*?(?:それ|これ|その|あの|あれ)){3}/u,
];

export function shouldRewriteSurfaceText(
  text: string,
  prefilter: SurfaceTextRewritePrefilter,
): boolean {
  if (prefilter === "off") return true;
  return SURFACE_TEXT_REWRITE_SLOP_PATTERNS.some((pattern) => pattern.test(text));
}
