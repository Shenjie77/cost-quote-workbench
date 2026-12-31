import { formatNumber } from '@/lib/number-display';
import { FieldSurfaceProvider } from '@/components/ui/field-surface';
import { Text, Surface } from '@/components/ui/presentation';
import { SelectField } from '@/components/ui/select-field';
import { CheckInput } from '@/components/ui/check-input';
import { formatMoney } from '@/lib/money';
/** Compact spreadsheet-style personnel entry. Mutations patch the latest raw inputs. */
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Save,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BusinessUnitSelect } from '@/features/master-data/business-unit-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  YEAR_BUCKETS,
  calculatedYearCost,
  getY1Year,
  roundMoney,
  totalRowCost,
  totalRowMandays,
  totalRowSites,
  yearRowMandays,
  type CostInputRow,
  type RateSettings,
  type ResourceType,
} from '../domain';
import type {
  PersonnelGroupMove,
  PersonnelGroupDelete,
  PersonnelGroupCategoryChange,
} from '../personnel-row-layout';
import { isLegacySubcontractRow } from '../personnel-cost-rows';
import {
  defaultPersonnelColumns,
  visiblePersonnelColumns,
  getPersonnelColumnSpec,
  type PersonnelColumnId,
} from '../personnel-columns';
import {
  getPersonnelAnnualColumn as annualColumn,
  personnelRowSections,
  resolvePersonnelTableColumns,
  type PersonnelTableLayout,
} from '../personnel-table-layout';
export { groupPersonnelRows } from '../personnel-table-layout';

export type PersonnelYear = PersonnelTableLayout['yearIndex'];
export type PersonnelMode = 'sites' | 'mandays';
export type PersonnelModeChangePlan = {
  mode: PersonnelMode;
  expectedRows: { id: string; allocation: string }[];
  changes: { id: string; mode: PersonnelMode }[];
  clearedMandays: number;
  affectedCount: number;
  error?: string;
};
export type PersonnelPool = NonNullable<ResourceType['pool']>;
type PersonnelDisplayEntry =
  | {
      kind: 'section';
      name: string;
      title: string;
      index: number;
      rowIds: string[];
      cost: number;
      mandays: number;
    }
  | { kind: 'row'; row: CostInputRow };
export type PersonnelRowMove = {
  rowId: string;
  targetRowId?: string;
  position: 'before' | 'after' | 'group-end';
  groupName?: string;
};
export type PersonnelGroupRename = {
  groupName: string;
  nextGroupName: string;
  rowIds: string[];
};
export const PERSONNEL_POOLS: PersonnelPool[] = ['LOCAL', 'ARP', 'HQ', 'OTHER'];
export type PersonnelInputPatch =
  | {
      field: 'groupName' | 'category' | 'scope' | 'bu' | 'reTypeId';
      value: string;
    }
  | { field: 'mdPerSite'; value: number }
  | {
      field: 'year';
      yearIndex: number;
      mode: 'sites' | 'mandays';
      value: number;
    };
const number = formatNumber;
const money = formatMoney;
const gridInput = 'w-full min-w-0';
const gridSelect = 'w-full min-w-0';
const cell = 'text-right tabular-nums';
const inputCell = '';
const scopeCell = 'sm:sticky sm:left-0 z-10';
const amountValid = (value: number, integer = false) =>
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1e6 &&
  (!integer || Number.isInteger(value));

export function blankPersonnelRow(
  id: string,
  resources: ResourceType[],
): CostInputRow {
  return {
    id,
    scope: '',
    bu: '',
    reTypeId:
      resources.find(
        (resource) => resource.category === 'internal' && resource.active,
      )?.id || '',
    inputMode: 'sites',
    mdPerSite: 0,
    years: YEAR_BUCKETS.map((bucket) => ({ bucket, sites: 0, cost: 0 })),
  };
}

/** Protect only the effort being replaced by an explicitly confirmed mode conversion. */
export const personnelAllocationFingerprint = (row: CostInputRow) =>
  JSON.stringify([
    row.inputMode || 'sites',
    row.mdPerSite,
    row.years.map((year) => [year.bucket, year.sites, year.mandays ?? null]),
  ]);
const personnelModeConversionIssue = (
  row: CostInputRow,
  mode: 'sites' | 'mandays',
) =>
  mode === 'mandays' &&
  row.inputMode !== 'mandays' &&
  row.years.some((_, index) => !amountValid(yearRowMandays(row, index)))
    ? 'Direct MD supports at most 1,000,000 MD per year. Keep Sites mode or split the effort into smaller rows.'
    : '';
export function changePersonnelBasis(
  row: CostInputRow,
  mode: 'sites' | 'mandays',
): CostInputRow {
  if ((row.inputMode || 'sites') === mode) return row;
  if (personnelModeConversionIssue(row, mode)) return row;
  return {
    ...row,
    inputMode: mode,
    mdPerSite: 0,
    years: row.years.map((year, index) =>
      mode === 'mandays'
        ? { ...year, sites: 0, mandays: yearRowMandays(row, index) }
        : { bucket: year.bucket, sites: 0, cost: 0 },
    ),
  };
}

export function getPersonnelMode(
  rows: CostInputRow[],
): PersonnelMode | 'mixed' {
  const modes = new Set(rows.map((row) => row.inputMode || 'sites'));
  return modes.size > 1 ? 'mixed' : modes.values().next().value || 'sites';
}

/** Preflight a whole-grid conversion without changing any row or inferring approval. */
export function preparePersonnelModeChange(
  rows: CostInputRow[],
  mode: PersonnelMode,
): PersonnelModeChangePlan {
  const affected = rows.filter((row) => (row.inputMode || 'sites') !== mode);
  const plan: PersonnelModeChangePlan = {
    mode,
    expectedRows: rows.map((row) => ({
      id: row.id,
      allocation: personnelAllocationFingerprint(row),
    })),
    changes: affected.map((row) => ({ id: row.id, mode })),
    clearedMandays:
      mode === 'sites'
        ? affected.reduce((sum, row) => sum + totalRowMandays(row), 0)
        : 0,
    affectedCount: affected.length,
  };
  for (const row of affected) {
    const issue = personnelModeConversionIssue(row, mode);
    if (issue) return { ...plan, error: `${row.scope || row.id}: ${issue}` };
  }
  return plan;
}

/** All-or-nothing conversion checks membership and effort against the latest raw rows. */
export function applyPersonnelModeChange(
  rows: CostInputRow[],
  plan: PersonnelModeChangePlan,
  resources: ResourceType[],
  locked = false,
): CostInputRow[] | null {
  if (locked || plan.error) return null;
  const personnel = rows.filter(
    (row) => !isLegacySubcontractRow(row, resources),
  );
  if (personnel.length !== plan.expectedRows.length) return null;
  const expected = new Map(
    plan.expectedRows.map((row) => [row.id, row.allocation]),
  );
  if (
    expected.size !== personnel.length ||
    personnel.some(
      (row) => expected.get(row.id) !== personnelAllocationFingerprint(row),
    )
  )
    return null;
  const changes = new Map(
    plan.changes.map((change) => [change.id, change.mode]),
  );
  if (
    changes.size !== plan.changes.length ||
    plan.changes.some(
      (change) => !expected.has(change.id) || change.mode !== plan.mode,
    )
  )
    return null;
  if (
    personnel.some(
      (row) => (row.inputMode || 'sites') !== plan.mode && !changes.has(row.id),
    )
  )
    return null;
  if (
    personnel.some(
      (row) =>
        changes.has(row.id) && personnelModeConversionIssue(row, plan.mode),
    )
  )
    return null;
  return rows.map((row) =>
    !isLegacySubcontractRow(row, resources) && changes.has(row.id)
      ? changePersonnelBasis(row, plan.mode)
      : row,
  );
}

/** Field patches cannot restore old costs, other years, imported source, or unrelated fields. */
export function patchPersonnelRows(
  rows: CostInputRow[],
  id: string,
  patch: PersonnelInputPatch,
  resources: ResourceType[],
  rates: RateSettings,
  locked = false,
): CostInputRow[] {
  if (locked) return rows;
  return rows.map((row) => {
    if (row.id !== id || isLegacySubcontractRow(row, resources)) return row;
    if (
      patch.field === 'scope' ||
      patch.field === 'bu' ||
      patch.field === 'category' ||
      patch.field === 'groupName'
    ) {
      if (
        patch.value.length >
        (patch.field === 'scope' ? 500 : patch.field === 'category' ? 120 : 200)
      )
        return row;
      return { ...row, [patch.field]: patch.value };
    }
    if (patch.field === 'reTypeId') {
      const re = resources.find((resource) => resource.id === patch.value);
      if (
        !re ||
        re.category !== 'internal' ||
        (!re.active && re.id !== row.reTypeId)
      )
        return row;
      return { ...row, reTypeId: patch.value };
    }
    if (patch.field === 'mdPerSite') {
      if (row.inputMode === 'mandays' || !amountValid(patch.value)) return row;
      return { ...row, mdPerSite: patch.value };
    }
    if (patch.field !== 'year') return row;
    if (
      (row.inputMode || 'sites') !== patch.mode ||
      !Number.isInteger(patch.yearIndex) ||
      patch.yearIndex < 0 ||
      patch.yearIndex >= YEAR_BUCKETS.length ||
      !amountValid(patch.value, patch.mode === 'sites')
    )
      return row;
    const next = {
      ...row,
      years: row.years.map((year, index) =>
        index === patch.yearIndex
          ? {
              ...year,
              ...(patch.mode === 'mandays'
                ? { mandays: patch.value }
                : { sites: patch.value }),
            }
          : year,
      ),
    };
    // This amount is derived from the latest row; the parent recalculates all
    // displayed costs against the current version's rates and allowance.
    next.years[patch.yearIndex] = {
      ...next.years[patch.yearIndex],
      cost: calculatedYearCost(next, patch.yearIndex, resources, rates),
    };
    return next;
  });
}

export function personnelRowIssue(
  row: CostInputRow,
  resources: ResourceType[],
  rates: RateSettings,
): string {
  if (!row.scope.trim()) return 'Enter Scope';
  if (!row.bu.trim()) return 'Enter BU';
  if (
    !resources.some(
      (resource) =>
        resource.id === row.reTypeId && resource.category === 'internal',
    )
  )
    return 'Unknown RE Type';
  if (
    !amountValid(row.mdPerSite) ||
    row.years.some(
      (year) =>
        !amountValid(year.sites, true) ||
        !Number.isFinite(year.cost) ||
        year.cost < 0 ||
        (row.inputMode === 'mandays' && !amountValid(Number(year.mandays))),
    )
  )
    return 'Invalid quantity';
  if (
    row.inputMode !== 'mandays' &&
    row.mdPerSite === 0 &&
    row.years.some((year) => year.sites > 0)
  )
    return 'Enter MD/Site';
  if (
    getY1Year(rates) === null &&
    (totalRowMandays(row) > 0 || totalRowCost(row) > 0)
  )
    return 'Set delivery dates';
  return '';
}

export function PersonnelNumberInput({
  value,
  label,
  onChange,
  locked = false,
  integer = false,
  announce,
}: {
  value: number;
  label: string;
  onChange: (value: number) => void;
  locked?: boolean;
  integer?: boolean;
  announce: (message: string) => void;
}) {
  return (
    <Input
      variant="grid"
      aria-label={label}
      type="number"
      min={0}
      max={1e6}
      step={integer ? 1 : 'any'}
      className={`${gridInput} text-right tabular-nums`}
      value={value}
      disabled={locked}
      onChange={(event) => {
        if (locked) return;
        const next = Number(event.target.value);
        if (!amountValid(next, integer)) {
          announce(
            integer
              ? 'Enter a whole number between 0 and 1,000,000.'
              : 'Enter a number between 0 and 1,000,000.',
          );
          return;
        }
        onChange(next);
      }}
    />
  );
}

const PERSONNEL_ROW_DRAG = 'application/x-ssr-personnel-row';
const columnWidth = (id: PersonnelColumnId) => {
  const annual = annualColumn(id);
  if (annual)
    return annual.field === 'sites'
      ? 65
      : annual.field === 'mandays'
        ? 76
        : 105;
  return {
    groupName: 160,
    category: 160,
    scope: 180,
    bu: 72,
    reType: 120,
    mdPerSite: 64,
    totalSites: 68,
    totalMd: 75,
    totalCost: 105,
    check: 70,
    action: 96,
  }[id as Exclude<PersonnelColumnId, `Y${number}:${string}`>];
};
export const personnelDropPosition = (
  clientY: number,
  top: number,
  height: number,
) => (clientY < top + height / 2 ? ('before' as const) : ('after' as const));

export function PersonnelLinesTable({
  rows,
  resources,
  rates,
  actualYears,
  yearIndex = 'all',
  grouped = false,
  groupBy = 'group',
  columns: requestedColumns,
  onPatch,
  onDelete,
  onMoveRow,
  onRenameGroup,
  onApplyGroupCategory,
  onMoveGroup,
  onDeleteGroup,
  onCopyGroup,
  collapsedGroups = new Set<string>(),
  onToggleGroup,
  locked = false,
  announce,
}: {
  rows: CostInputRow[];
  resources: ResourceType[];
  rates: RateSettings;
  actualYears: (number | null)[];
  yearIndex?: PersonnelYear;
  grouped?: boolean;
  groupBy?: PersonnelTableLayout['groupBy'];
  columns?: PersonnelColumnId[];
  onPatch: (id: string, patch: PersonnelInputPatch) => void;
  onDelete: (row: CostInputRow) => void;
  onMoveRow?: (move: PersonnelRowMove) => void;
  onRenameGroup?: (rename: PersonnelGroupRename) => void;
  onApplyGroupCategory?: (change: PersonnelGroupCategoryChange) => void;
  onMoveGroup?: (move: PersonnelGroupMove) => void;
  onDeleteGroup?: (request: PersonnelGroupDelete) => void;
  onCopyGroup?: (groupName: string) => void;
  collapsedGroups?: ReadonlySet<string>;
  onToggleGroup?: (groupName: string) => void;
  locked?: boolean;
  announce: (message: string) => void;
}) {
  const columns = resolvePersonnelTableColumns(
    requestedColumns || visiblePersonnelColumns(defaultPersonnelColumns()),
    yearIndex,
  );
  const hasAnnual = columns.some((id) => annualColumn(id));
  const byCategory = grouped && groupBy === 'category';
  const byGroup = grouped && !byCategory;
  const groups = grouped ? personnelRowSections(rows, groupBy) : [];
  const entries: PersonnelDisplayEntry[] = grouped
    ? groups.flatMap((group, index): PersonnelDisplayEntry[] => [
        {
          kind: 'section',
          name: group.name,
          title: group.title,
          index,
          rowIds: group.rows.map((row) => row.id),
          // Match the selected delivery year; all-years includes every annual bucket.
          cost: roundMoney(
            group.rows.reduce(
              (sum, row) =>
                sum +
                (yearIndex === 'all'
                  ? totalRowCost(row)
                  : (row.years[yearIndex]?.cost ?? 0)),
              0,
            ),
          ),
          mandays: group.rows.reduce(
            (sum, row) =>
              sum +
              (yearIndex === 'all'
                ? totalRowMandays(row)
                : yearRowMandays(row, yearIndex)),
            0,
          ),
        },
        ...group.rows.map((row) => ({ kind: 'row' as const, row })),
      ])
    : rows.map((row) => ({ kind: 'row', row }));
  const displayedRows = entries.flatMap((entry) =>
    entry.kind === 'row' ? [entry.row] : [],
  );
  const update = (id: string, patch: PersonnelInputPatch) => {
    if (!locked) onPatch(id, patch);
  };
  const sameCategory = (a: CostInputRow, b: CostInputRow) =>
    (a.category?.trim() || '') === (b.category?.trim() || '');
  const move = (request: PersonnelRowMove) => {
    if (!locked) onMoveRow?.(request);
  };
  const draggedRow = (event: React.DragEvent) => {
    const id = event.dataTransfer.getData(PERSONNEL_ROW_DRAG);
    return rows.some((row) => row.id === id) ? id : '';
  };
  const allowDrop = (event: React.DragEvent) => {
    if (
      !locked &&
      onMoveRow &&
      event.dataTransfer.types.includes(PERSONNEL_ROW_DRAG)
    ) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      return true;
    }
    return false;
  };
  const textColumn = columns.find((id) =>
    [
      'groupName',
      'category',
      'scope',
      'bu',
      'reType',
      'mdPerSite',
      'check',
      'action',
    ].includes(id),
  );
  const renderRowCell = (row: CostInputRow, id: PersonnelColumnId) => {
    const re = resources.find((resource) => resource.id === row.reTypeId);
    const unknown = !re || re.category !== 'internal';
    const mode = row.inputMode || 'sites';
    const annual = annualColumn(id);
    let content: React.ReactNode;
    let className = cell;
    if (
      id === 'groupName' ||
      id === 'category' ||
      id === 'scope' ||
      id === 'bu'
    ) {
      className =
        id === 'scope' && columns[0] === 'scope' ? scopeCell : inputCell;
      const value = row[id] || '';
      content = (
        <div className="w-full min-w-0">
          {id === 'bu' ? (
            <BusinessUnitSelect
              variant="grid"
              aria-label={`BU for ${row.id}`}
              className={gridSelect}
              title={value}
              value={value}
              disabled={locked}
              onChange={(event) =>
                update(row.id, { field: 'bu', value: event.target.value })
              }
            />
          ) : byCategory && id === 'category' ? (
            // Commit after editing so typing a category cannot move the focused row mid-word.
            <Input
              key={value}
              variant="grid"
              aria-label={`Category for ${row.id}`}
              className="w-full min-w-0"
              defaultValue={value}
              maxLength={120}
              placeholder="Category"
              disabled={locked}
              title={value}
              onBlur={(event) => {
                const next = event.currentTarget.value;
                if (next !== value)
                  update(row.id, { field: 'category', value: next });
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape') event.currentTarget.value = value;
                if (event.key === 'Enter' || event.key === 'Escape') {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
            />
          ) : (
            <Input
              variant="grid"
              aria-label={
                id === 'scope'
                  ? `Scope for row ${row.id}`
                  : id === 'category'
                    ? `Category for ${row.id}`
                    : `Group for ${row.id}`
              }
              className="w-full min-w-0"
              title={value}
              value={value}
              maxLength={id === 'scope' ? 500 : id === 'category' ? 120 : 200}
              disabled={locked}
              placeholder={
                id === 'groupName'
                  ? 'Group name'
                  : id === 'category'
                    ? 'Category'
                    : 'Scope'
              }
              onChange={(event) =>
                update(row.id, { field: id, value: event.target.value })
              }
            />
          )}
        </div>
      );
    } else if (id === 'reType') {
      className = inputCell;
      content = (
        <div className="w-full min-w-0">
          <SelectField
            variant="grid"
            aria-label={`RE Type for ${row.id}`}
            className="h-8 w-full min-w-0"
            title={
              re
                ? `${re.code} · ${re.name} · ${re.pool}${!re.active ? ' · Inactive' : ''}`
                : row.reTypeId
            }
            value={row.reTypeId}
            disabled={locked}
            onChange={(event) =>
              update(row.id, { field: 'reTypeId', value: event.target.value })
            }
          >
            {unknown && (
              <option value={row.reTypeId}>
                {row.reTypeId ? `Unknown: ${row.reTypeId}` : 'Select RE Type'}
              </option>
            )}
            {resources
              .filter(
                (resource) =>
                  resource.category === 'internal' &&
                  (resource.active || resource.id === row.reTypeId),
              )
              .map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                  {!resource.active ? ' · Inactive' : ''}
                </option>
              ))}
          </SelectField>
        </div>
      );
    } else if (id === 'mdPerSite') {
      className = inputCell;
      content = (
        <div className="w-full min-w-0">
          {mode === 'sites' ? (
            <PersonnelNumberInput
              label={`Mandays per site for ${row.id}`}
              value={row.mdPerSite}
              locked={locked || unknown}
              announce={announce}
              onChange={(value) =>
                update(row.id, { field: 'mdPerSite', value })
              }
            />
          ) : (
            <Text as="span" tone="muted" className="block text-right">
              —
            </Text>
          )}
        </div>
      );
    } else if (id === 'totalSites') content = number(totalRowSites(row));
    else if (id === 'totalMd') content = number(totalRowMandays(row));
    else if (id === 'totalCost') content = money(totalRowCost(row));
    else if (annual) {
      const { index, field } = annual;
      if (
        (field === 'sites' && mode === 'sites') ||
        (field === 'mandays' && mode === 'mandays')
      ) {
        className = inputCell;
        content = (
          <PersonnelNumberInput
            label={`${YEAR_BUCKETS[index]} ${field === 'sites' ? 'sites' : 'direct mandays'} for ${row.id}`}
            value={row.years[index]?.[field] || 0}
            integer={field === 'sites'}
            locked={locked || unknown}
            announce={announce}
            onChange={(value) =>
              update(row.id, { field: 'year', yearIndex: index, mode, value })
            }
          />
        );
      } else {
        className = cell;
        content =
          field === 'sites'
            ? '—'
            : field === 'mandays'
              ? number(yearRowMandays(row, index))
              : money(row.years[index]?.cost || 0);
      }
    } else if (id === 'check') {
      const issue = personnelRowIssue(row, resources, rates);
      className = 'px-2 py-0 text-center';
      content = (
        <Text
          title={issue || 'Calculated'}
          as="span"
          tone={issue ? 'warning' : 'success'}
          className=""
        >
          {issue ? 'Review' : 'OK'}
        </Text>
      );
    } else {
      const position = displayedRows.findIndex((line) => line.id === row.id);
      const adjacent = (offset: number) => {
        const target = displayedRows[position + offset];
        return target && (!byCategory || sameCategory(row, target))
          ? target
          : undefined;
      };
      const up = adjacent(-1),
        down = adjacent(1);
      className = 'sm:sticky sm:right-0 z-10 text-center';
      content = (
        <div className="flex h-8 items-center justify-center gap-0">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            draggable={!locked && !!onMoveRow}
            disabled={locked || !onMoveRow}
            aria-label={`Drag cost row ${row.id}`}
            title={
              byCategory
                ? 'Drag within this category'
                : 'Drag above/below a row or onto a group header'
            }
            className="flex w-5 cursor-grab items-center justify-center disabled:cursor-default"
            onDragStart={(event) => {
              if (locked || !onMoveRow) {
                event.preventDefault();
                return;
              }
              event.dataTransfer.setData(PERSONNEL_ROW_DRAG, row.id);
              event.dataTransfer.effectAllowed = 'move';
            }}
          >
            <GripVertical className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="w-5"
            disabled={locked || !onMoveRow || !up}
            aria-label={`Move cost row ${row.id} up`}
            onClick={() => {
              if (up)
                move({
                  rowId: row.id,
                  targetRowId: up.id,
                  position: 'before',
                  ...(byGroup
                    ? { groupName: (up.groupName || '').trim() }
                    : {}),
                });
            }}
          >
            <ArrowUp className="size-3" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="w-5"
            disabled={locked || !onMoveRow || !down}
            aria-label={`Move cost row ${row.id} down`}
            onClick={() => {
              if (down)
                move({
                  rowId: row.id,
                  targetRowId: down.id,
                  position: 'after',
                  ...(byGroup
                    ? { groupName: (down.groupName || '').trim() }
                    : {}),
                });
            }}
          >
            <ArrowDown className="size-3" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="w-5"
            disabled={locked}
            aria-label={`Delete cost row ${row.scope || row.id}`}
            onClick={() => {
              if (!locked) onDelete(row);
            }}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      );
    }
    return (
      <TableCell
        key={id}
        data-personnel-column={id}
        variant={
          className === inputCell || className === scopeCell
            ? 'editable'
            : 'numeric'
        }
        className={className}
      >
        {content}
      </TableCell>
    );
  };
  return (
    <Table
      // Rebuild the resizable colgroup when a view reveals or hides columns.
      key={columns.join('|')}
      className="w-max min-w-full"
      // Let every row extend the page; retain only horizontal scrolling for annual columns.
      containerClassName="h-auto max-h-none overflow-x-auto overflow-y-hidden overscroll-y-auto"
      onDragEnd={(event) => {
        event.currentTarget
          .querySelectorAll('[data-drop-position]')
          .forEach((element) => element.removeAttribute('data-drop-position'));
      }}
    >
      <caption className="sr-only">
        Inline cost grid. Edit Group, Category, Scope, BU, RE Type and annual
        effort directly.
      </caption>
      <TableHeader>
        <TableRow>
          {columns.map((id) => {
            const annual = annualColumn(id);
            return (
              <TableHead
                key={id}
                data-personnel-column={id}
                aria-sort={
                  byCategory && id === 'category' ? 'ascending' : undefined
                }
                className={
                  id === 'action' ? 'sm:sticky sm:right-0 z-20' : undefined
                }
                style={{ width: columnWidth(id), minWidth: columnWidth(id) }}
                title={
                  annual
                    ? `${YEAR_BUCKETS[annual.index]} · ${actualYears[annual.index] ?? 'Set dates'}`
                    : undefined
                }
                variant={
                  annual ||
                  ['mdPerSite', 'totalCost', 'totalMd', 'totalSites'].includes(
                    id,
                  )
                    ? 'numeric'
                    : 'default'
                }
              >
                {getPersonnelColumnSpec(id).label}
                {byCategory && id === 'category' && (
                  <ArrowUp
                    aria-hidden="true"
                    className="ml-1 inline-block size-3"
                  />
                )}
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {!hasAnnual && (
          <TableRow>
            <TableCell colSpan={columns.length}>
              No columns selected for{' '}
              {yearIndex === 'all' ? 'annual effort' : YEAR_BUCKETS[yearIndex]}.
              Use Columns to show them.
            </TableCell>
          </TableRow>
        )}
        {entries.map((entry) => {
          if (entry.kind === 'section') {
            const { title } = entry;
            const toggle = (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Expand or collapse ${groupBy} ${title}`}
                aria-expanded={!collapsedGroups.has(entry.name)}
                onClick={() => onToggleGroup?.(entry.name)}
              >
                {collapsedGroups.has(entry.name) ? '+' : '−'}
              </Button>
            );
            const totals = (
              <>
                <Text
                  as="span"
                  tone="muted"
                  textRole="body-small"
                  className="shrink-0"
                >
                  {entry.rowIds.length}{' '}
                  {entry.rowIds.length === 1 ? 'row' : 'rows'}
                </Text>
                <Text
                  aria-label={`${byCategory ? 'Category' : 'Group'} totals ${title}`}
                  as="span"
                  textRole="body-small"
                  className="financial-numeral inline-flex flex-wrap items-center gap-x-3 gap-y-1"
                >
                  <span
                    title={
                      yearIndex === 'all'
                        ? 'All Years'
                        : YEAR_BUCKETS[yearIndex]
                    }
                  >
                    <span className="sr-only">
                      {yearIndex === 'all'
                        ? 'All Years'
                        : YEAR_BUCKETS[yearIndex]}{' '}
                      Mandays{' '}
                    </span>
                    {number(entry.mandays)} MD
                  </span>
                  <strong>
                    <span className="sr-only">Cost </span>S$ {money(entry.cost)}
                  </strong>
                </Text>
              </>
            );
            if (byCategory)
              return (
                <TableRow
                  tone="subtotal"
                  key={`category:${entry.name}`}
                  data-personnel-category={entry.name}
                >
                  <TableCell colSpan={columns.length} variant="editable">
                    <Surface
                      variant="worksheet-group"
                      className="sticky left-0"
                    >
                      {toggle}
                      <strong className="min-w-0 break-words">{title}</strong>
                      {totals}
                    </Surface>
                  </TableCell>
                </TableRow>
              );
            const categoryValues = [
              ...new Set(
                groups[entry.index].rows.map(
                  (row) => row.category?.trim() || '',
                ),
              ),
            ];
            const category =
              categoryValues.length === 1 ? categoryValues[0] : '';
            return (
              <TableRow
                tone="subtotal"
                key={`group:${entry.name}`}
                data-personnel-group={entry.name}
                className="h-8"
                onDragOver={(event) => {
                  if (allowDrop(event))
                    event.currentTarget.setAttribute?.(
                      'data-drop-position',
                      'group',
                    );
                }}
                onDragLeave={(event) =>
                  event.currentTarget.removeAttribute('data-drop-position')
                }
                onDrop={(event) => {
                  event.currentTarget.removeAttribute?.('data-drop-position');
                  if (locked || !onMoveRow) return;
                  const rowId = draggedRow(event);
                  if (!rowId) return;
                  event.preventDefault();
                  move({
                    rowId,
                    position: 'group-end',
                    groupName: entry.name,
                  });
                }}
              >
                <TableCell colSpan={columns.length} variant="editable">
                  <FieldSurfaceProvider value="form">
                    <Surface
                      as="form"
                      variant="worksheet-group"
                      className="sticky left-0"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (locked || !onRenameGroup) return;
                        const value = (
                          event.currentTarget.elements.namedItem(
                            'groupName',
                          ) as HTMLInputElement | null
                        )?.value;
                        if (value === undefined || value.trim().length > 200)
                          return;
                        onRenameGroup({
                          groupName: entry.name,
                          nextGroupName: value.trim(),
                          rowIds: [...entry.rowIds],
                        });
                      }}
                    >
                      {toggle}
                      <Surface
                        as="label"
                        variant="inline-field"
                        className="flex items-center"
                      >
                        <Text textRole="body-small">Group</Text>
                        <Input
                          variant="default"
                          name="groupName"
                          aria-label={`Group name ${title}`}
                          defaultValue={entry.name}
                          placeholder="Unassigned Group"
                          title={title}
                          maxLength={200}
                          disabled={locked || !onRenameGroup}
                          className="w-36"
                        />
                      </Surface>
                      <Button
                        type="submit"
                        variant="ghost"
                        size="icon-sm"
                        disabled={locked || !onRenameGroup}
                        aria-label={`Save group name ${title}`}
                        title="Renaming to an existing group merges these rows into it."
                      >
                        <Save className="size-3" />
                        <span className="sr-only">Save / Merge</span>
                      </Button>
                      <Surface
                        as="label"
                        variant="inline-field"
                        className="flex items-center"
                      >
                        <Text textRole="body-small">Category</Text>
                        <Input
                          key={JSON.stringify(categoryValues)}
                          name="groupCategory"
                          aria-label={`Category for group ${title}`}
                          defaultValue={category}
                          placeholder={
                            categoryValues.length > 1
                              ? 'Mixed / 多个分类'
                              : 'Category'
                          }
                          maxLength={120}
                          disabled={locked || !onApplyGroupCategory}
                          variant="default"
                          title={`Category for group ${title}`}
                          className="w-36"
                          onKeyDown={(event) => {
                            if (event.key !== 'Enter') return;
                            event.preventDefault();
                            if (!locked)
                              onApplyGroupCategory?.({
                                groupName: entry.name,
                                rowIds: [...entry.rowIds],
                                category: event.currentTarget.value,
                              });
                          }}
                        />
                      </Surface>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="gap-1"
                        disabled={locked || !onApplyGroupCategory}
                        aria-label={`Apply category to group ${title}`}
                        onClick={(event) => {
                          if (locked || !onApplyGroupCategory) return;
                          const input = event.currentTarget
                            .closest('form')
                            ?.elements.namedItem(
                              'groupCategory',
                            ) as HTMLInputElement | null;
                          if (input)
                            onApplyGroupCategory({
                              groupName: entry.name,
                              rowIds: [...entry.rowIds],
                              category: input.value,
                            });
                        }}
                      >
                        Apply / 应用
                      </Button>
                      {(['up', 'down'] as const).map((direction) => {
                        const index = entry.index;
                        const target =
                          groups[index + (direction === 'up' ? -1 : 1)];
                        const Icon = direction === 'up' ? ArrowUp : ArrowDown;
                        return (
                          <Button
                            key={direction}
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="w-6"
                            aria-label={`Move group ${title} ${direction}`}
                            title={
                              direction === 'up'
                                ? 'Move entire group up'
                                : 'Move entire group down'
                            }
                            disabled={locked || !onMoveGroup || !target}
                            onClick={() => {
                              if (locked || !onMoveGroup || !target) return;
                              onMoveGroup({
                                groupName: entry.name,
                                targetGroupName: target.name,
                                direction,
                                rowIds: [...entry.rowIds],
                              });
                            }}
                          >
                            <Icon className="size-3" />
                          </Button>
                        );
                      })}
                      {onDeleteGroup && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete group ${title}`}
                          title="Delete group and its rows"
                          disabled={locked}
                          onClick={() => {
                            if (!locked)
                              onDeleteGroup({
                                groupName: entry.name,
                                rowIds: [...entry.rowIds],
                              });
                          }}
                        >
                          <Trash2 />
                        </Button>
                      )}
                      {onCopyGroup && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="gap-1"
                          aria-label={`Copy group ${title}`}
                          disabled={locked}
                          onClick={() => {
                            if (!locked) onCopyGroup(entry.name);
                          }}
                        >
                          <Copy className="size-3" />
                          Copy
                        </Button>
                      )}
                      {totals}
                    </Surface>
                  </FieldSurfaceProvider>
                </TableCell>
              </TableRow>
            );
          }
          const row = entry.row;
          if (
            grouped &&
            collapsedGroups.has(
              (byCategory ? row.category : row.groupName)?.trim() || '',
            )
          )
            return null;
          return (
            <TableRow
              key={`row:${row.id}`}
              data-personnel-row={row.id}
              className="h-8"
              onDragOver={(event) => {
                if (!allowDrop(event)) return;
                const rect = event.currentTarget.getBoundingClientRect();
                event.currentTarget.setAttribute?.(
                  'data-drop-position',
                  personnelDropPosition(event.clientY, rect.top, rect.height),
                );
              }}
              onDragLeave={(event) =>
                event.currentTarget.removeAttribute('data-drop-position')
              }
              onDrop={(event) => {
                event.currentTarget.removeAttribute?.('data-drop-position');
                if (locked || !onMoveRow) return;
                const rowId = draggedRow(event);
                if (!rowId || rowId === row.id) return;
                if (
                  byCategory &&
                  !rows.some(
                    (source) =>
                      source.id === rowId && sameCategory(source, row),
                  )
                )
                  return;
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                move({
                  rowId,
                  targetRowId: row.id,
                  position: personnelDropPosition(
                    event.clientY,
                    rect.top,
                    rect.height,
                  ),
                  ...(byGroup
                    ? { groupName: (row.groupName || '').trim() }
                    : {}),
                });
              }}
            >
              {columns.map((id) => renderRowCell(row, id))}
            </TableRow>
          );
        })}
        {!rows.length && (
          <TableRow>
            <TableCell colSpan={columns.length} className="text-center">
              No cost rows. Add Row to begin.
            </TableCell>
          </TableRow>
        )}
        {!!rows.length && (
          <TableRow tone="subtotal">
            {columns.map((id) => {
              const annual = annualColumn(id);
              let value: string =
                id === textColumn ? `Visible Total · ${rows.length} rows` : '';
              if (id === 'totalSites')
                value = number(
                  rows.reduce((sum, row) => sum + totalRowSites(row), 0),
                );
              else if (id === 'totalMd')
                value = number(
                  rows.reduce((sum, row) => sum + totalRowMandays(row), 0),
                );
              else if (id === 'totalCost')
                value = money(
                  roundMoney(
                    rows.reduce((sum, row) => sum + totalRowCost(row), 0),
                  ),
                );
              else if (annual) {
                const total = rows.reduce(
                  (sum, row) =>
                    sum +
                    (annual.field === 'mandays'
                      ? yearRowMandays(row, annual.index)
                      : row.years[annual.index]?.[annual.field] || 0),
                  0,
                );
                value =
                  annual.field === 'cost'
                    ? money(roundMoney(total))
                    : number(total);
              }
              return (
                <TableCell
                  key={id}
                  data-personnel-column={id}
                  className={
                    id === 'action'
                      ? 'sm:sticky sm:right-0 z-10'
                      : id === 'scope' && columns[0] === 'scope'
                        ? 'sm:sticky sm:left-0 z-10'
                        : cell
                  }
                >
                  {value}
                </TableCell>
              );
            })}
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}

export function hasPartialLegacyAllowance(
  settings: RateSettings,
  resources: ResourceType[],
) {
  if (
    settings.allowancePools !== undefined ||
    !Array.isArray(settings.allowanceResourceTypeIds)
  )
    return false;
  return PERSONNEL_POOLS.some((pool) => {
    const candidates = resources.filter(
      (resource) => resource.category === 'internal' && resource.pool === pool,
    );
    const selected = candidates.filter((resource) =>
      settings.allowanceResourceTypeIds!.includes(resource.id),
    );
    return selected.length > 0 && selected.length < candidates.length;
  });
}
/** Keep the four allowance Pool choices visible without altering historical selections. */
export function PersonnelAllowanceOptions({
  selectedPools,
  onToggle,
  locked = false,
  partialLegacy = false,
}: {
  selectedPools: PersonnelPool[];
  onToggle: (pool: PersonnelPool, selected: boolean) => void;
  locked?: boolean;
  partialLegacy?: boolean;
}) {
  return (
    <Surface as="div" variant="item">
      <Surface
        as="div"
        textRole="body-small"
        className="flex flex-wrap items-center gap-x-4 gap-y-1"
      >
        <span>3% Allowance</span>
        {PERSONNEL_POOLS.map((pool) => (
          <label key={pool} className="flex items-center gap-2">
            <CheckInput
              type="checkbox"
              aria-label={`3% allowance for ${pool}`}
              checked={selectedPools.includes(pool)}
              disabled={locked}
              onChange={(event) => {
                if (!locked) onToggle(pool, event.target.checked);
              }}
            />
            {pool}
          </label>
        ))}
      </Surface>
      {partialLegacy && (
        <Text as="p" tone="muted" textRole="body-small" className="mt-1">
          Existing individual selections are retained until edited. Changing
          these choices applies 3% to all RE Types in the selected Pools.
        </Text>
      )}
    </Surface>
  );
}
