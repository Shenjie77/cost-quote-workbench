import {
  ArrowUpRight,
  SquarePen,
  Circle,
  CircleCheck,
  CircleDot,
  CircleMinus,
  Clock3,
  UserRound,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Surface, Text } from '@/components/ui/presentation';
import {
  formatWorkflowDeadline,
  type DigestItem,
} from '../agent/digest-domain';
import type { Project, WorkflowStep } from '../projects/types';
import { workflowStateLabels } from '../projects/workflow-constants';
import { useWorkbenchLanguage } from '../workbench/workbench-language';
import type { TodayProject } from './today-projects';

export type ProjectActions = {
  onWorkflow: (project: Project, nodeCode?: string) => void;
  onTask: (project: Project, nodeCode: string) => void;
  onCost: (project: Project) => void;
  onQuote: (project: Project) => void;
};

export function ProjectPriority({ row }: { row: TodayProject }) {
  const { label } = useWorkbenchLanguage();
  const { project, completed, items, lead } = row;
  if (project.workflowHold)
    return <Badge tone="warning">{label('On hold', '已挂起')}</Badge>;
  if (completed)
    return <Badge tone="success">{label('Completed', '已完成')}</Badge>;
  if (items[0]?.severity === 'red')
    return <Badge tone="danger">{label('Urgent', '紧急')}</Badge>;
  if (items[0]?.severity === 'amber')
    return (
      <Badge tone="warning">
        {items[0].urgency === 'immediate'
          ? label('Today', '今日处理')
          : label('Soon', '优先')}
      </Badge>
    );
  if (lead?.state === 'not_started' && items.length)
    return <Badge tone="info">{label('Ready', '待启动')}</Badge>;
  if (lead?.state === 'paused')
    return <Badge>{label('Paused', '已暂停')}</Badge>;
  return (
    <Badge>
      {items.length
        ? label('Routine', '常规')
        : label('No reminder', '暂无提醒')}
    </Badge>
  );
}

export function ProjectPreview({
  row,
  onWorkflow,
  onTask,
  onCost,
  onQuote,
}: ProjectActions & { row: TodayProject }) {
  const { label } = useWorkbenchLanguage();
  const {
    project,
    completed,
    phases,
    current,
    lead,
    activePhase,
    reminders,
    otherItems,
  } = row;
  return (
    <>
      <Surface variant="header">
        <div className="min-w-0 flex-1 basis-64">
          <Text as="h2" className="break-words">
            {project.name}
          </Text>
          <Text
            as="p"
            tone="muted"
            textRole="body-small"
            className="mt-1 flex flex-wrap gap-x-3 gap-y-1 break-all"
          >
            <span>{project.client}</span>
            <span>{project.id}</span>
            {project.proposalNumber && (
              <span>
                {label('Proposal', '提案编号')} {project.proposalNumber}
              </span>
            )}
          </Text>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => onCost(project)}>
            {label('HR Cost', '人力成本')}
          </Button>
          <Button variant="outline" onClick={() => onQuote(project)}>
            {label('Quotation', '报价')}
          </Button>
          <Button
            variant="outline"
            onClick={() => onWorkflow(project, lead?.code)}
          >
            {label('Open workflow', '打开流程')}
            <ArrowUpRight />
          </Button>
        </div>
      </Surface>
      <Surface
        variant="item"
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Text as="h3">{label('Project workflow', '项目流程')}</Text>
          <Text tone="muted" textRole="body-small">
            {project.workflowVersion || project.version}
          </Text>
        </div>
        {completed || project.workflowHold ? (
          <ProjectPriority row={row} />
        ) : (
          activePhase >= 0 && (
            <Text tone="primary" textRole="body-small">
              {label(
                `Stage ${activePhase + 1} of ${phases.length}`,
                `第 ${activePhase + 1} / ${phases.length} 阶段`,
              )}
            </Text>
          )
        )}
      </Surface>
      {project.workflowHold && (
        <Surface variant="item" tone="warning" className="break-words">
          {label('Workflow monitoring paused', '已暂停流程跟进')}
          {project.workflowHold.reason && ` · ${project.workflowHold.reason}`}
        </Surface>
      )}
      {otherItems.map((item) => (
        <Surface
          key={item.id}
          variant="item"
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <div className="min-w-0 flex-1 basis-48 break-words">
            <Text textRole="h3">{label(item.title, item.titleZh)}</Text>
            <Text as="p" tone="muted" textRole="body-small">
              {label(item.detail, item.detailZh)}
            </Text>
          </div>
          <Button
            variant="outline"
            onClick={() =>
              item.action === 'cost'
                ? onCost(project)
                : onWorkflow(project, item.workflowNodeId)
            }
          >
            {item.action === 'cost'
              ? label('Open cost', '查看成本')
              : label('Open workflow', '打开流程')}
            <ArrowUpRight />
          </Button>
        </Surface>
      ))}
      {!phases.length && (
        <Surface variant="body" tone="muted">
          {label('No workflow recorded', '暂无流程记录')}
        </Surface>
      )}
      <ol className="my-2" aria-label={label('Workflow stages', '流程阶段')}>
        {phases.map((phase) => {
          const active =
            !completed && phase.steps.some((step) => current.includes(step));
          const done = phase.steps.every(
            (step) => step.state === 'completed' || step.state === 'skipped',
          );
          const skipped = phase.steps.every((step) => step.state === 'skipped');
          const Icon = active
            ? CircleDot
            : skipped
              ? CircleMinus
              : done
                ? CircleCheck
                : Circle;
          return (
            <Surface
              key={phase.id}
              as="li"
              variant="timeline-step"
              aria-current={active ? 'step' : undefined}
            >
              <Text
                tone={
                  active ? 'primary' : done && !skipped ? 'success' : 'muted'
                }
              >
                <Icon aria-hidden="true" className="size-5" />
              </Text>
              <div className="grid min-w-0 gap-2">
                {phase.parallel && (
                  <Text textRole="h3" className="break-words">
                    {phase.name}{' '}
                    <Text tone="muted" textRole="body-small">
                      {label('Parallel', '并行')}
                    </Text>
                  </Text>
                )}
                {phase.steps.map((step) => (
                  <StepRow
                    key={step.code}
                    step={step}
                    row={row}
                    item={reminders.get(step.code)}
                    onTask={onTask}
                  />
                ))}
              </div>
            </Surface>
          );
        })}
      </ol>
    </>
  );
}

function StepRow({
  row,
  step,
  item,
  onTask,
}: {
  row: TodayProject;
  step: WorkflowStep;
  item?: DigestItem;
  onTask: ProjectActions['onTask'];
}) {
  const { label } = useWorkbenchLanguage();
  const { project, completed, current } = row;
  const active = !completed && current.includes(step);
  const state = workflowStateLabels[step.state];
  const name = label(step.name, step.nameZh);
  const ready = active && step.state === 'not_started';
  const paused = step.state === 'paused';
  const deadline =
    !ready &&
    !paused &&
    !project.workflowHold &&
    formatWorkflowDeadline(step.dueAt);
  const status = ready
    ? label('Ready to start', '待启动')
    : label(state.en, state.zh);
  const tone =
    step.state === 'completed'
      ? 'success'
      : step.state === 'blocked'
        ? 'danger'
        : active
          ? 'primary'
          : 'muted';

  return (
    <div
      data-workflow-step={step.code}
      className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2"
    >
      <div
        className={
          active ? 'min-w-0 flex-1 basis-52' : 'min-w-0 flex-1 basis-36'
        }
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Text
            textRole={active ? 'h3' : 'body-main'}
            tone={active ? 'primary' : 'default'}
            className="break-words"
          >
            {name}
          </Text>
          {active && (
            <Text tone={tone} textRole="body-small">
              {status}
            </Text>
          )}
          {item?.urgency === 'immediate' && (
            <Text tone="warning" textRole="body-small">
              {label('Handle today', '今日处理')}
            </Text>
          )}
        </div>
        {active && (
          <div className="mt-1 grid gap-1">
            <Text
              textRole="body-small"
              className="flex flex-wrap items-center gap-x-4 gap-y-1"
            >
              <span className="inline-flex min-w-0 items-center gap-1 break-words">
                <UserRound aria-hidden="true" className="size-4 shrink-0" />
                {step.owner || label('Unassigned', '待指定')}
              </span>
              {deadline && (
                <Text
                  className="inline-flex min-w-0 items-center gap-1"
                  tone={item?.urgency === 'urgent' ? 'danger' : 'default'}
                >
                  <Clock3 aria-hidden="true" className="size-4 shrink-0" />
                  <span>
                    {item?.urgency === 'urgent'
                      ? label('Overdue', '已逾期')
                      : label('Due', '截止')}{' '}
                    {deadline} SGT
                  </span>
                </Text>
              )}
              {ready && (
                <Text tone="muted">
                  {label('SLA has not started', '尚未开始计时')}
                </Text>
              )}
              {step.followUpDate && !project.workflowHold && (
                <Text
                  tone={
                    paused && item?.urgency === 'urgent' ? 'danger' : 'default'
                  }
                >
                  {paused
                    ? label('Resume check', '恢复跟进')
                    : label('Follow-up', '跟进')}{' '}
                  {step.followUpDate}
                </Text>
              )}
              {step.reminderEnabled === false && (
                <Text tone="muted">{label('Reminders off', '提醒已关闭')}</Text>
              )}
            </Text>
            {step.note && (
              <Text
                as="p"
                textRole="body-small"
                className="whitespace-pre-wrap break-words"
              >
                {step.note}
              </Text>
            )}
          </div>
        )}
      </div>
      {active && !project.workflowHold && (item || paused) ? (
        <Button
          size="sm"
          title={item && label(item.detail, item.detailZh)}
          aria-label={label(
            `Open task ${item?.title || name}`,
            `更新流程节点 ${item?.titleZh || name}`,
          )}
          onClick={() => onTask(project, step.code)}
        >
          <SquarePen />
          {label('Edit task', '处理任务')}
        </Button>
      ) : (
        !active && (
          <Text tone={tone} textRole="body-small">
            {status}
          </Text>
        )
      )}
    </div>
  );
}
