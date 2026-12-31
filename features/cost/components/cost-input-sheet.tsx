import { formatNumber } from '@/lib/number-display';
import { includedHrAllowance } from '../hr-cost-summary';
import {
  Worksheet,
  WorksheetToolbar,
  WorksheetMetrics,
  WorksheetSettings,
} from '@/components/workbench/worksheet';
import {
  Surface,
  Text,
  Disclosure,
  DisclosureSummary,
} from '@/components/ui/presentation';
import { SelectField } from '@/components/ui/select-field';
/** Direct personnel spreadsheet entry with optional year focus and Pool allowances. */
import { useState } from 'react';
import { ClipboardPaste, Copy, Plus, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatSgd } from '@/lib/formatters';
import {
  YEAR_BUCKETS,
  getActualYears,
  getAllowancePools,
  totalRowCost,
  totalRowMandays,
  type CostInputRow,
  type RateSettings,
  type ResourceType,
} from '@/features/cost/domain';
import {
  isLegacySubcontractRow,
  updatePersonnelCostRows,
} from '../personnel-cost-rows';
import { CostImportPanel } from './cost-import-panel';
import {
  mergePersonnelBulkRows,
  personnelBulkBasisFingerprint,
} from '../personnel-bulk-entry';
import { PersonnelBulkEntryPage } from '@/features/bulk-entry/personnel-entry';
import { useBusinessUnitOptions } from '@/features/master-data/business-unit-select';
import type { PersonnelTableView } from '../use-personnel-table-view';
import { PersonnelColumnSettings } from './personnel-column-settings';
import {
  movePersonnelRow,
  movePersonnelGroup,
  deletePersonnelGroup,
  type PersonnelGroupDelete,
  type PersonnelGroupMove,
  renamePersonnelGroup,
  setPersonnelGroupCategory,
  type PersonnelGroupCategoryChange,
  copyPersonnelGroup,
  nextPersonnelGroupCopyName,
  type PersonnelRowMove,
  type PersonnelGroupRename,
} from '../personnel-row-layout';
import {
  blankPersonnelRow,
  applyPersonnelModeChange,
  changePersonnelBasis,
  getPersonnelMode,
  preparePersonnelModeChange,
  hasPartialLegacyAllowance,
  patchPersonnelRows,
  personnelRowIssue,
  PersonnelAllowanceOptions,
  PersonnelLinesTable,
  type PersonnelYear,
} from './personnel-input-controls';

import { costRowsIncludingHQTravel } from '../group-cost-summary';
import {
  groupPersonnelRows,
  UNASSIGNED_PERSONNEL_GROUP,
} from '../personnel-table-layout';
import type { TravelSettings } from '../domain';

/** Keep cost totals compact and all year, entry and display controls directly above the grid. */
export function CostInputSheet({
  projectId,
  versionCode,
  rows: allRows,
  setRows: setAllRows,
  rateSettings,
  setRateSettings,
  resourceTypes: allResourceTypes,
  includedTravelCost,
  travelSettings,
  announce,
  canEditCost,
  tableView,
  travelControls,
  locked = false,
}: {
  travelControls?: React.ReactNode;
  projectId?: string;
  versionCode?: string;
  rows: CostInputRow[];
  setRows: React.Dispatch<React.SetStateAction<CostInputRow[]>>;
  rateSettings: RateSettings;
  setRateSettings: React.Dispatch<React.SetStateAction<RateSettings>>;
  resourceTypes: ResourceType[];
  includedTravelCost: number;
  travelSettings: TravelSettings;
  announce: (message: string) => void;
  canEditCost?: () => boolean;
  tableView: PersonnelTableView;
  locked?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(() => ({
    group: new Set<string>(),
    category: new Set<string>(),
  }));
  const [showImport, setShowImport] = useState(false);
  const [showBulkEntry, setShowBulkEntry] = useState(false);
  const businessUnits = useBusinessUnitOptions();
  const [copyGroup, setCopyGroup] = useState<{
    groupName: string;
    nextGroupName: string;
    rowIds: string[];
  } | null>(null);
  const {
    layout: { grouped, groupBy = 'group', yearIndex },
    columnSettings,
    presentation,
    setPresentation,
    grouping,
    setGrouping,
    setYearIndex,
  } = tableView;
  const rows = allRows.filter(
    (row) => !isLegacySubcontractRow(row, allResourceTypes),
  );
  const resources = allResourceTypes.filter(
    (resource) => resource.category === 'internal',
  );
  const groups = groupPersonnelRows(rows);
  const openCopyGroup = (groupName = groups[0]?.groupName) => {
    if (locked || (canEditCost && !canEditCost())) return;
    const group = groups.find((entry) => entry.groupName === groupName);
    if (!group) return;
    setCopyGroup({
      groupName: group.groupName,
      nextGroupName: nextPersonnelGroupCopyName(rows, group.groupName),
      rowIds: group.rows.map((row) => row.id),
    });
  };
  const insertGroupCopy = () => {
    if (!copyGroup || locked || (canEditCost && !canEditCost())) return;
    const request = {
      ...copyGroup,
      newRowIds: copyGroup.rowIds.map(() => `CI-${crypto.randomUUID()}`),
    };
    setAllRows((current) => {
      const next = copyPersonnelGroup(current, allResourceTypes, request);
      if (!next) {
        queueMicrotask(() =>
          announce(
            'The group changed or its new name already exists. Reopen Copy Group and try again.',
          ),
        );
        return current;
      }
      queueMicrotask(() =>
        announce(
          `${request.rowIds.length} rows copied to ${request.nextGroupName.trim()}.`,
        ),
      );
      return next;
    });
    setCopyGroup(null);
  };
  const [preferredMode, setPreferredMode] = useState<'sites' | 'mandays'>(() =>
    getPersonnelMode(rows) === 'mandays' ? 'mandays' : 'sites',
  );
  const inputMode = rows.length ? getPersonnelMode(rows) : preferredMode;
  const actualYears = getActualYears(rateSettings);
  const allowancePools = getAllowancePools(rateSettings, resources);
  const issues = rows.filter((row) =>
    personnelRowIssue(row, resources, rateSettings),
  );
  const displayedRows = costRowsIncludingHQTravel(
    rows,
    allResourceTypes,
    travelSettings,
  );
  const totalCost = displayedRows.reduce(
    (sum, row) => sum + totalRowCost(row),
    0,
  );
  const totalMd = rows.reduce((sum, row) => sum + totalRowMandays(row), 0);

  const applyRowLayout = (
    change:
      | PersonnelRowMove
      | PersonnelGroupRename
      | PersonnelGroupMove
      | PersonnelGroupCategoryChange,
  ) => {
    if (locked || (canEditCost && !canEditCost())) return;
    setAllRows((current) => {
      const next =
        'direction' in change
          ? movePersonnelGroup(current, allResourceTypes, change)
          : 'rowId' in change
            ? movePersonnelRow(current, allResourceTypes, change)
            : 'category' in change
              ? setPersonnelGroupCategory(current, allResourceTypes, change)
              : renamePersonnelGroup(current, allResourceTypes, change);
      if (next === null) {
        queueMicrotask(() =>
          announce(
            'Rows or groups changed. Review the latest table and try again.',
          ),
        );
        return current;
      }
      return next;
    });
  };

  const setRows: React.Dispatch<React.SetStateAction<CostInputRow[]>> = (
    change,
  ) => {
    if (locked) return;
    setAllRows((current) =>
      updatePersonnelCostRows(current, allResourceTypes, change),
    );
  };
  const deleteRow = (row: CostInputRow) => {
    if (
      locked ||
      !window.confirm(
        `Delete ${row.scope || row.id}? This removes the row from this cost version only.`,
      )
    )
      return;
    setRows((current) => current.filter((entry) => entry.id !== row.id));
    announce(`${row.scope || row.id} deleted.`);
  };
  const deleteGroup = (request: PersonnelGroupDelete) => {
    if (
      locked ||
      (canEditCost && !canEditCost()) ||
      !window.confirm(
        `Delete group ${request.groupName || UNASSIGNED_PERSONNEL_GROUP} and its ${request.rowIds.length} rows? This affects this cost version only.`,
      )
    )
      return;
    setAllRows((current) => {
      const next = deletePersonnelGroup(current, allResourceTypes, request);
      queueMicrotask(() =>
        announce(
          next
            ? 'Group deleted.'
            : 'The group changed. Review its rows before deleting again.',
        ),
      );
      return next ?? current;
    });
  };
  const openNew = () => {
    if (
      locked ||
      (canEditCost && !canEditCost()) ||
      !resources.some((resource) => resource.active)
    )
      return;
    const row = changePersonnelBasis(
      blankPersonnelRow(`CI-${crypto.randomUUID()}`, resources),
      inputMode === 'mixed' ? 'sites' : inputMode,
    );
    setAllRows((current) => [row, ...current]);
    if (grouping === 'category') {
      setCollapsed((current) => {
        const category = new Set(current.category);
        category.delete('');
        return { ...current, category };
      });
      requestAnimationFrame(() => {
        const added = document.querySelector(
          `[data-personnel-row="${row.id}"]`,
        );
        added?.scrollIntoView({ block: 'nearest' });
        added
          ?.querySelector<HTMLInputElement>(
            '[data-personnel-column="category"] input',
          )
          ?.focus();
      });
      announce('Cost row added under Uncategorized.');
      return;
    }
    announce('Cost row added at the top. Edit its cells directly.');
  };

  const addGroup = () => {
    if (
      locked ||
      (canEditCost && !canEditCost()) ||
      !resources.some((resource) => resource.active)
    )
      return;
    const id = `CI-${crypto.randomUUID()}`;
    setAllRows((current) => {
      const names = new Set(current.map((row) => row.groupName?.trim()));
      let number = 1;
      while (names.has(`Group ${number}`)) number += 1;
      const row = changePersonnelBasis(
        blankPersonnelRow(id, resources),
        inputMode === 'mixed' ? 'sites' : inputMode,
      );
      return [{ ...row, groupName: `Group ${number}` }, ...current];
    });
    setGrouping('group');
    announce('Group added. Edit its name and category in the group row.');
  };

  const changeMode = (mode: 'sites' | 'mandays') => {
    if (locked) return;
    const plan = preparePersonnelModeChange(rows, mode);
    if (plan.error) {
      announce(plan.error);
      return;
    }
    if (
      plan.clearedMandays > 0 &&
      !window.confirm(
        `Switch ${plan.affectedCount} cost row(s) to Sites? This clears ${plan.clearedMandays.toLocaleString('en-SG', { maximumFractionDigits: 4 })} MD across Y1–Y5. Enter the actual site counts and MD per Site.`,
      )
    )
      return;
    if (plan.affectedCount > 0) {
      setAllRows((current) => {
        const next = applyPersonnelModeChange(
          current,
          plan,
          allResourceTypes,
          locked,
        );
        if (next === null) {
          queueMicrotask(() =>
            announce(
              'Cost effort changed. Review the latest rows and try the mode switch again.',
            ),
          );
          return current;
        }
        return next;
      });
    }
    setPreferredMode(mode);
  };

  const viewControls = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Surface
        as="fieldset"
        variant="control-group"
        aria-label="HR cost row order"
      >
        {(
          [
            ['rows', 'Rows', 'Original row order / 原始行序'],
            ['group', 'Groups', 'By group / 按组显示'],
            ['category', 'Category', 'By category, A–Z / 按分类升序显示'],
          ] as const
        ).map(([value, label, title]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={grouping === value ? 'default' : 'ghost'}
            title={title}
            aria-pressed={grouping === value}
            onClick={() => setGrouping(value)}
          >
            {label}
          </Button>
        ))}
      </Surface>
      <PersonnelColumnSettings
        preferences={columnSettings.preferences}
        onSetVisible={columnSettings.setVisible}
        onMove={columnSettings.move}
        onReset={columnSettings.reset}
        ready={columnSettings.ready}
        storageAvailable={columnSettings.storageAvailable}
      />
    </div>
  );

  return (
    <>
      <WorksheetSettings en="Allowance & HQ travel" zh="补贴与 HQ 差旅">
        <WorksheetToolbar>
          {' '}
          <PersonnelAllowanceOptions
            selectedPools={allowancePools}
            partialLegacy={hasPartialLegacyAllowance(rateSettings, resources)}
            locked={locked}
            onToggle={(pool, selected) => {
              if (locked) return;
              setRateSettings((current) => {
                const existing = getAllowancePools(current, resources);
                return {
                  ...current,
                  allowancePools: selected
                    ? [...new Set([...existing, pool])]
                    : existing.filter((item) => item !== pool),
                };
              });
            }}
          />
        </WorksheetToolbar>
        {travelControls}
      </WorksheetSettings>
      <WorksheetMetrics
        items={[
          { label: 'HR Cost / 人力成本', value: formatSgd(totalCost) },
          {
            label: 'Mandays / 人天',
            value: `${formatNumber(totalMd)} MD`,
          },
          {
            label: 'Included Allowances / 已含补贴',
            value: formatSgd(
              includedHrAllowance(rows, allResourceTypes, rateSettings),
            ),
          },
          {
            label: 'Included HQ Travel / 已含差旅',
            value: formatSgd(includedTravelCost),
          },
        ]}
      />
      <Worksheet aria-label="HR cost worksheet">
        <Surface variant="sheet-controls">
          {/* One wrapping toolbar keeps year selection and entry actions next to the editable grid. */}
          <Surface
            as="div"
            variant="worksheet-toolbar"
            aria-label="Cost table controls"
          >
            <Surface
              as="div"
              variant="control-group"
              aria-label="Cost delivery year"
            >
              {[
                ...YEAR_BUCKETS.map((bucket, index) => ({
                  value: index as PersonnelYear,
                  label: bucket,
                })),
                { value: 'all' as PersonnelYear, label: 'All Years' },
              ].map((year) => (
                <Button
                  key={year.value}
                  type="button"
                  size="sm"
                  variant={yearIndex === year.value ? 'default' : 'ghost'}
                  className="gap-1"
                  aria-pressed={yearIndex === year.value}
                  onClick={() => setYearIndex(year.value)}
                >
                  {year.label}
                </Button>
              ))}
            </Surface>
            <Button
              type="button"
              size="sm"
              className="gap-1"
              disabled={
                locked || !resources.some((resource) => resource.active)
              }
              onClick={openNew}
            >
              <Plus className="size-3" />
              Add Row
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                locked || !resources.some((resource) => resource.active)
              }
              onClick={addGroup}
            >
              <Plus /> Add Group
            </Button>
            <fieldset
              className="flex min-w-0 flex-wrap items-center gap-2"
              aria-label="Cost input mode"
            >
              <span className="sr-only">Mode</span>
              <Surface as="div" variant="control-group">
                {(
                  [
                    ['sites', 'Sites'],
                    ['mandays', 'Direct MD'],
                  ] as const
                ).map(([mode, label]) => (
                  <Button
                    key={mode}
                    type="button"
                    size="sm"
                    variant={inputMode === mode ? 'default' : 'ghost'}

                    aria-pressed={inputMode === mode}
                    disabled={locked}
                    title={`Set all cost rows to ${label}`}
                    onClick={() => changeMode(mode)}
                  >
                    {label}
                  </Button>
                ))}
              </Surface>
              {inputMode === 'mixed' && (
                <Text as="span" tone="muted" textRole="body-small">
                  Mixed
                </Text>
              )}
            </fieldset>
          </Surface>
        </Surface>
        <WorksheetToolbar>
          <Text
            textRole="body-small"
            tone={issues.length ? 'warning' : 'muted'}
          >
            {locked
              ? 'Locked · View only'
              : issues.length
                ? `${issues.length} to review`
                : 'Calculated'}{' '}
            · {rows.length} rows
          </Text>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Surface variant="control-group" aria-label="Worksheet fields">
              <Button
                size="sm"
                variant={presentation === 'entry' ? 'secondary' : 'ghost'}
                aria-pressed={presentation === 'entry'}
                onClick={() => setPresentation('entry')}
              >
                Entry / 录入
              </Button>
              <Button
                size="sm"
                variant={presentation === 'detail' ? 'secondary' : 'ghost'}
                aria-pressed={presentation === 'detail'}
                onClick={() => setPresentation('detail')}
              >
                All fields / 全部字段
              </Button>
            </Surface>
            {viewControls}
          </div>
        </WorksheetToolbar>
        <PersonnelLinesTable
          collapsedGroups={collapsed[groupBy]}
          onToggleGroup={(name) =>
            setCollapsed((current) => {
              const next = new Set(current[groupBy]);
              if (next.has(name)) next.delete(name);
              else next.add(name);
              return { ...current, [groupBy]: next };
            })
          }
          rows={displayedRows}
          resources={resources}
          rates={rateSettings}
          actualYears={actualYears}
          yearIndex={yearIndex}
          grouped={grouped}
          groupBy={groupBy}
          columns={columnSettings.columns}
          onMoveRow={applyRowLayout}
          onRenameGroup={applyRowLayout}
          onApplyGroupCategory={applyRowLayout}
          onMoveGroup={applyRowLayout}
          onDeleteGroup={deleteGroup}
          onCopyGroup={openCopyGroup}
          locked={locked}
          announce={announce}
          onPatch={(id, patch) => {
            if (locked || (canEditCost && !canEditCost())) return;
            setAllRows((current) =>
              patchPersonnelRows(
                current,
                id,
                patch,
                allResourceTypes,
                rateSettings,
              ),
            );
          }}
          onDelete={deleteRow}
        />
        <Disclosure>
          <DisclosureSummary>Entry tools / 录入工具</DisclosureSummary>
          <WorksheetToolbar>
            {' '}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1"
              disabled={locked || !groups.length}
              onClick={() => openCopyGroup()}
            >
              <Copy className="size-3" />
              Copy Group
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1"
              disabled={
                locked || !resources.some((resource) => resource.active)
              }
              onClick={() => setShowBulkEntry(true)}
            >
              <ClipboardPaste className="size-3" />
              Bulk Entry
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1"
              disabled={locked}
              onClick={() => {
                if (!locked) setShowImport(!showImport);
              }}
            >
              <Upload className="size-3" />
              Import
            </Button>
          </WorksheetToolbar>
        </Disclosure>
        {showImport && !locked && (
          <CostImportPanel
            projectId={projectId}
            versionCode={versionCode}
            announce={announce}
            canApply={() => !locked && (!canEditCost || canEditCost())}
            rows={rows}
            setRows={setRows}
            resources={resources}
            rates={rateSettings}
            onClose={() => setShowImport(false)}
          />
        )}
        {copyGroup && (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) setCopyGroup(null);
            }}
          >
            <DialogContent size="sm">
              <DialogHeader>
                <DialogTitle>Copy Group</DialogTitle>
                <DialogDescription>
                  Copy all rows, categories and Y1–Y5 inputs into an independent
                  group.
                </DialogDescription>
              </DialogHeader>
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  insertGroupCopy();
                }}
              >
                <Surface
                  as="label"
                  variant="field"
                  textRole="body-main"
                  className="grid"
                >
                  Source group
                  <SelectField
                    aria-label="Source group"
                    className="h-9"
                    value={copyGroup.groupName}
                    disabled={locked}
                    onChange={(event) => openCopyGroup(event.target.value)}
                  >
                    {groups.map((group) => (
                      <option key={group.groupName} value={group.groupName}>
                        {group.groupName || UNASSIGNED_PERSONNEL_GROUP} ·{' '}
                        {group.rows.length} rows
                      </option>
                    ))}
                  </SelectField>
                </Surface>
                <Surface
                  as="label"
                  variant="field"
                  textRole="body-main"
                  className="grid"
                >
                  New group name
                  <Input
                    aria-label="New group name"
                    value={copyGroup.nextGroupName}
                    maxLength={200}
                    required
                    disabled={locked}
                    onChange={(event) =>
                      setCopyGroup({
                        ...copyGroup,
                        nextGroupName: event.target.value,
                      })
                    }
                  />
                </Surface>
                <Text as="p" tone="muted" textRole="body-small">
                  {copyGroup.rowIds.length} rows will be inserted. Edit the
                  copied quantities or scope as needed.
                </Text>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setCopyGroup(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={
                      locked ||
                      !copyGroup.nextGroupName.trim() ||
                      groups.some(
                        (group) =>
                          group.groupName === copyGroup.nextGroupName.trim(),
                      )
                    }
                  >
                    Insert Group Copy
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        )}
        {showBulkEntry && (
          <PersonnelBulkEntryPage
            businessUnits={businessUnits.map((unit) => unit.value)}
            projectId={projectId ?? 'project'}
            versionCode={versionCode ?? 'draft'}
            resources={resources}
            rows={rows}
            rates={rateSettings}
            locked={locked}
            onClose={() => setShowBulkEntry(false)}
            onConfirm={(newRows, basis) => {
              if (canEditCost && !canEditCost()) {
                announce(
                  'A project or cost-version change is in progress. Keep this preview open and try again when it finishes.',
                );
                return false;
              }
              if (
                locked ||
                basis !== personnelBulkBasisFingerprint(resources, rateSettings)
              ) {
                announce(
                  'The cost version or its rates changed. Review the table again.',
                );
                return false;
              }
              setAllRows((current) => mergePersonnelBulkRows(current, newRows));
              setShowBulkEntry(false);
              announce(`${newRows.length} cost rows saved.`);
              return true;
            }}
          />
        )}
      </Worksheet>
    </>
  );
}
