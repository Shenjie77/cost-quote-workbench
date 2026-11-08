import { formatPercent } from '@/lib/number-display';
import { SelectField } from '@/components/ui/select-field';
import { TaskTabs } from '@/components/workbench/task-tabs';
import {
  Surface,
  Text,
  Disclosure,
  DisclosureSummary,
} from '@/components/ui/presentation';
import { Textarea } from '@/components/ui/textarea';
import { DiscountAllocationEditor } from './discount-allocation-editor';
import { groupedLines } from './quotation-groups';
import { quotationProjectName } from './template-text';
import { quoteFieldValues } from './document-fields';
import { QuoteGroupFields } from './quote-group-fields';
import { groupFor } from './quotation-groups';
import { QuoteExportDialog } from './quote-export-dialog';
import { customerDocument } from './customer-document';
import { MaintenanceSummary } from '../maintenance/maintenance-summary';
import { emptyMaintenance } from '../maintenance/domain';
import type { MaintenanceWorkspace } from '../maintenance/domain';
import { usePersonnelTableView } from '@/features/cost/use-personnel-table-view';
/** Pricing, client-template output, assumptions, and quotation history. */

import { useEffect, useRef, useState } from 'react';
import { Download, FileCheck2, Plus, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { SectionHeading } from '@/components/workbench/section-heading';
import { StatusBadge } from '@/components/workbench/status-badge';
import type { CostExportSnapshot } from '@/features/cost/contracts';
import type { CostVersionState } from '@/features/cost/domain';
import { type ProjectContextActions } from '@/features/projects/project-context-band';
import {
  calculatePricing,
  type PricingSettings,
} from '@/features/quote/domain';
import { downloadQuoteWorkbook } from '@/features/quote/export-quote-workbook';
import type {
  AssumptionDefinition,
  QuoteAssumption,
  QuoteHistoryRecord,
  QuoteHistoryStatus,
  QuoteTemplate,
} from '@/features/quote/types';
import { AssumptionPicker } from './assumption-picker';
import { QuoteTemplatePicker } from './template-picker';
import { loadQuoteTemplateCatalog } from './template-catalog';
import {
  applicableTemplates,
  matchesClient,
  referenceAssumptions,
} from './catalog-domain';
import { ManualHistoryForm } from './manual-history-form';
import { validatePricingSettings } from './domain';
import { formatSgd } from '@/lib/formatters';
import type { QuoteMasterDataTab } from '@/features/master-data/navigation';
import type { BuCostAllocation } from './profit-share';
import { quoteProfitShareSnapshot } from './history-record';
import { ProfitShareSummary } from './profit-share-summary';
import { buildQuoteLines, validateQuoteLines } from './quote-lines';
import { QuoteLinesEditor } from './quote-lines-editor';
import { isRetiredQuoteAssumption } from './types';
import { QuotePreviewDialog } from './quote-preview-dialog';
import { downloadCombinedQuoteWorkbook } from './export-combined-workbook';
import { SimpleCostExportDialog } from '@/features/cost/components/simple-cost-export-dialog';
import {
  getAvailableSimpleCostSheets,
  type SimpleCostSheetId,
} from '@/features/cost/simple-export-sheets';

/** Creates stable local identities for newly recorded assumptions and quotation history. */
const newId = (prefix: string) => `${prefix}-${globalThis.crypto.randomUUID()}`;

/** Presents project-owned pricing and exports a detached commercial snapshot. */
export function QuoteView({
  project,
  proposalNumber: _proposalNumber,
  onProposalNumberChange: _onProposalNumberChange,
  projectContext: _projectContext,
  activeVersion,
  versionState,
  costVersions = [],
  onSelectCostVersion,
  versionSwitchDisabled = false,
  totalCost,
  costSnapshot,
  maintenance,
  costAllocation,
  costErrors,
  decisionError,
  onSave,
  onOpenMasterData,
  onApplyProfitShare,
  onExportStateChange,
  exportInProgress,
  pricing,
  setPricing,
  assumptionLibrary,
  onSyncAssumptions,
  onMaintenanceUnitChange,
  quoteTemplates,
  onCaptureTemplate,
  selectedQuoteTemplateId,
  setSelectedQuoteTemplateId,
  quoteAssumptions,
  setQuoteAssumptions,
  quoteHistory,
  setQuoteHistory,
  announce,
}: {
  project: CostExportSnapshot['project'];
  projectContext?: ProjectContextActions;
  proposalNumber?: string;
  onProposalNumberChange?: (value: string) => void;
  activeVersion: string;
  versionState: CostVersionState;
  costVersions?: { code: string; state: CostVersionState }[];
  onSelectCostVersion?: (code: string) => void;
  versionSwitchDisabled?: boolean;
  totalCost: number;
  /** Captured active-version cost inputs used only to describe and allocate quote lines. */
  costSnapshot: CostExportSnapshot;
  maintenance?: MaintenanceWorkspace;
  costAllocation?: BuCostAllocation;
  costErrors: string[];
  decisionError?: string;
  onSave: () => Promise<boolean>;
  /** Catalog maintenance stays outside Quote; this callback only changes views. */
  onOpenMasterData: (tab: QuoteMasterDataTab) => void;
  /** Explicitly captures the published global rates for this pricing draft. */
  onApplyProfitShare?: () => Promise<boolean>;
  /** Parent prevents cross-project switching while allowing same-project navigation. */
  onExportStateChange: (exporting: boolean) => void;
  exportInProgress: boolean;
  pricing: PricingSettings;
  setPricing: React.Dispatch<React.SetStateAction<PricingSettings>>;
  onSyncAssumptions?: (library: AssumptionDefinition[]) => void;
  onMaintenanceUnitChange?: (id: string, unit: string) => void;
  assumptionLibrary: AssumptionDefinition[];
  quoteTemplates: QuoteTemplate[];
  onCaptureTemplate?: (
    template: QuoteTemplate,
    assumptions: AssumptionDefinition[],
  ) => void;
  selectedQuoteTemplateId: string;
  setSelectedQuoteTemplateId: React.Dispatch<React.SetStateAction<string>>;
  quoteAssumptions: QuoteAssumption[];
  setQuoteAssumptions: React.Dispatch<React.SetStateAction<QuoteAssumption[]>>;
  quoteHistory: QuoteHistoryRecord[];
  setQuoteHistory: React.Dispatch<React.SetStateAction<QuoteHistoryRecord[]>>;
  announce: (message: string) => void;
}) {
  const [showManualHistory, setShowManualHistory] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const customerExportInFlight = useRef(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isApplyingRates, setIsApplyingRates] = useState(false);
  const applyingRates = useRef(false);
  const combinedExportInFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const personnelTableView = usePersonnelTableView(
    `${project.id}:${activeVersion}`,
    costSnapshot?.costRows.filter(
      (row) =>
        costSnapshot.resourceTypes.find(
          (resource) => resource.id === row.reTypeId,
        )?.category !== 'subcontract',
    ),
  );
  const result = calculatePricing(
    totalCost,
    pricing,
    costAllocation,
    costSnapshot,
  );
  const effectiveQuoteAssumptions = quoteAssumptions.filter(
    (row) => !isRetiredQuoteAssumption(row),
  );
  const effectiveAssumptionLibrary = assumptionLibrary.filter(
    (row) => !isRetiredQuoteAssumption(row),
  );
  const customerProject = {
    ...project,
    name: quotationProjectName({ project, pricing: result }),
  };
  const lines = buildQuoteLines(
    { ...costSnapshot, project: customerProject },
    pricing.lineMode,
    result.listPrice,
    result.allocatedManualLines ?? pricing.manualLines,
  );
  const template = quoteTemplates.find(
    (item) => item.id === selectedQuoteTemplateId,
  );
  const choices = applicableTemplates(quoteTemplates, project.client);
  const templateAvailable = Boolean(
    template?.active && matchesClient(template.clientPattern, project.client),
  );
  const outputErrors = [
    ...costErrors,
    ...validatePricingSettings(
      pricing,
      totalCost,
      costAllocation,
      costSnapshot,
    ),
    ...validateQuoteLines(lines, result.listPrice),
    ...(!templateAvailable
      ? [
          'Select an active template matching this client / 请选择当前客户适用的启用模板',
        ]
      : []),
    ...(effectiveQuoteAssumptions.some(
      (row) => row.included && !row.text.trim(),
    )
      ? ['Included assumption text is required / 已包含假设的正文不可为空']
      : []),
  ];
  const finalOutputErrors = [
    ...(versionState !== 'Confirmed'
      ? [
          'Open Cost Workspace and confirm the current cost version before final export.',
        ]
      : []),
    ...(decisionError ? [decisionError] : []),
  ];
  let grossDocument: ReturnType<typeof customerDocument> | undefined;
  try {
    grossDocument = customerDocument({
      project,
      quoteNumber: '',
      costVersion: activeVersion,
      template: template ?? {
        id: '',
        name: '',
        clientPattern: '*',
        documentTitle: '',
        validityDays: 30,
        paymentTerms: '',
        termsAndConditions: '',
        defaultAssumptionIds: [],
        active: true,
      },
      assumptions: [],
      lines,
      maintenance,
      pricing: { ...result, discount: 0, discountAllocation: undefined },
    });
  } catch {
    /* Invalid maintenance is reported with output validation below. */
  }
  let customerPreview: ReturnType<typeof customerDocument> | undefined;
  if (template && result.valid) {
    try {
      quoteFieldValues({
        project,
        quoteNumber: 'PREVIEW',
        costVersion: activeVersion,
        template,
        assumptions: effectiveQuoteAssumptions,
        pricing: result,
        lines,
        maintenance,
        layout: 'customer',
      });
      customerPreview = customerDocument({
        project,
        quoteNumber: '',
        costVersion: activeVersion,
        template,
        assumptions: effectiveQuoteAssumptions,
        pricing: result,
        lines,
        maintenance,
      });
    } catch (error) {
      outputErrors.push(
        error instanceof Error ? error.message : 'Check maintenance inputs.',
      );
    }
  }
  /** Export the internal calculation workbook without requiring a customer template or recording a customer issue. */
  const exportCombined = async (
    selectedSheets: readonly SimpleCostSheetId[],
  ) => {
    if (
      combinedExportInFlight.current ||
      isExporting ||
      exportInProgress ||
      applyingRates.current
    )
      return false;
    const errors = [
      ...costErrors,
      ...validatePricingSettings(
        pricing,
        totalCost,
        costAllocation,
        costSnapshot,
      ),
      ...validateQuoteLines(lines, result.listPrice),
    ];
    if (decisionError || errors.length) {
      announce(decisionError || `Combined export blocked: ${errors[0]}`);
      return false;
    }
    combinedExportInFlight.current = true;
    setIsExporting(true);
    onExportStateChange(true);
    try {
      const exported = await downloadCombinedQuoteWorkbook({
        costSnapshot,
        pricing,
        selectedSheets,
        maintenance,
        personnelLayout: personnelTableView.layout,
      });
      announce(
        `Saved ${exported.fileName} to Cost folder / 已保存到 Cost 文件夹，不另行下载。`,
      );
      return true;
    } catch (error) {
      announce(
        `Combined export failed: ${error instanceof Error ? error.message : 'Unknown error'} / 合并导出失败。`,
      );
      return false;
    } finally {
      combinedExportInFlight.current = false;
      onExportStateChange(false);
      if (mounted.current) setIsExporting(false);
    }
  };
  /** Explicit selection applies eligible defaults once, retaining all local changes. */
  const applyTemplate = (
    id: string,
    savedTemplate?: QuoteTemplate,
    savedAssumptions?: AssumptionDefinition[],
  ) => {
    if (isExporting || exportInProgress) return;
    const chosen = onCaptureTemplate
      ? savedTemplate
      : choices.find((item) => item.id === id);
    if (
      !chosen ||
      chosen.id !== id ||
      !chosen.active ||
      !matchesClient(chosen.clientPattern, project.client)
    )
      return;
    const library = (savedAssumptions ?? effectiveAssumptionLibrary).filter(
      (row) => !isRetiredQuoteAssumption(row),
    );
    onCaptureTemplate?.(chosen, library);
    setSelectedQuoteTemplateId(id);
    setQuoteAssumptions((rows) =>
      referenceAssumptions(
        rows,
        library,
        chosen.defaultAssumptionIds,
        project.client,
      ),
    );
    announce(
      'Template selected; eligible default assumptions added without overwriting existing text. / 已选择模板并补入适用默认假设，原内容保留。',
    );
  };
  /** Discount changes net revenue and actual GP without repricing the individual quotation lines. */
  const updateDiscount = (raw: string) => {
    if (isApplyingRates || isExporting || exportInProgress) return;
    const value = Number(raw);
    setPricing((current) => ({
      ...current,
      discount: Number.isFinite(value) ? value : 0,
    }));
  };

  /** Generates one real XLSX file and records the exact commercial snapshot. */
  const generateDraft = async (
    documentStatus: QuoteHistoryStatus,
    layout: 'customer' | 'template' = template?.excel ? 'template' : 'customer',
  ) => {
    if (
      !template ||
      customerExportInFlight.current ||
      isExporting ||
      exportInProgress ||
      applyingRates.current
    )
      return;
    if (documentStatus === 'Final' && decisionError) {
      announce(decisionError);
      return;
    }
    if (outputErrors.length) {
      announce(
        `Quotation validation failed: ${outputErrors[0]} / 请先修正输入`,
      );
      return;
    }
    if (documentStatus === 'Final' && versionState !== 'Confirmed') {
      announce(
        'Confirm the selected cost version before generating a customer quotation. / 生成客户报价前请先确认当前成本版本。',
      );
      return;
    }
    customerExportInFlight.current = true;
    setIsExporting(true);
    onExportStateChange(true);
    const timestamp = new Date();
    const profitShareMasterDataRevision = pricing.profitShareMasterDataRevision;
    const quoteNumber = `${documentStatus === 'Draft' ? 'DRAFT-' : ''}QT-${project.id.replace(/^PRJ-/, '')}-${activeVersion}-${timestamp
      .toISOString()
      .replace(/[-:TZ.]/g, '')
      .slice(0, 14)}`;
    // Freeze commercial content before asynchronous workbook loading/archive work.
    // A same-project edit during export must not change the recorded output history.
    const exportInput = structuredClone({
      ...(layout === 'customer' ? { layout: 'customer' as const } : {}),
      documentStatus,
      issuedAt: timestamp.toISOString(),
      ...(layout === 'customer' ||
      template.excel?.body ||
      template.excel?.regions?.length
        ? { maintenance }
        : {}),
      project,
      quoteNumber,
      costVersion: activeVersion,
      template,
      assumptions: effectiveQuoteAssumptions,
      pricing: result,
      profitShareMasterDataRevision,
      lines,
      lineMode: pricing.lineMode ?? 'single',
    });
    try {
      const document = customerDocument(exportInput);
      const exported = await downloadQuoteWorkbook(exportInput);
      const history: QuoteHistoryRecord = {
        id: newId('quote-history'),
        quoteNumber,
        generatedAt: timestamp.toISOString(),
        costVersion: activeVersion,
        templateId: template.id,
        status: documentStatus,
        ...(layout === 'customer' ||
        template.excel?.body ||
        template.excel?.regions?.length
          ? {
              outputLayout: 'customer' as const,
              customerQuoteAmount: document.total,
              customerOptionalAmount: document.optionalAmount,
              maintenanceLineSnapshots: document.maintenance,
            }
          : {}),
        discountAllocationSnapshot: document.allocation,
        discountDescription: pricing.discountDescription ?? '',
        lineRemarks: structuredClone(pricing.lineRemarks ?? {}),
        costAmount: result.cost,
        quoteBeforeTax: result.quoteBeforeTax,
        gstAmount: result.gstAmount,
        quoteAfterTax: result.quoteAfterTax,
        grossMarginPercent: result.grossMarginPercent,
        profitShareSnapshot: quoteProfitShareSnapshot(
          result,
          profitShareMasterDataRevision,
        ),
        note: `Generated ${exported.fileName}`,
        quotationProjectName: quotationProjectName(exportInput),
        templateSnapshot: {
          ...exportInput.template,
          termsAndConditions: String(
            quoteFieldValues(exportInput).termsAndConditions ?? '',
          ),
        },
        assumptionSnapshots: structuredClone(
          exportInput.assumptions.filter((row) => row.included),
        ),
        lineSnapshots: document.service,
        lineMode: exportInput.lineMode,
      };
      // Parent keeps the project fixed during export. Its state setter survives
      // navigation away from this view, so every completed output keeps history.
      setQuoteHistory((records) => [history, ...records]);
      if (mounted.current) setShowExport(false);
      announce(
        `Saved ${exported.fileName} to Quotation folder and recorded history. / 已保存到 Quotation 文件夹并记录历史，不另行下载。`,
      );
    } catch (error) {
      announce(
        `Quote export failed: ${error instanceof Error ? error.message : 'Unknown error'} / 报价导出失败。`,
      );
    } finally {
      customerExportInFlight.current = false;
      onExportStateChange(false);
      if (mounted.current) setIsExporting(false);
    }
  };

  /** Adds a historical reference without generating a new client document. */
  const addManualHistory = () => setShowManualHistory(true);

  return (
    <Surface as="div" variant="page">
      <QuoteExportDialog
        open={showExport}
        onOpenChange={setShowExport}
        errors={outputErrors}
        finalErrors={finalOutputErrors}
        busy={isExporting || exportInProgress || isApplyingRates}
        onExport={generateDraft}
        templateLayout={
          template?.excel
            ? template.excel.body
              ? 'body'
              : template.excel.regions?.length
                ? 'regions'
                : 'rows'
            : undefined
        }
      />
      {onSelectCostVersion && (
        <Surface variant="version-strip" aria-label="Quotation cost version">
          <Surface
            as="label"
            variant="inline-field"
            htmlFor="quotation-cost-version"
          >
            Cost version / 成本版本
            <SelectField
              id="quotation-cost-version"
              aria-label="Quotation cost version / 报价成本版本"
              className="w-40"
              value={activeVersion}
              disabled={
                versionSwitchDisabled ||
                isExporting ||
                exportInProgress ||
                isApplyingRates
              }
              onChange={(event) => {
                const code = event.target.value;
                if (
                  versionSwitchDisabled ||
                  isExporting ||
                  exportInProgress ||
                  isApplyingRates ||
                  code === activeVersion
                )
                  return;
                if (costVersions.some((version) => version.code === code))
                  onSelectCostVersion(code);
              }}
            >
              {costVersions.map((version) => (
                <option key={version.code} value={version.code}>
                  {version.code} · {version.state}
                </option>
              ))}
            </SelectField>
          </Surface>
          <Text tone="muted" textRole="body-small">
            Current pricing uses the selected cost version. Archived quotes are
            in History. / 当前定价按所选成本版本计算，归档报价见报价历史。
          </Text>
        </Surface>
      )}
      <SectionHeading
        variant="page"
        title="Pricing & quotation"
        titleZh="定价与报价"
        description="Set line GP or prices; totals and actual GP update automatically."
        descriptionZh="逐行设置 GP 或售价，自动汇总总价及实际 GP。"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <QuotePreviewDialog
              project={project}
              activeVersion={activeVersion}
              template={template}
              pricing={result}
              lines={lines}
              assumptions={effectiveQuoteAssumptions}
              maintenanceLines={grossDocument?.maintenance}
              maintenanceAmount={grossDocument?.maintenanceAmount}
            />
            <Button
              variant="outline"
              disabled={isApplyingRates}
              onClick={async () =>
                announce(
                  (await onSave())
                    ? 'Pricing saved / 定价已保存'
                    : 'Pricing save failed; edits are retained / 保存失败，修改已保留',
                )
              }
            >
              <Save /> Save Pricing{' '}
              <Text as="span" textRole="body-small">
                保存定价
              </Text>
            </Button>
            <Button
              onClick={() => setShowExport(true)}
              disabled={isExporting || isApplyingRates || exportInProgress}
              title="Choose draft or final output and review export requirements"
            >
              {isExporting ? <Download /> : <FileCheck2 />}
              {isExporting ? 'Exporting…' : 'Generate XLSX'}{' '}
              <Text as="span" textRole="body-small">
                生成报价
              </Text>
            </Button>
            <SimpleCostExportDialog
              key={`${project.id}-${activeVersion}`}
              triggerLabel="Quotation + Simple Cost"
              title="Quotation + Simple Cost"
              description="Cost Detail 使用当前成本版本已保存的 Cost Input 视图。Quotation Details 包含当前维保明细与含维保总价，Cost Statement 始终保留；导出不合并单元格，未选成本明细保留快照数值。"
              requiredSheets={['Cost Statement']}
              getSheets={() =>
                getAvailableSimpleCostSheets(
                  costSnapshot,
                  personnelTableView.layout,
                )
              }
              onExport={exportCombined}
              disabled={
                isExporting ||
                isApplyingRates ||
                exportInProgress ||
                Boolean(decisionError) ||
                costErrors.length > 0 ||
                !result.valid
              }
            />
          </div>
        }
      />
      <TaskTabs
        items={[
          {
            id: 'pricing',
            en: 'Pricing',
            zh: '报价明细',
            content: (
              <>
                {' '}
                <Surface
                  as="section"
                  variant="sheet"
                  className="min-w-0"
                  aria-label="Quotation pricing"
                >
                  <Surface
                    variant="footer"
                    className="flex flex-wrap items-center gap-4"
                  >
                    <span>
                      Cost / 成本 <strong>{formatSgd(result.cost)}</strong>
                    </span>
                    <span>
                      Line Total / 折前{' '}
                      <strong>
                        {result.valid ? formatSgd(result.listPrice) : '—'}
                      </strong>
                    </span>
                    <label
                      className="flex items-center gap-2"
                      htmlFor="pricing-discount"
                    >
                      Discount / 折扣
                      <Input
                        variant="grid"
                        id="pricing-discount"
                        aria-label="Discount (SGD) 折扣金额"
                        className="w-24"
                        disabled={
                          isApplyingRates || isExporting || exportInProgress
                        }
                        type="number"
                        min="0"
                        step="0.01"
                        value={pricing.discount}
                        onChange={(e) => updateDiscount(e.target.value)}
                      />
                    </label>
                    <span>
                      Actual Sales GP{' '}
                      <strong>
                        {result.valid
                          ? formatPercent(result.grossMarginPercent)
                          : '—'}
                      </strong>
                    </span>
                    <span className="flex-1" />
                    <span>
                      Quote Total / 报价合计{' '}
                      <strong>
                        {customerPreview === undefined
                          ? '—'
                          : formatSgd(customerPreview.total)}
                      </strong>
                    </span>
                  </Surface>
                  <QuoteLinesEditor
                    key={`${project.id}:${activeVersion}`}
                    pricing={pricing}
                    setPricing={setPricing}
                    lines={lines}
                    costSnapshot={costSnapshot}
                    totalCost={totalCost}
                    weightedProfitShareRate={result.weightedProfitShareRate}
                    allocatedLines={result.allocatedManualLines}
                    disabled={
                      isExporting || exportInProgress || isApplyingRates
                    }
                    embedded
                  />
                  <DiscountAllocationEditor
                    pricing={pricing}
                    setPricing={setPricing}
                    lines={
                      grossDocument?.allLines ??
                      groupedLines(lines, pricing.lineGroups)
                    }
                    disabled={
                      isExporting || exportInProgress || isApplyingRates
                    }
                  />
                  {/* The detail editor spans the same width as the parameters that determine its prices. */}
                  <Disclosure>
                    <DisclosureSummary>
                      BU share basis / 分成依据
                    </DisclosureSummary>{' '}
                    <Surface as="div" variant="footer" textRole="body-small">
                      <ProfitShareSummary
                        result={result}
                        masterDataRevision={
                          pricing.profitShareMasterDataRevision
                        }
                        onManage={() => onOpenMasterData('profit-share')}
                        applying={isApplyingRates}
                        disabled={exportInProgress || isExporting}
                        onApply={
                          onApplyProfitShare
                            ? async () => {
                                if (
                                  applyingRates.current ||
                                  exportInProgress ||
                                  isExporting
                                )
                                  return;
                                applyingRates.current = true;
                                setIsApplyingRates(true);
                                try {
                                  announce(
                                    (await onApplyProfitShare())
                                      ? 'Latest profit share rates applied and saved.'
                                      : 'Profit share rates were not applied. The current selection is retained.',
                                  );
                                } catch (error) {
                                  announce(
                                    `Unable to apply profit share rates: ${error instanceof Error ? error.message : 'Unknown error'}`,
                                  );
                                } finally {
                                  applyingRates.current = false;
                                  if (mounted.current)
                                    setIsApplyingRates(false);
                                }
                              }
                            : undefined
                        }
                      />
                    </Surface>
                  </Disclosure>
                  {outputErrors.length > 0 ? (
                    <Surface
                      role="alert"
                      as="p"
                      variant="body"
                      tone="danger"
                      textRole="body-small"
                    >
                      Validation · 输入校验：{outputErrors[0]}
                    </Surface>
                  ) : null}
                </Surface>
              </>
            ),
          },
          {
            id: 'terms',
            en: 'Template & terms',
            zh: '模板与条款',
            content: (
              <Surface variant="page">
                {' '}
                <QuoteTemplatePicker
                  key={project.id}
                  templates={quoteTemplates}
                  loadCatalog={
                    onCaptureTemplate ? loadQuoteTemplateCatalog : undefined
                  }
                  client={project.client}
                  selectedId={selectedQuoteTemplateId}
                  onApply={applyTemplate}
                  onManage={() => onOpenMasterData('quote-templates')}
                  busy={exportInProgress}
                />
                <Surface
                  as="div"
                  variant="panel"
                  padded
                  className="flex flex-wrap items-center gap-2"
                >
                  <Surface
                    htmlFor="quotation-project-name"
                    as="label"
                    variant="field"
                    textRole="body-small"
                  >
                    Quotation project name
                  </Surface>
                  <Input
                    variant="grid"
                    id="quotation-project-name"
                    className="min-w-48 flex-1"
                    maxLength={500}
                    value={pricing.quotationProjectName ?? ''}
                    placeholder={project.name}
                    disabled={exportInProgress}
                    onChange={(event) =>
                      setPricing((current) => ({
                        ...current,
                        quotationProjectName: event.target.value,
                      }))
                    }
                  />
                  <Text as="span" tone="muted" textRole="body-small">
                    Customer documents only · blank uses the project name
                  </Text>
                </Surface>
                <Surface as="section" variant="panel">
                  <SectionHeading
                    index="03"
                    title="Quote Assumptions"
                    titleZh="报价假设"
                    description="Included rows are written into the generated client workbook."
                    descriptionZh="这里只修改当前报价的假设，不回写假设库；勾选内容将进入客户报价单。"
                    action={
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onOpenMasterData('assumptions')}
                        >
                          Manage library{' '}
                          <Text as="span" textRole="body-small">
                            管理假设库
                          </Text>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setQuoteAssumptions((rows) => [
                              ...rows,
                              {
                                id: newId('assumption'),
                                text: 'New quotation assumption',
                                textZh: '',
                                included: true,
                              },
                            ])
                          }
                        >
                          <Plus /> Add for this quote{' '}
                          <Text as="span" textRole="body-small">
                            本次新增
                          </Text>
                        </Button>
                      </div>
                    }
                  />
                  <AssumptionPicker
                    key={project.id}
                    library={effectiveAssumptionLibrary}
                    onSync={onSyncAssumptions}
                    disabled={exportInProgress}
                    client={project.client}
                    assumptions={effectiveQuoteAssumptions}
                    setAssumptions={setQuoteAssumptions}
                  />
                  <div className="wb-table-scroll">
                    <Table className="min-w-[640px] [&_th]:h-8">
                      <TableHeader>
                        <TableRow tone="subtotal">
                          <TableHead className="w-28">Include</TableHead>
                          <TableHead>Assumption</TableHead>
                          <TableHead className="w-20 text-center">
                            Action
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {effectiveQuoteAssumptions.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell>
                              <Button
                                variant="ghost"
                                type="button"
                                onClick={() =>
                                  setQuoteAssumptions((rows) =>
                                    rows.map((row) =>
                                      row.id === item.id
                                        ? { ...row, included: !row.included }
                                        : row,
                                    ),
                                  )
                                }
                              >
                                <StatusBadge
                                  tone={item.included ? 'green' : 'gray'}
                                >
                                  {item.included ? 'Included' : 'Excluded'}
                                </StatusBadge>
                              </Button>
                              {item.sourceAssumptionId && (
                                <Text
                                  as="small"
                                  tone="muted"
                                  className="mt-1 block"
                                >
                                  {item.sourceText !== undefined &&
                                  (item.text !== item.sourceText ||
                                    item.textZh !== (item.sourceTextZh ?? ''))
                                    ? 'Customized'
                                    : 'Library reference'}
                                </Text>
                              )}
                            </TableCell>
                            <TableCell>
                              <Textarea
                                rows={1}
                                className="block min-h-8 w-full resize-y [field-sizing:content]"
                                disabled={exportInProgress}
                                aria-label="Quotation assumption text"
                                maxLength={2000}
                                value={item.text}
                                onChange={(event) =>
                                  setQuoteAssumptions((rows) =>
                                    rows.map((row) =>
                                      row.id === item.id
                                        ? { ...row, text: event.target.value }
                                        : row,
                                    ),
                                  )
                                }
                              />
                            </TableCell>
                            <TableCell className="text-center">
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Delete quotation assumption ${item.text || item.id}`}
                                onClick={() =>
                                  setQuoteAssumptions((rows) =>
                                    rows.filter((row) => row.id !== item.id),
                                  )
                                }
                              >
                                <Trash2 />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </Surface>
              </Surface>
            ),
          },
          {
            id: 'maintenance',
            en: 'Maintenance',
            zh: '维保明细',
            content: (
              <>
                {' '}
                <Surface
                  as="section"
                  variant="panel"
                  className="overflow-hidden"
                >
                  <SectionHeading
                    index="02"
                    title="Maintenance"
                    titleZh="维保报价"
                  />
                  {grossDocument?.maintenance.length ? (
                    <Surface
                      as="div"
                      variant="item"
                      className="overflow-x-auto"
                    >
                      <Surface as="h3" variant="header">
                        Maintenance quotation groups
                      </Surface>
                      <Table className="w-full min-w-[540px]">
                        <TableHeader className="text-left">
                          <TableRow>
                            <TableHead>Description</TableHead>
                            <TableHead className="w-24">
                              Equipment unit
                            </TableHead>
                            <TableHead>Category / 成本分类</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {grossDocument.maintenance.map((line) => (
                            <TableRow key={line.id}>
                              <TableCell>{line.description}</TableCell>
                              <TableCell>
                                <Input
                                  variant="grid"
                                  className="w-full"
                                  aria-label={`Equipment unit for ${line.id}`}
                                  maxLength={80}
                                  disabled={
                                    exportInProgress || !onMaintenanceUnitChange
                                  }
                                  value={
                                    maintenance?.boq.find(
                                      (row) =>
                                        `maintenance:${row.id}` === line.id,
                                    )?.unit ?? ''
                                  }
                                  onChange={(event) =>
                                    onMaintenanceUnitChange?.(
                                      line.id.slice('maintenance:'.length),
                                      event.target.value,
                                    )
                                  }
                                />
                              </TableCell>
                              <TableCell className="w-80">
                                <QuoteGroupFields
                                  label={line.description}
                                  disabled={exportInProgress}
                                  value={groupFor(
                                    line,
                                    pricing.lineGroups,
                                    pricing.sectionNames,
                                  )}
                                  sections={Object.values(
                                    pricing.lineGroups ?? {},
                                  ).map((g) => g.section ?? '')}
                                  categories={Object.values(
                                    pricing.lineGroups ?? {},
                                  ).map((g) => g.category)}
                                  onChange={(group) =>
                                    setPricing((current) => ({
                                      ...current,
                                      lineGroups: {
                                        ...current.lineGroups,
                                        [line.id]: group,
                                      },
                                    }))
                                  }
                                />
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Surface>
                  ) : null}
                  <MaintenanceSummary
                    value={maintenance ?? emptyMaintenance()}
                    serviceQuote={result.quoteBeforeTax}
                    details
                  />
                </Surface>
              </>
            ),
          },
          {
            id: 'history',
            en: 'History',
            zh: '报价历史',
            content: (
              <>
                {' '}
                <Surface as="section" variant="panel">
                  <SectionHeading
                    index="04"
                    title="Quotation History"
                    titleZh="报价历史"
                    description="Every generated file creates a frozen value reference; manual records are also supported."
                    descriptionZh="每次生成文件都会保存金额快照，也支持手工补录历史记录。"
                    action={
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={addManualHistory}
                      >
                        <Plus /> Manual history / 手工补录
                      </Button>
                    }
                  />
                  {showManualHistory ? (
                    <ManualHistoryForm
                      costVersion={activeVersion}
                      templateId={template?.id || ''}
                      onCancel={() => setShowManualHistory(false)}
                      onAdd={(record) => {
                        setQuoteHistory((records) => [record, ...records]);
                        setShowManualHistory(false);
                        announce('Historical quote added / 历史报价已录入');
                      }}
                    />
                  ) : null}
                  <div className="wb-table-scroll">
                    <Table className="min-w-[1180px]">
                      <TableHeader>
                        <TableRow tone="subtotal">
                          <TableHead>Quote No.</TableHead>
                          <TableHead>Generated</TableHead>
                          <TableHead>Cost Version</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead variant="numeric" className="text-right">
                            Cost
                          </TableHead>
                          <TableHead variant="numeric" className="text-right">
                            Quote Total
                          </TableHead>
                          <TableHead variant="numeric" className="text-right">
                            Sales GP
                          </TableHead>
                          <TableHead>Note</TableHead>
                          <TableHead className="w-16">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {quoteHistory.length ? (
                          quoteHistory.map((record) => (
                            <TableRow key={record.id}>
                              <TableCell className="financial-numeral">
                                {record.quoteNumber}
                                {record.templateSnapshot && (
                                  <Disclosure className="mt-1 max-w-sm">
                                    <DisclosureSummary className="cursor-pointer">
                                      Saved T&C & assumptions / 当时报价条款
                                    </DisclosureSummary>
                                    <Surface
                                      as="div"
                                      variant="body"
                                      className="space-y-2 whitespace-pre-wrap"
                                    >
                                      <p>{record.templateSnapshot.name}</p>
                                      {record.quotationProjectName && (
                                        <p>
                                          Project: {record.quotationProjectName}
                                        </p>
                                      )}
                                      <p>
                                        Validity:{' '}
                                        {record.templateSnapshot.validityDays}{' '}
                                        days
                                      </p>
                                      <p>
                                        {record.templateSnapshot.paymentTerms}
                                      </p>
                                      <p>
                                        {record.templateSnapshot.paymentTermsZh}
                                      </p>
                                      <p>
                                        {
                                          record.templateSnapshot
                                            .termsAndConditions
                                        }
                                      </p>
                                      {record.assumptionSnapshots?.map(
                                        (row) => (
                                          <p key={row.id}>
                                            • {row.text}
                                            {row.textZh && (
                                              <span className="block">
                                                {row.textZh}
                                              </span>
                                            )}
                                          </p>
                                        ),
                                      )}
                                    </Surface>
                                  </Disclosure>
                                )}
                              </TableCell>
                              <TableCell className="financial-numeral">
                                {new Date(record.generatedAt).toLocaleString(
                                  'en-SG',
                                )}
                              </TableCell>
                              <TableCell>{record.costVersion}</TableCell>
                              <TableCell>
                                <Select
                                  value={record.status}
                                  onValueChange={(value) =>
                                    setQuoteHistory((rows) =>
                                      rows.map((row) =>
                                        row.id === record.id
                                          ? {
                                              ...row,
                                              status:
                                                value as QuoteHistoryStatus,
                                            }
                                          : row,
                                      ),
                                    )
                                  }
                                >
                                  <SelectTrigger
                                    size="sm"
                                    className="w-24"
                                    aria-label={`Status for quotation ${record.quoteNumber}`}
                                  >
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="Draft">Draft</SelectItem>
                                    <SelectItem value="Final">Final</SelectItem>
                                  </SelectContent>
                                </Select>
                              </TableCell>
                              <TableCell
                                variant="numeric"
                                className="financial-numeral text-right"
                              >
                                {formatSgd(record.costAmount)}
                              </TableCell>
                              <TableCell
                                variant="numeric"
                                className="financial-numeral text-right"
                              >
                                {formatSgd(
                                  record.customerQuoteAmount ??
                                    record.quoteBeforeTax,
                                )}
                              </TableCell>
                              <TableCell
                                variant="numeric"
                                className="financial-numeral text-right"
                              >
                                {formatPercent(record.grossMarginPercent)}
                              </TableCell>
                              <TableCell>
                                <Input
                                  aria-label={`Note for quotation ${record.quoteNumber}`}
                                  value={record.note}
                                  onChange={(event) =>
                                    setQuoteHistory((rows) =>
                                      rows.map((row) =>
                                        row.id === record.id
                                          ? { ...row, note: event.target.value }
                                          : row,
                                      ),
                                    )
                                  }
                                />
                              </TableCell>
                              <TableCell>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Delete quotation history ${record.quoteNumber}`}
                                  onClick={() =>
                                    setQuoteHistory((rows) =>
                                      rows.filter(
                                        (row) => row.id !== record.id,
                                      ),
                                    )
                                  }
                                >
                                  <Trash2 /> 删除归档
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))
                        ) : (
                          <TableRow>
                            <TableCell colSpan={9} className="h-20 text-center">
                              No quotation history yet / 暂无报价历史
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </Surface>
              </>
            ),
          },
        ]}
      />
    </Surface>
  );
}
