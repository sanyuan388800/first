export function splitTipClauses(tips: string[]): string[] {
  return tips.flatMap((tip) =>
    tip
      .split(/[，,]/)
      .map((clause) => clause.trim())
      .filter(Boolean),
  );
}
