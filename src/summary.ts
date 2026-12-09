export function yearsOfExperience(start: string, asOf: Date): number {
  const [y = 0, m = 0] = start.split("-").map(Number);
  const months = (asOf.getFullYear() - y) * 12 + (asOf.getMonth() + 1 - m);
  return Math.max(0, Math.floor(months / 12));
}

export function renderSummary(template: string, years: number): string {
  const other = template.match(/\{\{(?!years\}\})[^}]*\}\}/);
  if (other) throw new Error(`Unknown summary token ${other[0]}`);
  return template.replaceAll("{{years}}", String(years));
}
