'use client';

import {
  Text,
  Surface,
  DisclosureSummary,
  Disclosure,
} from '@/components/ui/presentation';
import { CheckInput } from '@/components/ui/check-input';
import { SelectField } from '@/components/ui/select-field';
import { formatMoney } from '@/lib/money';
/** Upload source evidence first, then require explicit confirmation before changing maintenance prices. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableCell,
  TableRow,
} from '@/components/ui/table';
import { ProjectFileDropzone } from '../projects/project-files-panel';
import {
  archiveProjectFile,
  deleteProjectFile,
  listProjectFiles,
  openArchiveFolder,
  projectFileDownloadUrl,
  type ProjectFileRecord,
} from '../projects/project-files';
import {
  inspectServiceQuote,
  mergeServiceQuoteItems,
  inferredNodeCounts,
  serviceQuoteGroups,
  serviceQuoteLines,
  type ServiceQuotePreview,
  type ServiceQuotePart,
} from './import-service-quote';
import type { BoqLine } from './domain';
import { roundMoney } from '../cost/domain';
export function ServiceQuoteImport({
  projectId,
  versionCode,
  onSave,
  canApply,
  onImport,
  onBusy,
  announce,
}: {
  projectId: string;
  versionCode: string;
  onSave: () => Promise<boolean>;
  canApply?: () => boolean;
  onImport: (rows: BoqLine[], startYear: number) => void;
  onBusy: (value: boolean) => void;
  announce: (message: string) => void;
}) {
  const [files, setFiles] = useState<ProjectFileRecord[]>([]),
    [busy, setBusy] = useState(false),
    [dragging, setDragging] = useState(false),
    [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<ServiceQuotePreview | null>(null),
    [parts, setParts] = useState<ServiceQuotePart[]>([]),
    [duration, setDuration] = useState(1),
    [startYear, setStartYear] = useState(new Date().getFullYear()),
    [yearsConfirmed, setYearsConfirmed] = useState(false),
    [discountConfirmed, setDiscountConfirmed] = useState(false),
    [counts, setCounts] = useState<Record<string, number>>({}),
    [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const reportError = (cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause);
    setError(message);
    announce(message);
  };
  const [mergeRows, setMergeRows] = useState<number[]>([]);
  const [groupEditing, setGroupEditing] = useState(false);
  const [platformName, setPlatformName] = useState('');
  const [platformQuantity, setPlatformQuantity] = useState('');
  const [mergeUndo, setMergeUndo] = useState<
    { parts: ServiceQuotePart[]; counts: Record<string, number> }[]
  >([]);
  const previewFileId = useRef<string | null>(null);
  const picker = useRef<HTMLInputElement>(null),
    mounted = useRef(true),
    uploading = useRef(false);
  /** List evidence belonging to this independent maintenance version. */
  const refresh = useCallback(async () => {
    try {
      const archive = await listProjectFiles(projectId, {
        category: 'maintenance',
      });
      if (mounted.current)
        setFiles(
          archive.files.filter(
            (file) => (file.versionCode ?? 'MV1') === versionCode,
          ),
        );
    } catch (error) {
      if (mounted.current) setError(String(error));
    }
  }, [projectId, versionCode]);
  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(refresh);
    return () => {
      mounted.current = false;
    };
  }, [refresh]);
  /** An uploaded file remains available as evidence even when its contents need correction. */
  const upload = async (selected: File[]) => {
    if (uploading.current) return;
    if (canApply && !canApply()) {
      reportError('当前项目尚未就绪或正在切换，请稍后重新选择 Excel。');
      return;
    }
    if (
      selected.length !== 1 ||
      !selected[0].name.toLowerCase().endsWith('.xlsx')
    ) {
      reportError('每次请上传一个 .xlsx 报价文件');
      return;
    }
    const file = selected[0];
    uploading.current = true;
    setBusy(true);
    onBusy(true);
    setError('');
    setProgress(`正在保存当前维保版本，准备识别 ${file.name}…`);
    try {
      if (!(await onSave())) throw new Error('请先保存当前维保版本');
      if (!mounted.current) return;
      if (canApply && !canApply())
        throw new Error('项目状态已改变，本次导入已取消，请重新选择 Excel。');
      setProgress(`正在归档 ${file.name}…`);
      const archived = await archiveProjectFile(projectId, file, {
        category: 'maintenance',
        versionCode,
        requestId: crypto.randomUUID(),
      });
      if (!mounted.current) return;
      previewFileId.current = archived.id;
      // Refreshing the evidence list must not gate local Excel recognition.
      void refresh();
      setProgress(`正在识别 ${file.name} 的工作表、型号与价格…`);
      const parsed = await inspectServiceQuote(
        new Uint8Array(await file.arrayBuffer()),
        file.name,
      );
      if (!mounted.current) return;
      if (canApply && !canApply())
        throw new Error(
          '项目状态已改变，Excel 已归档但未导入，请重新选择文件。',
        );
      setPreview(parsed);
      setParts(parsed.parts);
      setMergeRows([]);
      setGroupEditing(false);
      setPlatformName('');
      setPlatformQuantity('');
      setMergeUndo([]);
      setDuration(parsed.years.length || 1);
      setStartYear(new Date().getFullYear());
      setCounts(inferredNodeCounts(parsed.parts));
      setYearsConfirmed(false);
      setDiscountConfirmed(false);
      setOpen(true);
      announce(
        `已识别 ${parsed.parts.length} 条明细，请在预览中核对后确认导入。`,
      );
    } catch (error) {
      if (mounted.current) reportError(error);
    } finally {
      uploading.current = false;
      if (mounted.current) {
        setBusy(false);
        setProgress('');
        onBusy(false);
      }
    }
  };
  /** Remove only the selected source document; imported equipment and prices remain unchanged. */
  const removeFile = async (file: ProjectFileRecord) => {
    if (uploading.current || (canApply && !canApply())) return;
    if (
      !window.confirm(
        `永久删除文件“${file.originalName}”？归档文件将从磁盘移除，无法恢复；已导入的设备和报价数据保留。`,
      )
    )
      return;
    uploading.current = true;
    setBusy(true);
    onBusy(true);
    setError('');
    try {
      await deleteProjectFile(projectId, file.id);
      if (!mounted.current) return;
      setFiles((current) => current.filter((item) => item.id !== file.id));
      if (previewFileId.current === file.id) {
        previewFileId.current = null;
        setPreview(null);
        setParts([]);
        setOpen(false);
      }
      await refresh();
      if (mounted.current) announce(`已删除文件：${file.originalName}`);
    } catch (error) {
      if (mounted.current) setError(String(error));
    } finally {
      uploading.current = false;
      if (mounted.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  };
  const groups = serviceQuoteGroups(parts),
    hasDifference = parts.some(
      (part) =>
        part.lpb !== null &&
        part.customer !== null &&
        Math.abs(part.lpb - part.customer) > 0.011,
    );
  const total = (key: 'lpb' | 'customer' | 'computed') =>
    formatMoney(parts.reduce((sum, part) => sum + (part[key] ?? 0), 0));
  return (
    <>
      <Input
        type="file"
        ref={picker}
        accept=".xlsx"
        disabled={busy}
        aria-label="Maintenance service quotation Excel"
        className="hidden"
        onChange={(event) => {
          if (event.target.files) void upload(Array.from(event.target.files));
          event.target.value = '';
        }}
      />
      <ProjectFileDropzone
        title="导入 CT / SPMS 报价 Excel"
        target={`Maintenance / ${versionCode}`}
        versionCode={versionCode}
        dragging={dragging}
        uploading={busy}
        onDraggingChange={setDragging}
        onFiles={(selected) => void upload(selected)}
        onBrowse={() => picker.current?.click()}
        onRefresh={() => void refresh()}
      >
        <Text as="p" tone="muted" textRole="body-small">
          拖入报价文件，自动核对 LPB 与 Customer
          金额；确认年数、实际年份、设备型号和 Node 数量后导入。采用 Customer
          实际报价。
        </Text>
        {progress && (
          <Text aria-live="polite" as="output" textRole="body-small">
            {progress}
          </Text>
        )}
        {error && (
          <Text role="alert" as="p" tone="danger" textRole="body-small">
            {error}
          </Text>
        )}
        {files.map((file) => (
          <Surface
            key={file.id}
            as="div"
            textRole="body-small"
            className="flex flex-wrap items-center gap-2"
          >
            <a
              className="underline"
              href={projectFileDownloadUrl(projectId, file.id)}
            >
              {file.originalName}
            </a>
            <span>{file.createdAt.slice(0, 10)}</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void openArchiveFolder(projectId, file.id).catch((error) =>
                  announce(String(error)),
                )
              }
            >
              文件夹
            </Button>
            <Button
              size="sm"
              variant="ghost"

              disabled={busy}
              aria-label={`删除文件 ${file.originalName}`}
              onClick={() => void removeFile(file)}
            >
              删除
            </Button>
          </Surface>
        ))}
      </ProjectFileDropzone>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="xl" className="overflow-y-auto">
          <DialogHeader>
            <DialogTitle>确认维保报价识别结果</DialogTitle>
            <DialogDescription>
              {preview?.fileName} · {preview?.sheet} · 识别年份：
              {preview?.years.join(', ') || '未识别'}（
              {preview?.years.length || 0} 年）。子项 Quantity 不等于实际 Node
              台数。
            </DialogDescription>
          </DialogHeader>
          <Surface
            as="div"
            textRole="body-small"
            className="flex flex-wrap items-center gap-3"
          >
            <label>
              实际开始年份
              <Input
                aria-label="Confirmed maintenance start year"
                type="number"
                value={startYear}
                onChange={(event) => {
                  setStartYear(Number(event.target.value));
                  setYearsConfirmed(false);
                }}
              />
            </label>
            <label>
              实际年数
              <Input
                aria-label="Confirmed maintenance duration"
                type="number"
                value={duration}
                onChange={(event) => {
                  setDuration(Number(event.target.value));
                  setYearsConfirmed(false);
                }}
              />
            </label>
            <label>
              <CheckInput
                type="checkbox"
                checked={yearsConfirmed}
                onChange={(event) => setYearsConfirmed(event.target.checked)}
              />{' '}
              已确认实际年份与年数
            </label>
          </Surface>
          <Text as="p" textRole="body-small">
            LPB 单价 × 数量：{total('computed')} · LPB 总额：{total('lpb')} ·
            Customer 总额：{total('customer')}
          </Text>
          {hasDifference && (
            <Surface
              as="label"
              variant="field"
              tone="warning"
              textRole="body-small"
            >
              <CheckInput
                type="checkbox"
                checked={discountConfirmed}
                onChange={(event) => setDiscountConfirmed(event.target.checked)}
              />{' '}
              已核对折扣／金额差异，采用 Customer 实际报价
            </Surface>
          )}

          <Surface as="fieldset" variant="panel" padded className="space-y-2">
            <Surface as="legend" variant="body" textRole="body-small">
              合并识别条目 / 平台维保
            </Surface>
            <Text as="p" tone="muted" textRole="body-small">
              在下方设备名前勾选，再点击 Group。所选设备的 CT、SPMS
              分别汇总；组名作为 Model 导入，原始成员写入
              Remark，平台数量必须重新确认。
            </Text>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                disabled={
                  groups.filter((group) =>
                    group.rows.every((row) => mergeRows.includes(row)),
                  ).length < 2
                }
                onClick={() => setGroupEditing(true)}
              >
                Group / 分组
              </Button>
              {groupEditing && (
                <>
                  <Input
                    aria-label="合并后的平台名称"
                    placeholder="平台名称"
                    value={platformName}
                    onChange={(event) => setPlatformName(event.target.value)}
                    className="w-60"
                  />
                  <Input
                    aria-label="合并后的平台数量"
                    placeholder="平台 QTY（必填）"
                    inputMode="numeric"
                    value={platformQuantity}
                    onChange={(event) =>
                      setPlatformQuantity(event.target.value)
                    }
                    className="w-40"
                  />
                  <Button
                    variant="outline"
                    disabled={mergeRows.length < 2}
                    onClick={() => {
                      try {
                        const merged = mergeServiceQuoteItems(
                          parts,
                          mergeRows,
                          platformName,
                          Number(platformQuantity),
                          counts,
                        );
                        setMergeUndo((current) => [
                          ...current,
                          {
                            parts: structuredClone(parts),
                            counts: { ...counts },
                          },
                        ]);
                        setParts(merged.parts);
                        setCounts((current) => ({
                          ...current,
                          [merged.key]: merged.quantity,
                        }));
                        setMergeRows([]);
                        setGroupEditing(false);
                        setPlatformName('');
                        setPlatformQuantity('');
                        setError('');
                      } catch (error) {
                        setError(String(error));
                      }
                    }}
                  >
                    确认分组
                  </Button>
                </>
              )}
              <Button
                variant="outline"
                disabled={!mergeUndo.length}
                onClick={() => {
                  const previous = mergeUndo.at(-1)!;
                  setParts(previous.parts);
                  setCounts(previous.counts);
                  setMergeUndo((current) => current.slice(0, -1));
                  setMergeRows([]);
                  setError('');
                }}
              >
                撤销合并
              </Button>
            </div>
          </Surface>
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  '选择',
                  'Model',
                  'CT',
                  'SPMS',
                  'U/P',
                  'QTY',
                  'Yearly',
                  'Dur.',
                  'Total',
                ].map((label) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((group) => {
                const quantity = counts[group.key];
                const valid =
                  Number.isInteger(quantity) && quantity > 0 && duration > 0;
                const ct = valid
                  ? roundMoney(group.ct / duration / quantity)
                  : 0;
                const spms = valid
                  ? roundMoney(group.spms / duration / quantity)
                  : 0;
                const unit = roundMoney(ct + spms);
                const yearly = roundMoney(unit * (quantity || 0));
                const members = [
                  ...new Set(
                    parts
                      .filter(
                        (part) =>
                          group.rows.includes(part.row) && part.originalModel,
                      )
                      .map((part) => `${part.service}: ${part.originalModel}`),
                  ),
                ];
                return (
                  <TableRow key={group.key}>
                    <TableCell>
                      <CheckInput
                        type="checkbox"
                        aria-label={`Group ${group.model}`}
                        checked={group.rows.every((row) =>
                          mergeRows.includes(row),
                        )}
                        onChange={(event) => {
                          setGroupEditing(false);
                          setMergeRows((current) =>
                            event.target.checked
                              ? [...new Set([...current, ...group.rows])]
                              : current.filter(
                                  (row) => !group.rows.includes(row),
                                ),
                          );
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      {group.model}
                      {members.length > 0 && (
                        <details>
                          <DisclosureSummary className="cursor-pointer">
                            组合成员 ({members.length})
                          </DisclosureSummary>
                          <Surface
                            as="div"
                            textRole="body-small"
                            className="whitespace-pre-line"
                          >
                            {members.join('\n')}
                          </Surface>
                        </details>
                      )}
                    </TableCell>
                    <TableCell>{valid ? formatMoney(ct) : '—'}</TableCell>
                    <TableCell>{valid ? formatMoney(spms) : '—'}</TableCell>
                    <TableCell>{valid ? formatMoney(unit) : '—'}</TableCell>
                    <TableCell>
                      <Input
                        aria-label={`Node quantity ${group.model}`}
                        inputMode="numeric"
                        value={counts[group.key] ?? ''}
                        onChange={(event) =>
                          setCounts((current) => ({
                            ...current,
                            [group.key]: Number(event.target.value),
                          }))
                        }
                      />
                    </TableCell>
                    <TableCell>{valid ? formatMoney(yearly) : '—'}</TableCell>
                    <TableCell>{duration}</TableCell>
                    <TableCell>
                      {valid ? formatMoney(roundMoney(yearly * duration)) : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Disclosure>
            <DisclosureSummary className="cursor-pointer">
              原始明细与校验（{parts.length} 行，
              {
                parts.filter(
                  (part) => part.issue || !part.service || !part.model.trim(),
                ).length
              }{' '}
              项待处理）
            </DisclosureSummary>
            <Surface as="p" variant="body" tone="muted" textRole="body-small">
              CT/SPMS 自动继承 Subquotation 分类。LPB
              核对允许显示单价舍入造成的差额；以表中总额核对 Customer 实际报价。
            </Surface>
            <Table className="min-w-[1000px]">
              <TableHeader>
                <TableRow>
                  {[
                    'Row',
                    'Node / Item',
                    'Node Info',
                    'Model',
                    'Service',
                    'Qty',
                    'LPB U/P',
                    'LPB Total',
                    'Customer',
                    'Diff %',
                    'Check',
                  ].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {parts.map((part, index) => (
                  <TableRow key={part.row}>
                    <TableCell>{part.row}</TableCell>
                    <TableCell>{part.node}</TableCell>
                    <TableCell className="max-w-48 whitespace-pre-wrap">
                      {part.nodeInfo}
                    </TableCell>
                    <TableCell>
                      <Input
                        aria-label={`Model source row ${part.row}`}
                        value={part.model}
                        onChange={(event) =>
                          setParts((current) =>
                            current.map((row, i) =>
                              i === index
                                ? { ...row, model: event.target.value }
                                : row,
                            ),
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <SelectField
                        aria-label={`Service source row ${part.row}`}
                        value={part.service ?? ''}
                        disabled={preview?.parts[index]?.service != null}
                        onChange={(event) =>
                          setParts((current) =>
                            current.map((row, i) =>
                              i === index
                                ? {
                                    ...row,
                                    service: event.target.value as
                                      | 'CT'
                                      | 'SPMS',
                                  }
                                : row,
                            ),
                          )
                        }
                      >
                        <option value="">请选择</option>
                        <option>CT</option>
                        <option>SPMS</option>
                      </SelectField>
                    </TableCell>
                    <TableCell>{part.quantity}</TableCell>
                    <TableCell>{formatMoney(part.unitPrice) ?? '—'}</TableCell>
                    <TableCell>{formatMoney(part.lpb) ?? '—'}</TableCell>
                    <TableCell>{formatMoney(part.customer) ?? '—'}</TableCell>
                    <TableCell>
                      {part.lpb && part.customer !== null
                        ? ((1 - part.customer / part.lpb) * 100).toFixed(2)
                        : '—'}
                    </TableCell>
                    <TableCell variant="label" className="whitespace-normal">
                      {part.issue}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Disclosure>
          <Text as="p" tone="muted" textRole="body-small">
            年度单台价格向上取整到两位小数；由此产生的分差不会改写原
            Excel。确认导入将追加到当前版本。Node
            数量仅在各年度子项一致时预填；请核实后再确认。
          </Text>
          {error && (
            <Text role="alert" as="p" tone="danger" textRole="body-small">
              {error}
            </Text>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button
              disabled={!yearsConfirmed || busy || !preview}
              onClick={() => {
                try {
                  if (canApply && !canApply()) return;
                  if (
                    !Number.isInteger(startYear) ||
                    startYear < 1900 ||
                    startYear + duration - 1 > 9999
                  )
                    throw new Error('实际年份不正确');
                  const rows = serviceQuoteLines(
                    preview!,
                    parts,
                    duration,
                    counts,
                    discountConfirmed,
                  );
                  onImport(rows, startYear);
                  setOpen(false);
                } catch (error) {
                  setError(String(error));
                }
              }}
            >
              确认并导入
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
