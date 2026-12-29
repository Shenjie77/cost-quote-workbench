/** Loaded only after a browser container is mounted; no Univer runtime in SSR. */
import { createElement } from 'react';
import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import EnUS from '@univerjs/preset-sheets-core/locales/en-US';
import '@univerjs/preset-sheets-core/lib/index.css';
import {
  DATA_VALIDATION_PLUGIN_NAME,
  UniverSheetsDataValidationPreset,
} from '@univerjs/preset-sheets-data-validation';
import ValidationEnUS from '@univerjs/preset-sheets-data-validation/locales/en-US';
import '@univerjs/preset-sheets-data-validation/lib/index.css';
import {
  CellValueType,
  DataValidationType,
  ICommandService,
  isICellData,
  type IWorkbookData,
} from '@univerjs/core';
import {
  SetRangeValuesCommand,
  type ISetRangeValuesCommandParams,
} from '@univerjs/sheets';
import { registerClipboardMenuAliases } from './clipboard-compat';

export function mountUniver(
  container: HTMLElement,
  snapshot: Partial<IWorkbookData>,
  onChange: (snapshot: IWorkbookData) => void,
  onToolbarHost?: (host: HTMLDivElement | null) => void,
  hideProtectedShadows = false,
) {
  const hasDropdowns = snapshot.resources?.some(
    (resource) => resource.name === DATA_VALIDATION_PLUGIN_NAME,
  );
  const { univer, univerAPI } = createUniver({
    locale: LocaleType.EN_US,
    locales: {
      [LocaleType.EN_US]: hasDropdowns
        ? mergeLocales(EnUS, ValidationEnUS)
        : EnUS,
    },
    presets: [
      UniverSheetsCorePreset({
        container,
        ...(hideProtectedShadows
          ? { sheets: { protectedRangeShadow: 'none' as const } }
          : {}),
      }),
      ...(hasDropdowns
        ? [
            UniverSheetsDataValidationPreset({
              showEditOnDropdown: false,
              showSearchOnDropdown: true,
            }),
          ]
        : []),
    ],
  });
  const toolbarPart = onToolbarHost
    ? univerAPI.registerUIPart(univerAPI.Enum.BuiltInUIPart.HEADER_MENU, () =>
        createElement('div', { ref: onToolbarHost }),
      )
    : undefined;
  const workbook = univerAPI.createWorkbook(snapshot);
  // Univer's list picker submits an untyped scalar. Preserve the selected text
  // before number inference strips leading zeros or converts TRUE/FALSE to 1/0.
  const protectChoice = hasDropdowns
    ? univerAPI.addEvent(
        univerAPI.Event.BeforeCommandExecute,
        ({ id, params }) => {
          if (id !== SetRangeValuesCommand.id || !params) return;
          const { range, subUnitId, value } =
            params as ISetRangeValuesCommandParams;
          if (
            !range ||
            !subUnitId ||
            range.startColumn !== range.endColumn ||
            range.startRow !== range.endRow ||
            !isICellData(value) ||
            value.t != null ||
            value.f ||
            typeof value.v !== 'string'
          )
            return;
          const cell = workbook
            .getSheetBySheetId(subUnitId)
            ?.getRange(range.startRow, range.startColumn);
          if (cell?.getDataValidation()?.rule.type === DataValidationType.LIST)
            value.t = CellValueType.STRING;
        },
      )
    : undefined;
  const clipboardAliases = registerClipboardMenuAliases(
    univer.__getInjector().get(ICommandService),
  );
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const capture = () => {
    if (!disposed) onChange(workbook.save());
  };
  const listener = univerAPI.addEvent(
    univerAPI.Event.CommandExecuted,
    ({ type }) => {
      if (type !== 2) return;
      clearTimeout(timer);
      timer = setTimeout(capture, 250);
    },
  );
  return {
    snapshot: () => workbook.save(),
    focusCell(sheetId: string, row = 1, column = 1) {
      const sheet = workbook.getSheetBySheetId(sheetId);
      if (sheet) {
        workbook.setActiveSheet(sheet);
        sheet.getRange(row - 1, column - 1).activate();
      }
    },
    async protectHeaders(sheetIds: string[]) {
      for (const id of sheetIds) {
        const sheet = workbook.getSheetBySheetId(id);
        if (sheet) {
          const permission = sheet.getRange('1:1').getRangePermission();
          const rules = permission.isProtected()
            ? await permission.listRules({ ignoreCollaborators: true })
            : [await permission.protect({ name: 'Fixed input headers' })];
          for (const rule of rules)
            await rule.setPoint(
              univerAPI.Enum.RangePermissionPoint.Edit,
              false,
            );
        }
      }
    },
    setReadOnly: (value: boolean) => workbook.setEditable(!value),
    async calculate() {
      await workbook.endEditingAsync(true);
      const formula = univerAPI.getFormula();
      const applied = formula.onCalculationResultApplied(15000);
      formula.executeCalculation();
      await applied;
      return workbook.save();
    },
    dispose() {
      clearTimeout(timer);
      capture();
      disposed = true;
      protectChoice?.dispose();
      listener.dispose();
      toolbarPart?.dispose();
      clipboardAliases.dispose();
      // The grid owns a separate React root. Let the host finish its unmount first.
      queueMicrotask(() => univer.dispose());
    },
  };
}
export type UniverHandle = ReturnType<typeof mountUniver>;
