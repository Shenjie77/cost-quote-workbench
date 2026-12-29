/** Today workspace derived entirely from persisted portfolio and review data. */
import { useWorkbenchLanguage } from '../workbench/workbench-language';
import { Badge } from '@/components/ui/badge';
import {
  Surface,
  Text,
  Disclosure,
  DisclosureSummary,
} from '@/components/ui/presentation';

import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Plus, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { workflowStateLabels } from '@/features/projects/workflow-constants';
import { SectionHeading } from '@/components/workbench/section-heading';
import {
  buildDailyDigest,
  normalizeDigestDate,
  isDigestProjectCompleted,
} from '@/features/agent/digest-domain';
import { ProjectFollowUps, type TodayPreviewProps } from './project-follow-ups';
import {
  TodayTaskDialog,
  type SaveTodayTask,
  type TodayTask,
} from './today-task-dialog';
import { ProjectTable } from '@/features/projects/project-table';
import {
  buildWorkflowDistribution,
  currentProjectWorkflowNodeCodes,
} from './workflow-distribution';
import type {
  Project,
  ProjectStatus,
  WorkflowStep,
} from '@/features/projects/types';
import type { ReviewGate } from '@/features/reviews/types';
import type { PanelState, ViewKey } from '@/features/workbench/types';
import { formatSgd } from '@/lib/formatters';

/** Prioritize current workflow tasks and follow-ups before the full project portfolio. */
export function OverviewView({
  projects,
  reviews,
  setView,
  setPanel,
  onSelectProject,
  onOpenCost,
  onOpenQuote,
  onTrackWorkflow,
  onSaveTask,
  confirmingCost = false,
  initialPreview,
  onPreviewChange,
  workflowDefinitions,
  workflowDefinitionRevision,
  workflowDefinitionError,
}: TodayPreviewProps & {
  workflowDefinitions?: WorkflowStep[];
  workflowDefinitionRevision?: number;
  workflowDefinitionError?: string;
  projects: Project[];
  reviews: ReviewGate[];
  setView: (view: ViewKey) => void;
  setPanel: (panel: PanelState) => void;
  onSelectProject: (project: Project) => void;
  onOpenCost: (project: Project) => void;
  onOpenQuote: (project: Project) => void;
  onStatusChange?: (project: Project, status: ProjectStatus) => void;
  onWorkflowChange?: (project: Project, workflowCode: string) => void;
  onTrackWorkflow?: (project: Project, nodeCode?: string) => void;
  onSaveTask: SaveTodayTask;
  confirmingCost?: boolean;
}) {
  const { label } = useWorkbenchLanguage();
  const [task, setTask] = useState<TodayTask>();
  const [workflowFilter, setWorkflowFilter] = useState('all');
  const [pendingWorkflowCode, setPendingWorkflowCode] = useState<string | null>(
    null,
  );
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().toISOString()), 60000);
    return () => clearInterval(timer);
  }, []);
  const distribution = buildWorkflowDistribution(projects, workflowDefinitions);
  const workflowOptions = [...distribution.nodes, ...distribution.retained];
  const activeWorkflowFilter = workflowOptions.some(
    (entry) => entry.step.code === workflowFilter,
  )
    ? workflowFilter
    : 'all';
  // The portfolio keeps its historical position filter; pending tiles open task operations.
  const pendingWorkflow = workflowOptions.find(
    (entry) => entry.step.code === pendingWorkflowCode,
  );
  const pendingTaskCount = workflowOptions.reduce(
    (total, entry) => total + entry.pendingCount,
    0,
  );
  const visibleProjects =
    activeWorkflowFilter === 'all'
      ? projects
      : projects.filter((project) =>
          currentProjectWorkflowNodeCodes(project).includes(
            activeWorkflowFilter,
          ),
        );

  const openWorkflow = (project: Project, nodeCode?: string) => {
    if (onTrackWorkflow) onTrackWorkflow(project, nodeCode);
    else {
      onSelectProject(project);
      setView('project');
    }
  };

  const openWorkflowTask = (project: Project, nodeCode: string) => {
    setPendingWorkflowCode(null);
    setTask({ project, nodeCode });
  };

  /** Resolve the tile's recorded pending membership without changing project state. */
  const selectPendingWorkflow = (code: string) => {
    const entry = workflowOptions.find((option) => option.step.code === code);
    if (entry)
      openPendingWorkflowTasks(
        entry,
        projects,
        openWorkflowTask,
        setPendingWorkflowCode,
      );
  };
  const digest = useMemo(
    () =>
      buildDailyDigest(
        projects.map((project) => ({
          projectId: project.id,
          name: project.name,
          client: project.client,
          projectStatus: project.projectStatus,
          workflowMode: project.workflowMode,
          workflowHold: project.workflowHold,
          workflowEngineVersion: project.workflowEngineVersion,
          workflowTemplateRevision: project.workflowTemplateRevision,
          workflowVersion: project.workflowVersion,
          currentWorkflowStepCode: project.currentWorkflowStepCode,
          workflowSteps: project.workflowSteps,
          activeVersion: project.version,
          versionState: project.versionState,
          totalCost: project.totalCost,
          totalQuote: project.totalQuote,
          incompleteCostRows: project.incompleteCostRows,
        })),
        reviews,
        normalizeDigestDate(undefined, new Date(now)),
        now,
      ),
    [now, projects, reviews],
  );
  const portfolioCost = projects.reduce(
    (sum, project) => sum + Number(project.totalCost || 0),
    0,
  );

  return (
    <Surface variant="page">
      <SectionHeading
        variant="page"
        title="Project follow-up"
        titleZh="项目跟进"
        action={
          <>
            <Text
              tone="muted"
              textRole="body-small"
              className="mr-2 flex items-center gap-2"
            >
              <CalendarDays aria-hidden="true" className="size-4" />
              <time dateTime={digest.asOf}>{digest.asOf}</time>
            </Text>
            <Button variant="ghost" onClick={() => setView('agent')}>
              {label('Open full digest', '跟进摘要')}
            </Button>
            <Button variant="outline" onClick={() => setView('project')}>
              {label('Project list', '项目列表')}
            </Button>
            <Button
              variant="outline"
              onClick={() => setPanel({ type: 'new-project' })}
            >
              <Plus />
              {label('New project', '新建项目')}
            </Button>
          </>
        }
      />
      <ProjectFollowUps
        projects={projects}
        items={digest.items}
        initialPreview={initialPreview}
        onPreviewChange={onPreviewChange}
        onWorkflow={openWorkflow}
        onTask={openWorkflowTask}
        onCost={onOpenCost}
        onQuote={onOpenQuote}
      />
      <Disclosure>
        <DisclosureSummary>
          {label('Workflow distribution', '全站流程分布')} ·{' '}
          {label(
            `${pendingTaskCount} pending nodes`,
            `${pendingTaskCount} 个待处理节点`,
          )}
        </DisclosureSummary>{' '}
        <Surface
          as="section"
          variant="panel"
          className="overflow-hidden"
          aria-label="Project Workflow Distribution"
        >
          <Surface as="div" variant="toolbar">
            <div className="min-w-0">
              <h2>Project Workflow Distribution</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                tone="warning"
                className="tabular-nums"
                title="Current unresolved tasks and the next ready phase; completed rounds and projects on hold are excluded."
              >
                {pendingTaskCount} Pending
              </Badge>
              {workflowDefinitionRevision !== undefined && (
                <Text as="span" tone="muted" textRole="body-small">
                  Published workflow · Revision {workflowDefinitionRevision}
                </Text>
              )}
            </div>
          </Surface>
          {workflowDefinitionError && (
            <Surface
              as="output"
              variant="item"
              tone="warning"
              textRole="body-small"
              className="block"
            >
              {workflowDefinitionError}
            </Surface>
          )}
          <WorkflowDistributionNodes
            entries={distribution.nodes}
            onSelect={selectPendingWorkflow}
          />
          {distribution.retained.length > 0 && (
            <Surface as="div" variant="footer">
              <Surface as="p" variant="body" tone="muted" textRole="body-small">
                Other recorded nodes · Retained progress from earlier workflow
                definitions
              </Surface>
              <WorkflowDistributionNodes
                entries={distribution.retained}
                onSelect={selectPendingWorkflow}
              />
            </Surface>
          )}
        </Surface>
      </Disclosure>
      <Disclosure>
        <DisclosureSummary>
          {label('Portfolio by workflow', '按流程筛选项目')}
        </DisclosureSummary>
        <Surface variant="toolbar">
          <Text textRole="body-small">
            {label('Cost base', '当前成本')} {formatSgd(portfolioCost)}
          </Text>
          <Text textRole="body-small">
            {label('Cost versions to confirm', '待确认成本版本')}{' '}
            {
              projects.filter(
                (project) =>
                  project.versionState !== 'Confirmed' &&
                  !isDigestProjectCompleted({
                    ...project,
                    projectId: project.id,
                  }),
              ).length
            }
          </Text>
          <Select
            value={activeWorkflowFilter}
            onValueChange={(value) => setWorkflowFilter(value || 'all')}
          >
            <SelectTrigger aria-label="Filter portfolio by workflow">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All workflows / 全部流程</SelectItem>
              {workflowOptions.map(({ step, legacy }) => (
                <SelectItem key={step.code} value={step.code}>
                  {step.name || step.nameZh}
                  {legacy ? ' (recorded node)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Surface>
        <ProjectTable
          projects={visibleProjects}
          onProject={(project) => {
            onSelectProject(project);
            setView('project');
          }}
          onCost={onOpenCost}
          onQuote={onOpenQuote}
          onTrackWorkflow={onTrackWorkflow}
        />
      </Disclosure>
      <Dialog
        open={Boolean(pendingWorkflow)}
        onOpenChange={(open) => {
          if (!open) setPendingWorkflowCode(null);
        }}
      >
        <DialogContent size="md" className="gap-3">
          <DialogHeader>
            <DialogTitle>
              {pendingWorkflow?.step.name || pendingWorkflow?.step.nameZh}
            </DialogTitle>
            <DialogDescription>
              Pending tasks · 选择项目直接处理当前节点
            </DialogDescription>
          </DialogHeader>
          {pendingWorkflow && (
            <WorkflowPendingTaskList
              entry={pendingWorkflow}
              projects={projects}
              onOpenTask={openWorkflowTask}
              label={label}
            />
          )}
        </DialogContent>
      </Dialog>
      {task && (
        <TodayTaskDialog
          task={task}
          onSave={onSaveTask}
          confirmingCost={confirmingCost}
          onClose={() => setTask(undefined)}
        />
      )}
    </Surface>
  );
}

/** Render compact task launchers; nodes with no pending work cannot open a task. */
export function WorkflowDistributionNodes({
  entries,
  onSelect,
}: {
  entries: ReturnType<typeof buildWorkflowDistribution>['nodes'];
  onSelect: (code: string) => void;
}) {
  return (
    <Surface
      as="div"
      variant="body"
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5"
    >
      {entries.map(({ step, pendingCount, legacy }) => (
        <Button
          variant="ghost"
          key={step.code}
          type="button"
          data-workflow-distribution-node={step.code}
          data-recorded-node={legacy || undefined}
          aria-label={`${step.name || step.nameZh}: ${pendingCount} pending tasks`}
          disabled={pendingCount === 0}
          title={`${step.name || step.nameZh} · ${pendingCount} Pending · ${pendingCount ? 'Open task / 打开任务' : 'No pending tasks / 暂无待办'}${step.parallelGroup ? ` · Parallel · ${step.parallelGroup}` : ''}`}
          onClick={() => onSelect(step.code)}
          className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 text-left disabled:cursor-default"
        >
          <Text
            as="span"
            tone={pendingCount > 0 ? 'warning' : 'muted'}
            textRole="body-main"
            className="row-span-2 tabular-nums"
          >
            {pendingCount}
          </Text>
          <Text
            as="span"
            textRole="body-small"
            className="[overflow-wrap:anywhere]"
          >
            {step.name || step.nameZh}
          </Text>
          {step.name && step.nameZh && (
            <Text
              as="span"
              tone="muted"
              textRole="body-small"
              className="col-start-2 [overflow-wrap:anywhere]"
            >
              {step.nameZh}
            </Text>
          )}
        </Button>
      ))}
    </Surface>
  );
}

/** Launch a single task immediately or ask which project to open when the node has several tasks. */
export function openPendingWorkflowTasks(
  entry: ReturnType<typeof buildWorkflowDistribution>['nodes'][number],
  projects: Project[],
  onOpenTask: (project: Project, nodeCode: string) => void,
  onChooseTasks: (nodeCode: string) => void,
) {
  const pendingProjects = pendingWorkflowProjects(entry, projects);
  if (pendingProjects.length === 1)
    onOpenTask(pendingProjects[0], entry.step.code);
  else if (pendingProjects.length > 1) onChooseTasks(entry.step.code);
}

/** Show only the selected node's pending projects with the recorded owner and state. */
export function WorkflowPendingTaskList({
  entry,
  projects,
  onOpenTask,
  label = (en) => en,
}: {
  entry: ReturnType<typeof buildWorkflowDistribution>['nodes'][number];
  projects: Project[];
  onOpenTask: (project: Project, nodeCode: string) => void;
  label?: (en: string, zh?: string) => string;
}) {
  const pendingProjects = pendingWorkflowProjects(entry, projects);
  return (
    <Surface
      as="div"
      variant="list"
      className="max-h-[60dvh] overflow-y-auto"
      aria-label="Pending workflow tasks"
    >
      {pendingProjects.length ? (
        pendingProjects.map((project) => {
          // Project snapshots own task details even when the published node was renamed.
          const step = project.workflowSteps?.find(
            (node) => node.code === entry.step.code,
          );
          const state = step && workflowStateLabels[step.state];
          return (
            <Surface
              key={project.id}
              as="div"
              variant="body"
              className="flex flex-wrap items-center gap-x-3 gap-y-2"
            >
              <div className="min-w-0 flex-1 basis-48">
                <Text as="p" textRole="body-main" className="break-words">
                  {project.name}
                </Text>
                <Text
                  as="p"
                  tone="muted"
                  textRole="body-small"
                  className="mt-1 break-words"
                >
                  {project.client}
                </Text>
              </div>
              <Surface as="div" tone="muted" textRole="body-small">
                <p>{step?.owner || project.workflowOwner || 'Unassigned'}</p>
                <p className="mt-1">
                  {state ? `${state.en} / ${state.zh}` : 'Pending / 待办'}
                </p>
              </Surface>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={label(
                  `Open task ${project.name} · ${entry.step.name || entry.step.nameZh}`,
                  `更新流程节点 ${project.name} · ${entry.step.nameZh || entry.step.name}`,
                )}
                onClick={() => onOpenTask(project, entry.step.code)}
              >
                <SquarePen /> {label('Edit task', '处理任务')}
              </Button>
            </Surface>
          );
        })
      ) : (
        <Surface as="p" variant="body" tone="muted" textRole="body-main">
          No pending tasks / 暂无待办
        </Surface>
      )}
    </Surface>
  );
}

/** Resolve stable pending project IDs without exposing held or completed portfolio entries. */
function pendingWorkflowProjects(
  entry: ReturnType<typeof buildWorkflowDistribution>['nodes'][number],
  projects: Project[],
) {
  return entry.pendingProjectIds
    .map((id) => projects.find((project) => project.id === id))
    .filter((project): project is Project => Boolean(project));
}
