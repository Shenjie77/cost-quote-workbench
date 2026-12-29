import {
  groupDigestItemsByProject,
  isDigestProjectCompleted,
  type DigestItem,
} from '../agent/digest-domain.ts';
import type { Project } from '../projects/types.ts';
import { projectWorkflowSteps } from '../projects/workflow-domain.ts';
import { workflowPhaseGroups } from '../projects/workflow-engine.ts';
import { currentProjectWorkflowNodeCodes } from './workflow-distribution.ts';

/** The digest determines attention and order. Recorded steps determine position,
 * even when a node has no reminder or the project is on hold. */
export function todayProjects(projects: Project[], items: DigestItem[]) {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const groups = groupDigestItemsByProject(items);
  const rows: TodayProject[] = [];
  for (const group of groups) {
    const project = byId.get(group.projectId);
    if (!project) continue;
    rows.push(projectRow(project, group.items));
    byId.delete(project.id);
  }
  for (const project of byId.values()) rows.push(projectRow(project, []));
  return rows;
}

function projectRow(project: Project, items: DigestItem[]) {
  const completed = isDigestProjectCompleted({
    ...project,
    projectId: project.id,
  });
  const steps = projectWorkflowSteps(project);
  const currentCodes = new Set(currentProjectWorkflowNodeCodes(project));
  const current = steps.filter((step) => currentCodes.has(step.code));
  const phases = workflowPhaseGroups(steps);
  // Legacy project reminders predate node IDs. Keep cost/review items separate.
  const reminders = new Map<string, DigestItem>();
  const otherItems = items.filter((item) => {
    const code =
      item.workflowNodeId ||
      (item.action === 'project' && project.currentWorkflowStepCode);
    if (!code || !current.some((step) => step.code === code)) return true;
    reminders.set(code, item);
    return false;
  });
  const lead =
    current.find((step) => step.code === items[0]?.workflowNodeId) ||
    current[0];
  const activePhase = phases.findIndex((phase) => phase.steps.includes(lead));
  return {
    project,
    items,
    completed,
    current,
    phases,
    activePhase,
    reminders,
    otherItems,
    lead,
  };
}

export type TodayProject = ReturnType<typeof projectRow>;

export const todayFilters = {
  pending: (row: TodayProject) => row.items.length > 0,
  urgent: (row: TodayProject) => row.items[0]?.severity === 'red',
  today: (row: TodayProject) =>
    row.items.some((item) => item.urgency === 'immediate'),
  ready: (row: TodayProject) =>
    row.current.some(
      (step) => step.state === 'not_started' && row.reminders.has(step.code),
    ),
  all: () => true,
};
