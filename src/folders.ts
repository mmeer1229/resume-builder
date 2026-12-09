// Folder name for one application: applications/<yyyy-mm>-<company>-<role>. Slugs are ASCII [a-z0-9-] only,
// so a hostile or odd company/role string cannot add path segments or reserved names.
export const slug = (s: string, max = 40): string =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");

export function applicationDir(month: string, company: string, role: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`Month must be YYYY-MM, got "${month}"`);
  const c = slug(company);
  const r = slug(role);
  if (!c || !r) throw new Error(`Company and role must each contain a letter or digit (got "${company}" / "${role}")`);
  return `applications/${month}-${c}-${r}`;
}

// File names for documents Mo sends out: MO_MEER_RESUME.pdf, MO_MEER_COVER_LETTER.pdf, MO_MEER_RESUME_DEV_MGR.pdf.
export const docFile = (doc: string, ext: string): string => `MO_MEER_${doc.toUpperCase().replace(/-/g, "_")}.${ext}`;
