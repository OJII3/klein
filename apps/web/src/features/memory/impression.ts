export function formatImpression(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

export function impressionTone(value: number): string {
  if (value > 0) return "text-green-strong";
  if (value < 0) return "text-red";
  return "text-ink-faint";
}

export function impressionLabel(value: number): string {
  if (value >= 50) return "Very positive";
  if (value > 0) return "Positive";
  if (value <= -50) return "Very negative";
  if (value < 0) return "Negative";
  return "Neutral";
}
