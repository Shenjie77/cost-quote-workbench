'use client';

import { Text, Surface } from '@/components/ui/presentation';
import { useId, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { validateExportPassword } from '@/lib/protected-workbook';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
/** Select workbook tabs locally; opening, checking or cancelling never changes project data. */
export function SimpleCostExportDialog<SheetId extends string>({
  disabled,
  getSheets,
  onExport,
  requiredSheets = [],
  defaultSheets,
  loadDefaults,
  onSaveDefaults,
  triggerLabel = 'Simple Export',
  title = 'Simple Cost Export',
  description = 'Choose worksheets / 选择导出页签。Cost Detail follows the current view; summaries include all five years.',
}: {
  disabled: boolean;
  getSheets: () => { id: SheetId; label: string; description: string }[];
  onExport: (
    sheets: readonly SheetId[],
    settings: { password: string },
  ) => Promise<boolean>;
  loadDefaults?: () => { sheets: readonly SheetId[]; password: string };
  onSaveDefaults?: (settings: { sheets: SheetId[]; password: string }) => void;
  requiredSheets?: readonly SheetId[];
  defaultSheets?: readonly SheetId[];
  triggerLabel?: string;
  title?: string;
  description?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<
    { id: SheetId; label: string; description: string }[]
  >([]);
  const [selected, setSelected] = useState<SheetId[]>([]);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const inFlight = useRef(false);

  /** Reopen with the configured defaults and mandatory sheets, filtered to current availability. */
  const changeOpen = (next: boolean) => {
    if (inFlight.current || (next && disabled)) return;
    if (next) {
      try {
        const available = getSheets();
        const defaults = loadDefaults?.();
        const preferred = defaults?.sheets ?? defaultSheets;
        setPassword(defaults?.password ?? '');
        setNotice('');
        setOptions(available);
        setSelected(
          available
            .filter(
              (sheet) =>
                !preferred ||
                preferred.includes(sheet.id) ||
                requiredSheets.includes(sheet.id),
            )
            .map((sheet) => sheet.id),
        );
        setError('');
      } catch (cause) {
        // Keep the dialog dismissible when a snapshot cannot be read; reopening retries discovery.
        setOptions([]);
        setSelected([]);
        setError(
          cause instanceof Error
            ? cause.message
            : 'Unable to read worksheets. Please close and try again.',
        );
      }
    }
    setOpen(next);
  };

  /** Keep selection unique without changing workbook order or any calculation inputs. */
  const toggleSheet = (sheetId: SheetId, checked: boolean) => {
    if (inFlight.current || requiredSheets.includes(sheetId)) return;
    setSelected((current) =>
      checked
        ? [...new Set([...current, sheetId])]
        : current.filter((item) => item !== sheetId),
    );
    setError('');
  };

  /** Submit once, retaining the selection and a retry path if generation or archiving fails. */
  const confirmExport = async () => {
    if (!selected.length || disabled || inFlight.current) return;
    inFlight.current = true;
    setExporting(true);
    setError('');
    try {
      if (loadDefaults) validateExportPassword(password);
      if (await onExport([...selected], { password })) setOpen(false);
      else
        setError(
          'Export failed. Check the cost data and try again. / 导出失败，请检查成本数据后重试。',
        );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Export failed. Please try again.',
      );
    } finally {
      inFlight.current = false;
      setExporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger
        render={<Button size="sm" />}
        disabled={disabled}
        title={`Choose the worksheets to include in ${title}`}
      >
        <Download /> {triggerLabel}
      </DialogTrigger>
      <DialogContent
        size="md"
        className="flex flex-col gap-3 overflow-hidden"
        showCloseButton={!exporting}
        aria-busy={exporting}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Text as="output" tone="muted" textRole="body-small">
            {selected.length} / {options.length} selected
          </Text>
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={exporting || selected.length === options.length}
              onClick={() => setSelected(options.map((sheet) => sheet.id))}
            >
              Select all
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={exporting || !selected.length}
              onClick={() =>
                setSelected(
                  options
                    .filter((sheet) => requiredSheets.includes(sheet.id))
                    .map((sheet) => sheet.id),
                )
              }
            >
              Clear
            </Button>
          </div>
        </div>
        {/* A regular scroll container clips fieldset content reliably above the fixed footer. */}
        <Surface as="div" variant="panel" className="min-h-0 overflow-y-auto">
          <fieldset className="min-w-0" disabled={exporting}>
            <legend className="sr-only">Worksheets to export</legend>
            {options.map((sheet, index) => (
              <Surface
                key={sheet.id}
                htmlFor={`${id}-sheet-${index}`}
                as="label"
                variant="field"
                className="grid cursor-pointer grid-cols-[1rem_1fr] items-center"
              >
                <Checkbox
                  id={`${id}-sheet-${index}`}
                  aria-label={sheet.label}
                  aria-describedby={`${id}-description-${index}`}
                  checked={selected.includes(sheet.id)}
                  disabled={exporting || requiredSheets.includes(sheet.id)}
                  onCheckedChange={(checked) => toggleSheet(sheet.id, checked)}
                />
                <span className="min-w-0">
                  <Text as="span" textRole="body-main" className="block">
                    {sheet.label}
                    {requiredSheets.includes(sheet.id) && (
                      <Text
                        as="span"
                        tone="muted"
                        textRole="body-small"
                        className="ml-2"
                      >
                        Required / 必选
                      </Text>
                    )}
                  </Text>
                  <Text
                    id={`${id}-description-${index}`}
                    as="span"
                    tone="muted"
                    textRole="body-small"
                    className="block"
                  >
                    {sheet.description}
                  </Text>
                </span>
              </Surface>
            ))}
          </fieldset>
        </Surface>
        {!selected.length && !error && (
          <Text as="output" tone="muted" textRole="body-small">
            Select at least one worksheet. / 请至少选择一个页签。
          </Text>
        )}
        {error && (
          <Text role="alert" as="p" tone="danger" textRole="body-small">
            {error}
          </Text>
        )}
        {loadDefaults && (
          <Surface as="label" variant="field">
            <Text as="span" textRole="body-small">
              Hidden sheet password / 隐藏页签密码
            </Text>
            <Input
              type="text"
              aria-label="Hidden sheet password"
              value={password}
              disabled={exporting}
              maxLength={255}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setPassword(event.target.value);
                setNotice('');
              }}
            />
            <Text as="span" textRole="body-small" tone="muted">
              用于保护工作簿结构和隐藏页签，不加密文件。保存默认仅适用于此浏览器。
            </Text>
          </Surface>
        )}
        {notice && (
          <Text as="output" textRole="body-small">
            {notice}
          </Text>
        )}
        <DialogFooter className="shrink-0">
          {onSaveDefaults && (
            <Button
              variant="outline"
              disabled={exporting || !selected.length}
              onClick={() => {
                try {
                  onSaveDefaults({ sheets: [...selected], password });
                  setError('');
                  setNotice('Defaults saved / 默认设置已保存');
                } catch (cause) {
                  setError(
                    cause instanceof Error ? cause.message : '无法保存默认设置',
                  );
                }
              }}
            >
              Save defaults / 保存默认
            </Button>
          )}
          <Button
            variant="outline"
            disabled={exporting}
            onClick={() => changeOpen(false)}
          >
            Cancel
          </Button>
          <Button
            disabled={exporting || disabled || !selected.length}
            onClick={() => void confirmExport()}
          >
            <Download />
            {exporting
              ? 'Exporting…'
              : `Export ${selected.length} ${selected.length === 1 ? 'sheet' : 'sheets'}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
