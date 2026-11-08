import { formatPercent } from '@/lib/number-display';
import { WorksheetToolbar } from '@/components/workbench/worksheet';
import { Surface, Text } from '@/components/ui/presentation';
import { CheckInput } from '@/components/ui/check-input';
import { QuoteGroupFields } from './quote-group-fields';
import { groupFor } from './quotation-groups';
/** Internal line pricing grid; customer workbooks receive only commercial line fields. */
import { useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  refreshCostQuoteLines,
  refreshScopeRiskShares,
} from './refresh-cost-lines';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  assignQuoteScopePercentages,
  savedScopeAllocations,
  resolveQuoteCostBindings,
} from './scope-allocation';
import { QuoteScopeDialog } from './quote-scope-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { CostExportSnapshot } from '@/features/cost/contracts';
import { roundMoney } from '@/features/cost/domain';
import { formatSgd } from '@/lib/formatters';
import type { PricingSettings } from './domain';
import type {
  ManualQuoteLine,
  QuoteLine,
  QuoteLineMode,
} from './excel-template-types';
import {
  buildQuoteLines,
  calculateManualQuoteLines,
  MAX_QUOTE_LINES,
  quoteScopeCosts,
} from './quote-lines';
import { allocateQuotePercentages } from './percentage-allocation';
import { allocateLinePricing, lineCostAmounts } from './line-pricing';
import { QuoteNumberInput } from './quote-number-input';

const MODES: Array<{ value: QuoteLineMode; label: string }> = [
  { value: 'single', label: 'Total by Category · 分类总价' },
  { value: 'scope', label: 'By Scope · 按 Scope 汇总' },
  { value: 'group', label: 'By cost Group · 按成本分组' },
  { value: 'item', label: 'By cost item · 按成本条目' },
  { value: 'manual', label: 'Custom lines · 自定义明细' },
];

/** Calculate each line's sales GP using the same weighted BU share as the complete quote. */
function salesGp(cost: number, amount: number, share: number): number {
  const shareAmount = roundMoney((amount * share) / 100);
  const profit = roundMoney(amount - cost - shareAmount);
  return amount > 0 ? (profit / amount) * 100 : 0;
}

/** Price and GP edits change the total; quote-share edits redistribute the current total only. */
export function QuoteLinesEditor({
  pricing,
  setPricing,
  lines,
  allocatedLines,
  disabled,
  embedded = false,
  costSnapshot,
  totalCost = 0,
  weightedProfitShareRate = 0,
}: {
  pricing: PricingSettings;
  setPricing: React.Dispatch<React.SetStateAction<PricingSettings>>;
  lines: QuoteLine[];
  /** Retained for old callers; line pricing no longer uses an overall target price. */
  gpTargetPrice?: number;
  allocatedLines?: ManualQuoteLine[];
  disabled: boolean;
  embedded?: boolean;
  costSnapshot?: CostExportSnapshot;
  totalCost?: number;
  weightedProfitShareRate?: number;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const [allocationError, setAllocationError] = useState('');
  const independent = pricing.manualPricingBasis === 'line-gp';
  const mode = independent
    ? (pricing.lineSourceMode ?? 'manual')
    : (pricing.lineMode ?? 'single');
  const editable = pricing.lineMode === 'manual';
  const effective = allocatedLines ?? pricing.manualLines ?? [];
  const metadata = new Map(effective.map((line) => [line.id, line]));
  const currentTotal = roundMoney(
    lines.reduce((sum, line) => sum + line.amount, 0),
  );
  const generatedCosts =
    costSnapshot && pricing.lineMode !== 'manual'
      ? buildQuoteLines(costSnapshot, pricing.lineMode, totalCost)
      : undefined;
  // Cost weights are captured independently of prices. Changing revenue shares never changes these weights.
  const draftLines: ManualQuoteLine[] = lines.map(
    ({ amount, ...line }, index) => ({
      ...line,
      ...(editable ? metadata.get(line.id) : {}),
      costWeight: editable
        ? (metadata.get(line.id)?.costWeight ?? amount)
        : (generatedCosts?.[index]?.amount ?? amount),
    }),
  );
  const costs = lineCostAmounts(draftLines, totalCost);
  const scopeOptions = costSnapshot
    ? quoteScopeCosts(
        costSnapshot,
        Math.max(
          0,
          totalCost - (costSnapshot.manualCosts.riskContingency || 0),
        ),
      )
    : [];
  const quoteShare = (line: QuoteLine) =>
    currentTotal > 0 ? (line.amount / currentTotal) * 100 : 0;

  /** Persist internal pricing intent and detached costs; no global target can override the line total. */
  const saveLines = (
    next: ManualQuoteLine[],
    sourceMode: QuoteLineMode = mode,
    riskScopeShares = pricing.riskScopeShares,
    metadataPatch?: Pick<PricingSettings, 'lineGroups' | 'lineRemarks'>,
  ) => {
    if (disabled) return;
    const bound = costSnapshot
      ? resolveQuoteCostBindings(next, costSnapshot, totalCost, riskScopeShares)
      : { lines: next, errors: [] };
    if (bound.errors.length) {
      setAllocationError(bound.errors[0]);
      return;
    }
    const calculated = allocateLinePricing(
      bound.lines,
      totalCost,
      weightedProfitShareRate,
    );
    setPricing((current) => {
      const { manualTargetPrice: _target, ...rest } = current;
      return {
        ...rest,
        ...metadataPatch,
        lineMode: 'manual',
        manualPricingBasis: 'line-gp',
        lineSourceMode: sourceMode,
        riskScopeShares,
        manualLines: calculated.lines,
        // Preserve the outgoing custom draft even for legacy workspaces without a cache.
        customLinesDraft:
          sourceMode === 'manual'
            ? calculated.lines
            : mode === 'manual'
              ? draftLines
              : current.customLinesDraft,
      };
    });
  };

  const refreshFromCost = () => {
    if (disabled || !costSnapshot || mode === 'manual') return;
    const source = buildQuoteLines(costSnapshot, mode, totalCost);
    if (source.length > MAX_QUOTE_LINES) {
      setAllocationError(
        `Cost refresh exceeds ${MAX_QUOTE_LINES} quotation lines. Choose a grouped layout.`,
      );
      return;
    }
    const refreshed = refreshCostQuoteLines(draftLines, source, pricing);
    const refreshedRiskShares = refreshScopeRiskShares(
      pricing.riskScopeShares,
      scopeOptions,
    );
    if (
      !window.confirm(
        `Refresh ${source.length} quotation lines from current costs and categories? ${refreshed.matched} matched lines keep pricing, remarks and quotation group overrides. ${refreshed.newCount} new or split lines start at 45% GP; ${refreshed.removedCount} unmatched old lines are replaced. Cost shares and totals will be recalculated; Risk is redistributed across current Scopes.`,
      )
    )
      return;
    setAllocationError('');
    const next = refreshed.lines.map((line) => ({
      ...line,
      costScopeAllocations:
        mode === 'scope' && refreshedRiskShares !== undefined
          ? scopeOptions
              .filter(
                (scope) =>
                  scope.description === line.description &&
                  (scope.category ?? '') === (line.category ?? ''),
              )
              .map((scope) => ({ key: scope.key, percentage: 100 }))
          : undefined,
    }));
    saveLines(next, mode, refreshedRiskShares, {
      lineGroups: refreshed.lineGroups,
      lineRemarks: refreshed.lineRemarks,
    });
  };

  /** Regroup cost-backed rows explicitly, starting every new row at 45% GP and matching cost/quote weights. */
  const selectMode = (nextMode: QuoteLineMode) => {
    if (disabled) return;
    if (nextMode === mode) return;
    setAllocationError('');
    if (nextMode === 'manual') {
      saveLines(pricing.customLinesDraft ?? draftLines, nextMode);
      return;
    }
    const source = costSnapshot
      ? buildQuoteLines(costSnapshot, nextMode, totalCost)
      : lines;
    if (source.length > MAX_QUOTE_LINES) return;
    saveLines(
      source.map(({ amount, ...line }) => ({
        ...line,
        costWeight: amount,
        costScopeAllocations:
          nextMode === 'scope' && pricing.riskScopeShares !== undefined
            ? scopeOptions
                .filter(
                  (scope) =>
                    scope.description === line.description &&
                    (scope.category ?? '') === (line.category ?? ''),
                )
                .map((scope) => ({ key: scope.key, percentage: 100 }))
            : undefined,
        targetGrossMargin: 45,
        priceFixed: false,
        allocationFixed: false,
      })),
      nextMode,
    );
  };

  /** Update only the selected line; the domain derives its price or GP and sums all row amounts. */
  const updateLine = (id: string, patch: Partial<ManualQuoteLine>) => {
    if (disabled) return;
    setAllocationError('');
    saveLines(
      draftLines.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    );
  };

  /** Set a custom cost percentage, preserving the other rows' relative cost shares and the complete project cost. */
  const updateCostWeight = (id: string, percentage: number) => {
    if (disabled || mode !== 'manual' || draftLines.length < 2) return;
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100)
      return;
    const otherWeight = draftLines.reduce(
      (sum, line) => sum + (line.id === id ? 0 : (line.costWeight ?? 0)),
      0,
    );
    setAllocationError('');
    saveLines(
      draftLines.map((line) => ({
        ...line,
        costScopeKeys: undefined,
        costScopeAllocations: undefined,
        riskAllocationPercent: undefined,
        unboundCostWeight: undefined,
        costWeight:
          line.id === id
            ? percentage
            : (100 - percentage) *
              (otherWeight > 0
                ? (line.costWeight ?? 0) / otherWeight
                : 1 / (draftLines.length - 1)),
      })),
    );
  };

  /** Adjust a selling share against the current total, retaining locks and equally sharing the remainder. */
  const updateQuoteShare = (id: string, allocationWeight: number) => {
    if (disabled) return;
    const requested = draftLines.map((line) => {
      // Old manual rows used unrestricted relative weights; only explicit percentage locks retain that field.
      const normalized = line.allocationFixed
        ? line
        : {
            ...line,
            allocationWeight:
              currentTotal > 0
                ? (roundMoney(line.quantity * line.unitPrice) / currentTotal) *
                  100
                : 0,
          };
      return line.id === id
        ? {
            ...normalized,
            allocationWeight,
            allocationFixed: true,
            priceFixed: false,
          }
        : normalized;
    });
    const allocation = allocateQuotePercentages(requested, currentTotal);
    if (allocation.errors.length) {
      setAllocationError(allocation.errors[0]);
      return;
    }
    setAllocationError('');
    // These amounts now express the chosen quote shares; their displayed GP is derived, not reapplied.
    saveLines(
      allocation.lines.map(({ targetGrossMargin: _gp, ...line }) => line),
    );
  };

  /** A custom line has no source cost; entering a price must not steal cost from existing cost-backed rows. */
  const addLine = () => {
    const custom =
      mode === 'manual' ? draftLines : (pricing.customLinesDraft ?? draftLines);
    if (disabled || custom.length >= MAX_QUOTE_LINES) return;
    setAllocationError('');
    saveLines(
      [
        ...custom,
        {
          id: `quote-line-${globalThis.crypto.randomUUID()}`,
          description: '',
          quantity: 1,
          unit: 'lot',
          unitPrice: 0,
          costWeight: 0,
          targetGrossMargin: 45,
          priceFixed: false,
          allocationFixed: false,
        },
      ],
      'manual',
    );
  };

  /** Keep the project cost reconciled across remaining rows after explicitly removing a quotation item. */
  const removeLine = (id: string) => {
    if (disabled) return;
    setAllocationError('');
    saveLines(
      draftLines.filter((line) => line.id !== id),
      'manual',
    );
  };

  const lineErrors = independent
    ? allocateLinePricing(draftLines, totalCost, weightedProfitShareRate).errors
    : calculateManualQuoteLines(draftLines).errors;

  return (
    <Surface
      as="section"
      variant={embedded ? 'plain' : 'panel'}
      tone={'inherit'}
      className=""
      aria-label="Quotation details"
    >
      <WorksheetToolbar aria-label="Quotation worksheet controls">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowDetails((v) => !v)}
          aria-pressed={showDetails}
        >
          Section · allocations · locks · remarks / 章节、分摊、锁定与备注
        </Button>
        <h2 className="sr-only">
          Quotation details{' '}
          <Text as="span" tone="muted" textRole="body-small" className="ml-1">
            报价明细
          </Text>
        </h2>
        <Select
          value={mode}
          onValueChange={(value) => selectMode(value as QuoteLineMode)}
          disabled={disabled}
        >
          <SelectTrigger
            aria-label="Quotation detail mode"
            className="w-[230px]"
          >
            <SelectValue>
              {MODES.find((entry) => entry.value === mode)?.label}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {MODES.map((entry) => (
              <SelectItem key={entry.value} value={entry.value}>
                {entry.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {costSnapshot && mode !== 'manual' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={refreshFromCost}
          >
            <RefreshCw /> Refresh from Cost
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={addLine}
          disabled={disabled || lines.length >= MAX_QUOTE_LINES}
        >
          <Plus /> Add line
        </Button>
        <Text
          as="span"
          tone="muted"
          textRole="body-small"
          className="tabular-nums"
        >
          {lines.length} {lines.length === 1 ? 'line' : 'lines'}
        </Text>
      </WorksheetToolbar>
      {showDetails && (
        <>
          {' '}
          <Surface as="p" variant="body" tone="muted" textRole="body-small">
            Weight = cost share. Quote share starts at cost weight and can be
            adjusted. Line GP and Price determine the total; GP includes BU
            profit share, before discount.
            <span className="block">
              Weight 为成本占比，Custom lines
              可调整，其他行按原成本比例分摊余额；报价比例可调，未锁定行均分剩余比例。逐行定价后汇总总价；GP
              含分成、未扣整单折扣。点击 Cost 可设置 Scope 和 Risk
              分配比例，成本更新后自动重算。手动调整 Weight 后解除来源与 Risk
              绑定，恢复按成本权重分摊。
            </span>
          </Surface>
        </>
      )}
      {(allocationError || lineErrors[0]) && (
        <Surface
          role="alert"
          as="p"
          variant="footer"
          tone="danger"
          textRole="body-small"
        >
          {allocationError || lineErrors[0]}
        </Surface>
      )}
      {showDetails && (
        <>
          {' '}
          <Text as="p" tone="muted" textRole="body-small">
            {mode === 'group' && (
              <>
                Cost Groups follow the Group field in HR Cost. Blank groups use
                Unassigned Group; subcontract and additional costs stay
                separate.{' '}
              </>
            )}
            Category follows cost categories. Section is an optional
            customer-facing quotation chapter, available under each category
            field. Grand Total includes all sections; internal cost and GP
            include all service lines. 分类沿用成本 Category；Section
            仅用于客户报价章节，可按需展开设置。
            {mode !== 'manual' &&
              ' After editing cost categories, use Refresh from Cost to update saved quotation rows. 旧报价中已保存的默认分类不会自动覆盖，请通过 Refresh from Cost 同步。'}
          </Text>
        </>
      )}
      {/* All internal pricing controls share one grid; customer previews and files omit these internal columns. */}
      <Table
        containerClassName="max-h-[360px]"
        aria-label="Quotation details grid"
        className={showDetails ? 'min-w-[1340px]' : 'min-w-[900px]'}
      >
        <TableHeader className="sticky top-0 z-10">
          <TableRow>
            {showDetails && <TableHead className="w-10">#</TableHead>}
            <TableHead>Description</TableHead>
            <TableHead>Category / 成本分类</TableHead>

            <TableHead variant="numeric" className="w-20 text-right">
              Quantity
            </TableHead>

            <TableHead className="w-16">Unit</TableHead>
            <TableHead variant="numeric" className="w-28 text-right">
              Cost
            </TableHead>
            {showDetails && (
              <TableHead
                variant="numeric"
                className="w-20 text-right"
                title="Allocated cost / total project cost"
              >
                Weight %
              </TableHead>
            )}
            {showDetails && (
              <TableHead variant="numeric" className="w-24 text-right">
                Quote share %
              </TableHead>
            )}
            <TableHead variant="numeric" className="w-24 text-right">
              Target GP %
            </TableHead>
            <TableHead
              variant="numeric"
              className="w-28 text-right"
              title="Selling price per unit"
            >
              Price / Unit
            </TableHead>
            {showDetails && (
              <TableHead className="w-12 text-center">Lock</TableHead>
            )}
            <TableHead variant="numeric" className="w-28 text-right">
              Amount
            </TableHead>
            {showDetails && (
              <TableHead className="min-w-48">Remark (internal)</TableHead>
            )}
            <TableHead className="w-10">
              <span className="sr-only">Remove</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line, index) => {
            const saved = metadata.get(line.id);
            const actualGp = salesGp(
              costs[index] ?? 0,
              line.amount,
              weightedProfitShareRate,
            );
            const targetGp = !editable
              ? pricing.targetGrossMargin
              : independent &&
                  saved?.targetGrossMargin !== undefined &&
                  !saved.priceFixed
                ? saved.targetGrossMargin
                : actualGp;
            return (
              <TableRow key={line.id}>
                {showDetails && <TableCell>{index + 1}</TableCell>}
                <TableCell>
                  <div className="flex min-w-0 items-start gap-1">
                    {editable ? (
                      <Textarea
                        aria-label={`Line ${index + 1} description`}
                        value={line.description}
                        maxLength={4000}
                        disabled={disabled}
                        onChange={(event) =>
                          updateLine(line.id, {
                            description: event.target.value,
                          })
                        }
                        rows={1}
                        className="min-w-0 whitespace-pre-wrap"
                      />
                    ) : (
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                        {line.description}
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <QuoteGroupFields
                    showSection={showDetails}
                    label={`Line ${index + 1}`}
                    disabled={disabled}
                    value={groupFor(
                      line,
                      pricing.lineGroups,
                      pricing.sectionNames,
                    )}
                    sections={Object.values(pricing.lineGroups ?? {}).map(
                      (g) => g.section ?? '',
                    )}
                    categories={Object.values(pricing.lineGroups ?? {}).map(
                      (g) => g.category,
                    )}
                    onChange={(group) =>
                      setPricing((current) => ({
                        ...current,
                        lineGroups: { ...current.lineGroups, [line.id]: group },
                      }))
                    }
                  />
                </TableCell>

                <TableCell
                  variant="numeric"
                  className="financial-numeral text-right"
                >
                  {editable ? (
                    <QuoteNumberInput
                      key={`qty-${line.quantity}`}
                      label={`Line ${index + 1} quantity`}
                      min={0.0001}
                      max={1000000}
                      value={line.quantity}
                      disabled={disabled}
                      onCommit={(quantity) => updateLine(line.id, { quantity })}
                    />
                  ) : (
                    line.quantity
                  )}
                </TableCell>

                <TableCell>
                  {editable ? (
                    <Input
                      variant="grid"
                      aria-label={`Line ${index + 1} unit`}
                      value={line.unit}
                      maxLength={40}
                      disabled={disabled}
                      onChange={(event) =>
                        updateLine(line.id, { unit: event.target.value })
                      }
                    />
                  ) : (
                    line.unit
                  )}
                </TableCell>
                <TableCell
                  variant="numeric"
                  className="financial-numeral text-right"
                >
                  {costSnapshot ? (
                    <QuoteScopeDialog
                      lineNumber={index + 1}
                      amount={costs[index] ?? 0}
                      scopes={scopeOptions}
                      selectedKeys={saved?.costScopeKeys ?? []}
                      allocations={
                        saved ? savedScopeAllocations(saved) : undefined
                      }
                      riskAmount={costSnapshot.manualCosts.riskContingency || 0}
                      riskScopeShares={pricing.riskScopeShares}
                      disabled={disabled || totalCost <= 0}
                      onSave={(keys, percentages, riskShares) => {
                        const next = assignQuoteScopePercentages(
                          mode === 'scope'
                            ? draftLines.map((row) => {
                                const scope = scopeOptions.find(
                                  (item) =>
                                    item.description === row.description,
                                );
                                return savedScopeAllocations(row) ===
                                  undefined && scope
                                  ? {
                                      ...row,
                                      costScopeAllocations: [
                                        { key: scope.key, percentage: 100 },
                                      ],
                                    }
                                  : row;
                              })
                            : draftLines,
                          line.id,
                          keys.length ||
                            (saved &&
                              savedScopeAllocations(saved) !== undefined)
                            ? keys.map((key) => ({
                                key,
                                percentage: percentages?.[key] ?? 100,
                              }))
                            : undefined,
                          undefined,
                        );
                        saveLines(next, mode, riskShares);
                      }}
                    />
                  ) : (
                    formatSgd(costs[index] ?? 0)
                  )}
                </TableCell>
                {showDetails && (
                  <TableCell
                    variant="numeric"
                    className="financial-numeral text-right"
                  >
                    {mode === 'manual' ? (
                      <QuoteNumberInput
                        key={`cost-weight-${saved?.costWeight}-${costs[index]}`}
                        label={`Line ${index + 1} cost weight`}
                        percentage
                        value={
                          totalCost > 0
                            ? ((costs[index] ?? 0) / totalCost) * 100
                            : (lineCostAmounts(draftLines, 100)[index] ?? 0)
                        }
                        max={100}
                        disabled={disabled || lines.length < 2}
                        onCommit={(weight) => updateCostWeight(line.id, weight)}
                      />
                    ) : (
                      <>
                        {formatPercent(
                          totalCost > 0
                            ? ((costs[index] ?? 0) / totalCost) * 100
                            : 0,
                        )}
                      </>
                    )}
                  </TableCell>
                )}
                {showDetails && (
                  <TableCell>
                    <QuoteNumberInput
                      key={`share-${quoteShare(line)}`}
                      label={`Line ${index + 1} quotation percentage`}
                      percentage
                      value={quoteShare(line)}
                      max={100}
                      commitUnchanged
                      disabled={disabled}
                      onCommit={(weight) => updateQuoteShare(line.id, weight)}
                    />
                  </TableCell>
                )}
                <TableCell>
                  <QuoteNumberInput
                    key={`gp-${targetGp}`}
                    label={`Line ${index + 1} target GP`}
                    percentage
                    value={targetGp}
                    max={95}
                    commitUnchanged
                    disabled={disabled}
                    onCommit={(targetGrossMargin) =>
                      updateLine(line.id, {
                        targetGrossMargin,
                        priceFixed: false,
                        allocationFixed: false,
                      })
                    }
                  />
                </TableCell>
                <TableCell>
                  <QuoteNumberInput
                    money
                    key={`price-${line.unitPrice}`}
                    label={`Line ${index + 1} unit price`}
                    value={line.unitPrice}
                    commitUnchanged
                    disabled={disabled}
                    onCommit={(unitPrice) =>
                      updateLine(line.id, {
                        unitPrice,
                        targetGrossMargin: undefined,
                        priceFixed: true,
                        allocationFixed: false,
                      })
                    }
                  />
                </TableCell>
                {showDetails && (
                  <TableCell className="text-center">
                    <CheckInput
                      type="checkbox"
                      aria-label={`Lock allocation for line ${index + 1}`}
                      title="Preserve the locked price or quote share when adjusting quotation proportions"
                      checked={
                        saved?.priceFixed === true ||
                        saved?.allocationFixed === true
                      }
                      disabled={disabled}
                      onChange={(event) =>
                        updateLine(line.id, {
                          priceFixed: event.target.checked,
                          allocationFixed: false,
                        })
                      }
                      className="size-4 cursor-pointer accent-primary disabled:cursor-not-allowed"
                    />
                  </TableCell>
                )}
                <TableCell
                  variant="numeric"
                  className="financial-numeral text-right"
                >
                  {formatSgd(line.amount)}
                </TableCell>
                {showDetails && (
                  <TableCell>
                    <Textarea
                      aria-label={`Line ${index + 1} internal remark`}
                      value={pricing.lineRemarks?.[line.id] ?? ''}
                      maxLength={4000}
                      disabled={disabled}
                      rows={2}
                      placeholder="Reason for price / GP"
                      className="min-w-48"
                      onChange={(e) =>
                        setPricing((current) => ({
                          ...current,
                          lineRemarks: {
                            ...current.lineRemarks,
                            [line.id]: e.target.value,
                          },
                        }))
                      }
                    />
                  </TableCell>
                )}
                <TableCell>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove quotation line ${index + 1}`}
                    disabled={disabled}
                    onClick={() => removeLine(line.id)}
                    className="w-8"
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!embedded && (
        <Surface
          as="div"
          variant="footer"
          textRole="body-small"
          className="flex flex-wrap justify-end financial-numeral"
          aria-live="polite"
        >
          <span>
            Total Cost <strong>{formatSgd(totalCost)}</strong>
          </span>
          <span>
            Line Total <strong>{formatSgd(currentTotal)}</strong>
          </span>
        </Surface>
      )}
      {!lines.length && (
        <Surface as="p" variant="body" tone="muted" textRole="body-small">
          Add a quotation line to set its description, quantity and selling
          price.
        </Surface>
      )}
    </Surface>
  );
}
