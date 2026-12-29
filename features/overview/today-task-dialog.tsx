import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Surface, Text } from '@/components/ui/presentation';
import { Textarea } from '@/components/ui/textarea';
import { formatWorkflowDeadline } from '../agent/digest-domain';
import type { Project } from '../projects/types';
import { workflowStateLabels } from '../projects/workflow-constants';
import {
  type WorkflowAction,
  workflowLocalDate,
  workflowNodeActive,
} from '../projects/workflow-engine';
import {
  WorkflowTaskFields,
  workflowTaskCanAdvance,
  workflowTaskDraft,
  workflowTaskIsDirty,
  workflowTaskRequest,
} from '../projects/workflow-task-fields';
import { useWorkbenchLanguage } from '../workbench/workbench-language';
import { getLocalWorkspace } from '../workbench/workspace-client';
import type { WorkbenchWorkspace } from '../workbench/workspace-types';
import { pendingProjectWorkflowNodeCodes } from './workflow-distribution';

export type TodayTask = { project: Project; nodeCode: string };
export type SaveTodayTask = (
  action: WorkflowAction,
  reviewed: WorkbenchWorkspace,
) => Promise<void>;

/** A queue entry can become stale before its project is opened. Never substitute another round or node. */
export function currentTodayTask(
  { project, nodeCode }: TodayTask,
  workspace: WorkbenchWorkspace,
) {
  if (
    workspace.project.id !== project.id ||
    (workspace.workflowVersion || workspace.activeVersion) !==
      (project.workflowVersion || project.version)
  )
    return;
  const pending = pendingProjectWorkflowNodeCodes({
    ...project,
    projectStatus: workspace.projectStatus,
    workflowMode: workspace.workflowMode,
    workflowEngineVersion: workspace.workflowEngineVersion,
    workflowHold: workspace.workflowHold,
    currentWorkflowStepCode: workspace.currentWorkflowStepCode,
    workflowSteps: workspace.processSteps,
  });
  const step = workspace.processSteps.find((step) => step.code === nodeCode);
  if (
    !pending.includes(nodeCode) ||
    !step ||
    step.state === 'skipped' ||
    step.state === 'completed'
  )
    return;
  return { workspace, step, draft: workflowTaskDraft(step) };
}

/** Keep the reviewed snapshot and edits together while portfolio polling continues. */
export function TodayTaskDialog({
  task,
  onSave,
  onClose,
  confirmingCost,
}: {
  task: TodayTask;
  onSave: SaveTodayTask;
  onClose: () => void;
  confirmingCost: boolean;
}) {
  const { label } = useWorkbenchLanguage();
  const [editor, setEditor] = useState<ReturnType<typeof currentTodayTask>>();
  const [mode, setMode] = useState<'pause' | 'skip'>();
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState<'stale' | 'offline'>();
  const [saveError, setError] = useState('');
  const error =
    loadError === 'stale'
      ? label(
          'This task is no longer current. Close and check the project queue.',
          '项目轮次或当前节点已变更，请关闭窗口后查看最新队列。',
        )
      : loadError === 'offline'
        ? label('Unable to load this task.', '读取任务失败，请重试。')
        : saveError;
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const { project, nodeCode } = task;

  useEffect(() => {
    let cancelled = false;
    void getLocalWorkspace(project.id)
      .then((record) => {
        if (cancelled) return;
        const loaded = record && currentTodayTask(task, record.workspace);
        if (loaded) setEditor(loaded);
        else setLoadError('stale');
      })
      .catch(() => {
        if (!cancelled) setLoadError('offline');
      });
    return () => {
      cancelled = true;
    };
  }, [task, project.id, attempt]);

  const canDiscard = () =>
    !saving.current &&
    (!editor ||
      !workflowTaskIsDirty(editor.step, editor.draft) ||
      window.confirm(
        label('Discard unsaved task changes?', '放弃未保存的任务修改？'),
      ));
  const save = async (action: WorkflowAction) => {
    if (!editor || saving.current || action.nodeCode !== nodeCode) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await onSave(action, editor.workspace);
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : label('Unable to save this task.', '保存任务失败，请重试。'),
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const step = editor?.step;
  const draft = editor?.draft;
  const status = step && workflowStateLabels[step.state];
  const deadline =
    step && workflowNodeActive(step) && formatWorkflowDeadline(step.dueAt);
  const today = workflowLocalDate();
  const canAdvance =
    editor && workflowTaskCanAdvance(editor.workspace, nodeCode);
  return (
    <Dialog
      open={!confirmingCost}
      onOpenChange={(open) => {
        if (!open && canDiscard()) onClose();
      }}
    >
      <DialogContent
        size="md"
        className="gap-3"
        showCloseButton={!busy}
        aria-busy={busy}
      >
        <DialogHeader>
          <DialogTitle className="break-words">
            {step
              ? label(step.name, step.nameZh)
              : label('Task details', '处理任务')}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="min-w-0 break-words">
              {editor?.workspace.project.name || project.name} ·{' '}
              {project.workflowVersion || project.version}
              {status && ` · ${label(status.en, status.zh)}`}
            </span>
            {deadline && (
              <span>
                {label('Due', '截止')} {deadline} SGT
              </span>
            )}
            {busy && <span>{label('Saving…', '正在保存…')}</span>}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <Surface
            variant="item"
            tone="warning"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <Text role="alert" className="min-w-0 flex-1 basis-48 break-words">
              {error}
            </Text>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!canDiscard()) return;
                setLoadError(undefined);
                setEditor(undefined);
                setMode(undefined);
                setError('');
                setAttempt((value) => value + 1);
              }}
            >
              {label('Reload', '重新加载')}
            </Button>
          </Surface>
        )}
        {!editor && !error && (
          <Surface as="output" tone="muted">
            {label('Loading task…', '正在读取任务…')}
          </Surface>
        )}
        {editor &&
          step &&
          draft &&
          (mode ? (
            <>
              {mode === 'pause' && (
                <Surface as="label" variant="field" textRole="body-small">
                  {label('Planned resume date', '计划恢复日期')}
                  <Input
                    type="date"
                    min={today}
                    value={draft.followUpDate}
                    disabled={busy}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        draft: { ...draft, followUpDate: event.target.value },
                      })
                    }
                  />
                </Surface>
              )}
              <Surface as="label" variant="field" textRole="body-small">
                {mode === 'pause'
                  ? label('Reason for pausing', '暂停原因')
                  : label('Reason for skipping', '跳过原因')}
                <Textarea
                  rows={3}
                  maxLength={2000}
                  value={draft.reason}
                  disabled={busy}
                  onChange={(event) =>
                    setEditor({
                      ...editor,
                      draft: { ...draft, reason: event.target.value },
                    })
                  }
                />
              </Surface>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setEditor({ ...editor, draft: { ...draft, reason: '' } });
                    setMode(undefined);
                    setError('');
                  }}
                >
                  {label('Back', '返回编辑')}
                </Button>
                <Button
                  disabled={
                    busy ||
                    !draft.reason.trim() ||
                    (mode === 'pause' && draft.followUpDate < today)
                  }
                  onClick={() =>
                    void save(workflowTaskRequest(step, draft, mode))
                  }
                >
                  {mode === 'pause'
                    ? label('Confirm pause', '确认暂停')
                    : label('Confirm skip', '确认跳过')}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              {!canAdvance && step.state !== 'paused' && (
                <Text tone="warning" textRole="body-small">
                  {label(
                    'Resolve the preceding mandatory steps before advancing.',
                    '请先完成前置必选节点，当前进度可先保存。',
                  )}
                </Text>
              )}
              <WorkflowTaskFields
                step={step}
                value={draft}
                label={label}
                busy={busy}
                parallel={!!step.parallelGroup}
                canAdvance={canAdvance}
                onChange={(draft) => setEditor({ ...editor, draft })}
                onAction={save}
                dialogActions={
                  <>
                    <div className="mr-auto flex gap-1">
                      {workflowNodeActive(step) && (
                        <Button
                          variant="ghost"
                          disabled={busy || !draft.owner.trim()}
                          onClick={() => setMode('pause')}
                        >
                          {label('Pause', '暂停')}
                        </Button>
                      )}
                      {!step.required && (
                        <Button
                          variant="ghost"
                          disabled={busy || !draft.owner.trim()}
                          onClick={() => setMode('skip')}
                        >
                          {label('Skip', '跳过')}
                        </Button>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        if (canDiscard()) onClose();
                      }}
                    >
                      {label('Cancel', '取消')}
                    </Button>
                  </>
                }
              />
            </>
          ))}
      </DialogContent>
    </Dialog>
  );
}
