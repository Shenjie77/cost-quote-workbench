/** Shared personnel presentation rules for the inline grid and Excel export. */
import type { CostInputRow } from './domain.ts';
import type { PersonnelColumnId } from './personnel-columns.ts';

export type PersonnelGroupBy = 'group' | 'category';
export type PersonnelTableLayout = {
  grouped: boolean;
  groupBy?: PersonnelGroupBy;
  columns: PersonnelColumnId[];
  yearIndex: 0 | 1 | 2 | 3 | 4 | 'all';
};
export type PersonnelAnnualColumn = {
  index: number;
  field: 'sites' | 'mandays' | 'cost';
};
export type PersonnelHeaderSegment = {
  ids: PersonnelColumnId[];
  index?: number;
};
export const UNASSIGNED_PERSONNEL_GROUP = 'Unassigned Group';
export const UNCATEGORIZED_PERSONNEL = 'Uncategorized';

export function getPersonnelAnnualColumn(
  id: PersonnelColumnId,
): PersonnelAnnualColumn | null {
  const match = /^Y([1-5]):(sites|mandays|cost)$/.exec(id);
  return match
    ? {
        index: Number(match[1]) - 1,
        field: match[2] as PersonnelAnnualColumn['field'],
      }
    : null;
}

export const getPersonnelAnnualColumnLabel = (
  field: PersonnelAnnualColumn['field'],
) =>
  field === 'sites' ? 'Sites' : field === 'mandays' ? 'Mandays' : 'Cost (SGD)';

/** Preserve visible order; year focus never silently reveals a hidden column. */
export function resolvePersonnelTableColumns(
  columns: PersonnelColumnId[],
  yearIndex: PersonnelTableLayout['yearIndex'],
): PersonnelColumnId[] {
  const visible = [...new Set(columns)].filter((id) => {
    const annual = getPersonnelAnnualColumn(id);
    return (
      id !== 'action' &&
      (yearIndex === 'all' || !annual || annual.index === yearIndex)
    );
  });
  return [...visible, 'action'];
}

/** Merge only adjacent annual columns from the same year; split segments repeat the year. */
export function getPersonnelHeaderSegments(
  columns: PersonnelColumnId[],
): PersonnelHeaderSegment[] {
  const segments: PersonnelHeaderSegment[] = [];
  for (const id of columns) {
    const annual = getPersonnelAnnualColumn(id);
    const previous = segments.at(-1);
    if (annual && previous?.index === annual.index) previous.ids.push(id);
    else
      segments.push({ ids: [id], ...(annual ? { index: annual.index } : {}) });
  }
  return segments;
}

const categoryOrder = new Intl.Collator('zh-Hans', { numeric: true });

/** Sort the category headers only. Group order and the rows within each section stay in input order. */
export function personnelRowSections(
  rows: CostInputRow[],
  by: PersonnelGroupBy = 'group',
) {
  const sections = new Map<string, CostInputRow[]>();
  for (const row of rows) {
    const name =
      (by === 'category' ? row.category : row.groupName)?.trim() || '';
    const section = sections.get(name);
    if (section) section.push(row);
    else sections.set(name, [row]);
  }
  const result = Array.from(sections, ([name, members]) => ({
    name,
    title:
      name ||
      (by === 'category'
        ? UNCATEGORIZED_PERSONNEL
        : UNASSIGNED_PERSONNEL_GROUP),
    rows: members,
  }));
  if (by === 'category')
    result.sort(
      (a, b) =>
        Number(!a.name) - Number(!b.name) ||
        categoryOrder.compare(a.name, b.name),
    );
  return result;
}

/** Group edits always target actual group membership, independent of the current display. */
export function groupPersonnelRows(rows: CostInputRow[]) {
  return personnelRowSections(rows).map(({ name, rows }) => ({
    groupName: name,
    rows,
  }));
}

/** Entry projection only: never alters quantities, hidden preferences, or the underlying rows. */
export function personnelEntryColumns(
  columns: PersonnelColumnId[],
  rows: CostInputRow[],
  showGroupHeaders: boolean,
  yearIndex: PersonnelTableLayout['yearIndex'],
): PersonnelColumnId[] {
  const hasSites =
    !rows.length || rows.some((row) => row.inputMode !== 'mandays');
  const hasMandays = rows.some((row) => row.inputMode === 'mandays');
  const mixedCategories =
    showGroupHeaders &&
    groupPersonnelRows(rows).some(
      (group) =>
        new Set(group.rows.map((row) => row.category?.trim() || '')).size > 1,
    );
  return resolvePersonnelTableColumns(columns, yearIndex).filter((id) => {
    if (id === 'groupName') return !showGroupHeaders;
    if (id === 'category') return !showGroupHeaders || mixedCategories;
    if (id === 'mdPerSite') return hasSites;
    if (id === 'totalSites' || id === 'totalMd' || id === 'check') return false;
    if (id === 'totalCost') return yearIndex === 'all';
    const annual = getPersonnelAnnualColumn(id);
    if (!annual) return true;
    return annual.field === 'sites'
      ? hasSites
      : annual.field === 'mandays'
        ? hasMandays
        : yearIndex !== 'all';
  });
}
