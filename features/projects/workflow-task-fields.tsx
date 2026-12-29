import type { ReactNode } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CheckInput } from '@/components/ui/check-input';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Surface, Text } from '@/components/ui/presentation';
import { Textarea } from '@/components/ui/textarea';
import type { WorkbenchWorkspace } from '../workbench/workspace-types';
import type { WorkflowActionDraft } from './project-workflow-execution';
import type { WorkflowStep } from './types';
import {
  workflowActionBlockers,
  workflowNodeActive,
  type WorkflowAction,
} from './workflow-engine';

export function workflowTaskDraft(step: WorkflowStep): WorkflowActionDraft {
  return {
    owner: step.owner || '',
    note: step.note || '',
    followUpDate: step.followUpDate || '',
    fields: Object.fromEntries(
      (step.requiredFields || []).map((field) => [
        field,
        step.fieldValues?.[field] || '',
      ]),
    ),
    confirmed: false,
    reason: '',
  };
}

export function workflowTaskIsDirty(
  step: WorkflowStep,
  draft: WorkflowActionDraft,
) {
  const initial = workflowTaskDraft(step);
  return (
    draft.owner !== initial.owner ||
    draft.note !== initial.note ||
    draft.followUpDate !== initial.followUpDate ||
    draft.confirmed ||
    !!draft.reason ||
    (step.requiredFields || []).some(
      (field) => (draft.fields[field] || '') !== initial.fields[field],
    )
  );
}

/** Cost confirmation has its own review UI; other engine blockers disable advancement. */
export function workflowTaskCanAdvance(
  workspace: WorkbenchWorkspace,
  nodeCode: string,
) {
  const versionCode = workspace.workflowVersion || workspace.activeVersion;
  return (
    workflowActionBlockers(
      {
        ...workspace,
        costVersions: workspace.costVersions.map((version) =>
          version.code === versionCode
            ? { ...version, state: 'Confirmed' as const }
            : version,
        ),
      },
      nodeCode,
    ).length === 0
  );
}

export function workflowTaskRequest(
  step: WorkflowStep,
  value: WorkflowActionDraft,
  action: WorkflowAction['action'],
): WorkflowAction {
  return {
    nodeCode: step.code,
    action,
    owner: value.owner,
    note: value.note,
    followUpDate: value.followUpDate,
    fields: Object.fromEntries(
      (step.requiredFields || []).map((field) => [
        field,
        value.fields[field] || '',
      ]),
    ),
    ...(action === 'complete' ? { confirmed: value.confirmed } : {}),
    ...(['pause', 'skip'].includes(action)
      ? { reason: value.reason.trim() }
      : {}),
  };
}

/** Presentational editor also exposes the exact real controls to regression tests. */
export function WorkflowTaskFields({
  step,
  value,
  onChange,
  onAction,
  onReset,
  parallel = false,
  busy = false,
  canAdvance = true,
  compact = false,
  label = (en) => en,
  dialogActions,
}: {
  step: WorkflowStep;
  value: WorkflowActionDraft;
  onChange: (value: WorkflowActionDraft) => void;
  onAction: (action: WorkflowAction) => Promise<void>;
  onReset?: () => void;
  parallel?: boolean;
  busy?: boolean;
  canAdvance?: boolean;
  compact?: boolean;
  label?: (en: string, zh?: string) => string;
  dialogActions?: ReactNode;
}) {
  const active = workflowNodeActive(step);
  const missingFields = (step.requiredFields || []).filter(
    (field) => !value.fields[field]?.trim(),
  );
  const ownerMissing = !value.owner.trim();
  const send = (action: WorkflowAction['action']) => {
    if (
      busy ||
      ownerMissing ||
      (['start', 'complete'].includes(action) && !canAdvance) ||
      (action === 'complete' &&
        (missingFields.length > 0 || (step.required && !value.confirmed)))
    )
      return;
    void onAction(workflowTaskRequest(step, value, action)).catch(() => {});
  };
  const primary = (
    <>
      {active && (
        <Button
          type="button"
          disabled={
            busy ||
            ownerMissing ||
            !canAdvance ||
            missingFields.length > 0 ||
            (step.required && !value.confirmed)
          }
          onClick={() => send('complete')}
        >
          <Check /> {label('Complete Step', '完成节点')}
        </Button>
      )}
      {step.state === 'not_started' && (
        <Button
          type="button"
          disabled={busy || ownerMissing || !canAdvance}
          onClick={() => send('start')}
        >
          {parallel
            ? label('Start Parallel Group', '启动并行组')
            : label('Start Step', '启动节点')}{' '}
          <ArrowRight />
        </Button>
      )}
      {step.state === 'paused' && (
        <Button
          type="button"
          disabled={busy || ownerMissing}
          onClick={() => send('resume')}
        >
          {label('Resume Step', '恢复节点')} <ArrowRight />
        </Button>
      )}
    </>
  );
  const saveUpdate = (
    <Button
      type="button"
      variant="outline"
      disabled={
        busy ||
        ownerMissing ||
        !workflowTaskIsDirty(step, { ...value, confirmed: false })
      }
      onClick={() => send('update')}
    >
      {label('Save Update', '保存进度')}
    </Button>
  );
  return (
    <div className="space-y-3">
      {dialogActions === undefined && (
        <Surface as="div" variant="toolbar" className="-mx-3 -mt-3">
          {primary}
          {saveUpdate}
          <Button
            type="button"
            variant="ghost"
            disabled={busy || !workflowTaskIsDirty(step, value)}
            onClick={onReset}
          >
            {label('Reset Changes', '重置修改')}
          </Button>
        </Surface>
      )}
      {!compact && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Surface
            as="label"
            variant="field"
            textRole="body-small"
            className="block"
          >
            {label('Owner', '负责人')}
            <Input
              aria-label={label('Task Owner', '负责人')}
              value={value.owner}
              maxLength={200}
              disabled={busy}
              onChange={(event) =>
                onChange({ ...value, owner: event.target.value })
              }
            />
          </Surface>
          <Surface
            as="label"
            variant="field"
            textRole="body-small"
            className="block"
          >
            {step.state === 'paused'
              ? label('Planned Resume Date', '计划恢复日期')
              : label('Next Follow-up', '下次跟进日期')}
            <Input
              aria-label={label('Task Follow-up', '跟进日期')}
              type="date"
              value={value.followUpDate}
              disabled={busy}
              onChange={(event) =>
                onChange({ ...value, followUpDate: event.target.value })
              }
            />
          </Surface>
        </div>
      )}
      {(step.requiredFields || []).length > 0 && (
        <div className="grid gap-3">
          {(step.requiredFields || []).map((field) => (
            <Surface
              key={field}
              as="label"
              variant="field"
              textRole="body-small"
              className="block"
            >
              {field}{' '}
              <Text tone="muted" textRole="body-small">
                {label('Required to Complete', '完成时必填')}
              </Text>
              <Input
                aria-label={label(`Task Information: ${field}`, field)}
                value={value.fields[field] || ''}
                maxLength={10000}
                disabled={busy}
                onChange={(event) =>
                  onChange({
                    ...value,
                    fields: { ...value.fields, [field]: event.target.value },
                  })
                }
              />
            </Surface>
          ))}
        </div>
      )}
      {!compact && (
        <Surface
          as="label"
          variant="field"
          textRole="body-small"
          className="block"
        >
          {label('Progress Note', '进度备注')}
          <Textarea
            aria-label={label('Task Progress Note', '进度备注')}
            rows={3}
            maxLength={10000}
            value={value.note}
            disabled={busy}
            placeholder={label(
              'Record the latest progress, decision, or company-platform reference.',
              '记录最新进展、决策或公司平台单号',
            )}
            className="w-full resize-y"
            onChange={(event) =>
              onChange({ ...value, note: event.target.value })
            }
          />
        </Surface>
      )}
      {active && step.required && (
        <Surface
          as="label"
          variant="inline-field"
          textRole="body-small"
          className="flex items-start"
        >
          <CheckInput
            type="checkbox"
            aria-label={label('Confirm Task Completion', '确认节点已完成')}
            className="mt-1"
            checked={value.confirmed}
            disabled={busy}
            onChange={(event) =>
              onChange({ ...value, confirmed: event.target.checked })
            }
          />
          <span>
            {label(
              'I have checked the company platform and confirm this step is complete and the information above is accurate.',
              '我已核对公司平台，确认此节点已完成且以上信息准确。',
            )}
          </span>
        </Surface>
      )}

      {active &&
        (missingFields.length > 0 || (step.required && !value.confirmed)) && (
          <Text as="p" tone="muted" textRole="body-small">
            {label(
              `Save progress at any time. To complete, fill the required information${step.required ? ' and check the confirmation above' : ''}.`,
              `可先保存进度。完成节点前请${missingFields.length ? '补齐必填信息' : ''}${missingFields.length && step.required && !value.confirmed ? '并' : ''}${step.required && !value.confirmed ? '勾选确认' : ''}。`,
            )}
          </Text>
        )}
      {step.state === 'not_started' && parallel && (
        <Text as="p" tone="muted" textRole="body-small">
          {label(
            'Starting this step also starts the other pending steps in this parallel group. Each task keeps its own owner and deadline.',
            '同组待启动节点将一起启动，各自保留负责人和截止时间。',
          )}
        </Text>
      )}
      {dialogActions !== undefined && (
        <DialogFooter>
          {dialogActions}
          {saveUpdate}
          {primary}
        </DialogFooter>
      )}
    </div>
  );
}
