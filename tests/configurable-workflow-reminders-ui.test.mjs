/** Render actual cost controls without a browser or database access. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const root = fileURLToPath(new URL('../', import.meta.url));
// Node strips .ts natively, but TSX needs a test-only transform. Resolve only
// application modules; leave dependency resolution and production builds alone.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const alias = specifier.startsWith('@/');
    const relative =
      specifier.startsWith('.') &&
      context.parentURL?.startsWith(pathToFileURL(root).href) &&
      !context.parentURL.includes('/node_modules/');
    if (alias || relative) {
      const base = alias
        ? path.join(root, specifier.slice(2))
        : fileURLToPath(new URL(specifier, context.parentURL));
      for (const extension of ['.ts', '.tsx']) {
        if (existsSync(base + extension))
          return nextResolve(pathToFileURL(base + extension).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (
      (!url.endsWith('.tsx') && !url.endsWith('/workspace-client.ts')) ||
      url.includes('/node_modules/')
    )
      return nextLoad(url, context);
    const source = ts.transpileModule(
      readFileSync(fileURLToPath(url), 'utf8'),
      {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText;
    return { format: 'module', source, shortCircuit: true };
  },
});

const {
  OverviewView,
  WorkflowDistributionNodes,
  openPendingWorkflowTasks,
  WorkflowPendingTaskList,
} = await import('../features/overview/overview-view.tsx');
const { buildWorkflowDistribution } =
  await import('../features/overview/workflow-distribution.ts');
const { todayProjects, todayFilters } =
  await import('../features/overview/today-projects.ts');
const { currentTodayTask } =
  await import('../features/overview/today-task-dialog.tsx');
const { workflowTaskRequest, WorkflowTaskFields } =
  await import('../features/projects/workflow-task-fields.tsx');
const { buildDailyDigest } = await import('../features/agent/digest-domain.ts');
const { AgentView } = await import('../features/agent/agent-view.tsx');
const { projects } = await import('../features/projects/demo-data.ts');
hooks.deregister();
const noop = () => {};
// Scope distribution assertions to the widget now that it precedes the portfolio.
const distributionMarkup = (html) => {
  const start = html.indexOf('aria-label="Project Workflow Distribution"');
  assert.ok(start >= 0);
  return html.slice(start, html.indexOf('</section>', start));
};
const step = (code, extra = {}) => ({
  code,
  no: '01',
  name: code,
  nameZh: `${code} 项`,
  owner: 'PM',
  state: 'in_progress',
  tone: 'blue',
  date: '',
  dateZh: '',
  detail: '',
  detailZh: '',
  input: '',
  inputZh: '',
  required: false,
  reminderEnabled: true,
  startedAt: '2000-01-01T00:00:00Z',
  dueAt: '2100-01-01T00:00:00Z',
  ...extra,
});
const p = () => ({
  ...projects[0],
  id: 'PARALLEL-UI',
  name: 'Parallel Delivery',
  workflowMode: 'project',
  workflowEngineVersion: 1,
  workflowVersion: 'V2',
  currentWorkflowStepCode: 'NORMAL',
  workflowSteps: [
    step('NORMAL'),
    step('URGENT', { dueAt: '2000-01-02T00:00:00Z' }),
    step('MUTED', { reminderEnabled: false }),
  ],
});
const props = (project) => ({
  projects: [project],
  reviews: [],
  setView: noop,
  setPanel: noop,
  onSelectProject: noop,
  onOpenCost: noop,
  onOpenQuote: noop,
  onTrackWorkflow: noop,
  onSaveTask: noop,
});

test('Today shows one queue row per project with parallel actions inside one current stage', () => {
  const project = p();
  for (const node of project.workflowSteps) node.parallelGroup = 'Review';
  const html = renderToStaticMarkup(
    React.createElement(OverviewView, props(project)),
  );
  assert.equal(
    (html.match(/data-follow-up-project="PARALLEL-UI"/g) || []).length,
    1,
  );
  assert.equal((html.match(/aria-current="step"/g) || []).length, 1);
  assert.match(html, /2 项待办/);
  assert.match(html, /第 1 \/ 1 阶段/);
  assert.match(html, /提醒已关闭/);
  assert.match(html, /待跟进项目[\s\S]*?<strong>1<\/strong>/);
  assert.match(html, /更新流程节点 Parallel Delivery · URGENT 项/);
  assert.match(html, /更新流程节点 Parallel Delivery · NORMAL 项/);
  assert.equal((html.match(/处理任务<\/button>/g) || []).length, 2);
  assert.match(html, /打开流程/);
  assert.doesNotMatch(html, /更新流程节点 Parallel Delivery · MUTED 项/);
});

test('Today edits the selected parallel node using fresh values, with no implicit completion', () => {
  const project = p();
  const task = { project, nodeCode: 'URGENT' };
  const workspace = {
    project: { id: project.id },
    workflowEngineVersion: 1,
    workflowVersion: 'V2',
    activeVersion: 'V1',
    currentWorkflowStepCode: 'NORMAL',
    processSteps: [
      step('NORMAL', { parallelGroup: 'Review' }),
      step('URGENT', {
        parallelGroup: 'Review',
        owner: 'New owner',
        required: true,
        requiredFields: ['Reference'],
        fieldValues: { Reference: 'Existing', Retired: 'Old' },
      }),
    ],
  };
  const before = structuredClone(workspace);
  const { step: selected, draft } = currentTodayTask(task, workspace);
  assert.equal(selected.code, 'URGENT');
  assert.equal(draft.owner, 'New owner');
  assert.equal(draft.confirmed, false);
  assert.deepEqual(draft.fields, { Reference: 'Existing' });
  draft.fields.Reference = '';
  draft.note = 'Waiting';
  const html = renderToStaticMarkup(
    React.createElement(WorkflowTaskFields, {
      step: selected,
      value: draft,
      onChange: noop,
      onAction: noop,
      label: (en, zh) => zh || en,
      dialogActions: React.createElement('span', null, '取消'),
    }),
  );
  const footer = html.slice(html.indexOf('data-slot="dialog-footer"'));
  assert.ok(
    html.indexOf('进度备注') < html.indexOf('data-slot="dialog-footer"'),
  );
  assert.match(footer, /取消.*保存进度.*disabled.*完成节点/);
  assert.doesNotMatch(footer.slice(0, footer.indexOf('保存进度')), /disabled/);
  assert.deepEqual(workflowTaskRequest(selected, draft, 'update'), {
    action: 'update',
    nodeCode: 'URGENT',
    note: 'Waiting',
    owner: 'New owner',
    followUpDate: '',
    fields: { Reference: '' },
  });
  draft.reason = '  Customer request  ';
  draft.followUpDate = '2027-01-04';
  const pause = workflowTaskRequest(selected, draft, 'pause');
  assert.equal(pause.reason, 'Customer request');
  assert.equal(pause.followUpDate, '2027-01-04');
  assert.equal(pause.confirmed, undefined);
  assert.deepEqual(workspace, before);
});

test('Today refuses removed, future, held, terminal or different-round tasks without redirecting to a peer', () => {
  const project = p();
  const task = { project, nodeCode: 'URGENT' };
  const workspace = {
    project: { id: project.id },
    workflowEngineVersion: 1,
    workflowVersion: 'V2',
    processSteps: [step('URGENT')],
  };
  for (const changes of [
    { project: { id: 'other' } },
    { workflowVersion: 'V3' },
    { workflowHold: { startedAt: '2026-11-01T00:00:00Z' } },
    { processSteps: [step('NORMAL')] },
    {
      processSteps: [step('NORMAL'), step('URGENT', { state: 'not_started' })],
    },
    { processSteps: [step('URGENT', { state: 'completed' })] },
    { processSteps: [step('URGENT', { state: 'skipped' })] },
    {
      processSteps: [
        step('URGENT'),
        step('DONE', { state: 'completed', finishesWorkflow: true }),
      ],
    },
  ])
    assert.equal(
      currentTodayTask(task, { ...workspace, ...changes }),
      undefined,
    );
  for (const state of ['not_started', 'paused', 'blocked', 'awaiting_review']) {
    assert.equal(
      currentTodayTask(task, {
        ...workspace,
        processSteps: [step('URGENT', { state })],
      }).step.state,
      state,
    );
  }
});

test('a paused current node can be resumed from All projects before the reminder date', () => {
  const project = {
    ...p(),
    workflowSteps: [
      step('NORMAL', { state: 'paused', followUpDate: '2100-01-01' }),
    ],
  };
  const render = (data) =>
    renderToStaticMarkup(
      React.createElement(OverviewView, {
        ...props(data),
        initialPreview: { filter: 'all', query: '', showDetails: false },
      }),
    );
  assert.match(render(project), /更新流程节点 NORMAL 项/);
  assert.doesNotMatch(
    render({ ...project, workflowHold: { startedAt: '2026-01-01T00:00:00Z' } }),
    /更新流程节点/,
  );
});

test('Today keeps the most urgent project first and previews only the selected project after a return', () => {
  const urgent = p();
  const ready = {
    ...p(),
    id: 'ready',
    name: 'Next project',
    workflowSteps: [
      step('PAST', { state: 'skipped' }),
      step('NEXT', { state: 'not_started', owner: 'Alice' }),
      step('LATER', { state: 'not_started' }),
    ],
  };
  const page = { ...props(ready), projects: [ready, urgent] };
  const render = (initialPreview) =>
    renderToStaticMarkup(
      React.createElement(OverviewView, { ...page, initialPreview }),
    );
  const first = render();
  assert.ok(
    first.indexOf('data-follow-up-project="PARALLEL-UI"') <
      first.indexOf('data-follow-up-project="ready"'),
  );
  assert.match(first, /更新流程节点 Parallel Delivery · URGENT 项/);
  assert.doesNotMatch(first, /更新流程节点 Next project/);
  const returned = render({
    projectId: ready.id,
    filter: 'ready',
    query: 'Next project',
  });
  assert.equal((returned.match(/data-follow-up-project=/g) || []).length, 1);
  assert.match(returned, /更新流程节点 Next project · NEXT 项/);
  assert.match(returned, /第 2 \/ 3 阶段/);
  assert.match(returned, /已跳过/);
  assert.match(returned, /Alice/);
  assert.match(returned, /data-workflow-step="LATER"/);
  assert.doesNotMatch(
    returned,
    /更新流程节点 Parallel Delivery|更新流程节点 Next project · LATER 项/,
  );
});

test('Today filters project groups without dropping parallel peers or turning inactive steps into reminders', () => {
  const active = p();
  active.workflowSteps[0].dueAt = '2026-12-29T14:00:00Z';
  const paused = {
    ...p(),
    id: 'paused',
    workflowSteps: [
      step('WAIT', { state: 'paused', followUpDate: '2027-01-10' }),
    ],
  };
  const held = {
    ...p(),
    id: 'held',
    workflowHold: { startedAt: '2026-12-28T12:00:00Z' },
  };
  const done = {
    ...p(),
    id: 'done',
    workflowSteps: [
      step('FINISH', { state: 'completed', finishesWorkflow: true }),
    ],
  };
  const portfolio = [paused, held, done, active];
  const before = structuredClone(portfolio);
  const digest = buildDailyDigest(
    portfolio.map((project) => ({ ...project, projectId: project.id })),
    [],
    undefined,
    '2026-12-29T05:00:00Z',
  );
  const rows = todayProjects(portfolio, digest.items);
  for (const filter of ['pending', 'urgent', 'today']) {
    assert.deepEqual(
      rows.filter(todayFilters[filter]).map((row) => row.project.id),
      [active.id],
    );
  }
  assert.equal(rows[0].lead.code, 'URGENT');
  assert.equal(rows[0].reminders.size, 2);
  assert.equal(rows.filter(todayFilters.ready).length, 0);
  assert.equal(rows.filter(todayFilters.all).length, 4);
  assert.equal(rows.find((row) => row.project === held).current.length, 3);
  assert.equal(rows.find((row) => row.project === done).completed, true);
  assert.deepEqual(portfolio, before);
});

test('Agent displays normal, immediate and urgent groups without resurrecting old cost exceptions', () => {
  const html = renderToStaticMarkup(React.createElement(AgentView, props(p())));
  for (const text of [
    '紧急处理',
    '马上处理',
    '普通跟进',
    'NORMAL 项',
    'URGENT 项',
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /MUTED 项|Cost Attention|Data Quality|未来三天/);
  const done = p();
  done.workflowSteps.push(
    step('DONE_CUSTOM', { finishesWorkflow: true, state: 'completed' }),
  );
  const completed = renderToStaticMarkup(
    React.createElement(OverviewView, props(done)),
  );
  assert.doesNotMatch(completed, /data-workflow-project-group=/);
  assert.match(completed, /当前没有需要跟进的事项/);
});

test('Today keeps an untimed next phase visible and does not expose future pending tasks', () => {
  const ready = p();
  ready.workflowSteps = [
    step('DONE', { state: 'completed' }),
    step('READY', { state: 'not_started', requiresConfirmedCost: true }),
    step('FUTURE', { state: 'not_started' }),
  ];
  const html = renderToStaticMarkup(
    React.createElement(OverviewView, props(ready)),
  );
  assert.match(html, /data-follow-up-project="PARALLEL-UI"/);
  assert.match(html, /更新流程节点 Parallel Delivery · READY 项/);
  assert.match(html, /待启动\/待登记，尚未开始计时/);
  assert.doesNotMatch(html, /更新流程节点 Parallel Delivery · FUTURE 项/);
  const distribution = distributionMarkup(html);
  assert.match(distribution, />1<\/span><span[^>]*>READY<\/span>/);
  assert.match(distribution, />0<\/span><span[^>]*>FUTURE<\/span>/);
});

test('Today distribution renders published node names/order and count filters use the same stable IDs', () => {
  const project = p();
  project.workflowSteps = [
    step('OLD_ID', { name: 'Old project label' }),
    step('REMOVED', { state: 'not_started' }),
  ];
  const definitions = [
    step('NEW_ID', { name: 'New published node', state: 'not_started' }),
    step('OLD_ID', {
      name: 'Renamed published node',
      parallelGroup: 'Professional checks',
    }),
  ];
  const html = renderToStaticMarkup(
    React.createElement(OverviewView, {
      ...props(project),
      workflowDefinitions: definitions,
      workflowDefinitionRevision: 9,
    }),
  );
  const section = distributionMarkup(html);
  assert.ok(
    section.indexOf('New published node') <
      section.indexOf('Renamed published node'),
  );
  assert.doesNotMatch(section, /Old project label|REMOVED/);
  assert.match(section, /Published workflow · Revision 9/);
  assert.match(section, /Parallel · Professional checks/);
  let selected;
  const tree = WorkflowDistributionNodes({
    entries: [
      {
        step: definitions[1],
        count: 1,
        pendingCount: 1,
        legacy: false,
        projectIds: [project.id],
        pendingProjectIds: [project.id],
      },
    ],
    onSelect: (code) => {
      selected = code;
    },
  });
  tree.props.children[0].props.onClick();
  assert.equal(selected, 'OLD_ID');
});

test('Today leads with pending tasks without counting completed or held projects as pending', () => {
  const active = {
    ...p(),
    id: 'active',
    name: 'Active project',
    workflowSteps: [step('WORK')],
  };
  const held = {
    ...active,
    id: 'held',
    name: 'Held project',
    workflowHold: { startedAt: '2026-09-01T00:00:00Z', reason: 'Waiting' },
  };
  const completed = {
    ...active,
    id: 'completed',
    name: 'Finished project',
    workflowSteps: [
      step('WORK', { state: 'completed' }),
      step('DONE', { state: 'completed', finishesWorkflow: true }),
    ],
  };
  const html = renderToStaticMarkup(
    React.createElement(OverviewView, {
      ...props(active),
      projects: [active, held, completed],
      workflowDefinitions: [step('WORK'), step('DONE')],
    }),
  );
  const distribution = distributionMarkup(html);
  assert.match(distribution, /WORK: 1 pending tasks/);
  assert.match(distribution, /DONE: 0 pending tasks/);
  assert.match(distribution, /1 Pending/);
  assert.ok(
    html.indexOf('Today follow-ups') <
      html.indexOf('Project Workflow Distribution'),
  );
  for (const name of ['Active project', 'Held project', 'Finished project'])
    assert.ok(html.includes(name));
  assert.equal((html.match(/data-follow-up-project=/g) || []).length, 1);
});

test('a distribution tile with one pending project opens that exact node without altering workflow data', () => {
  const active = { ...p(), id: 'active', workflowSteps: [step('WORK')] };
  const held = {
    ...active,
    id: 'held',
    workflowHold: { startedAt: '2026-09-01T00:00:00Z' },
  };
  const portfolio = [held, active];
  const original = structuredClone(portfolio);
  const entry = buildWorkflowDistribution(portfolio, [step('WORK')]).nodes[0];
  const opened = [];
  const chosen = [];
  const tree = WorkflowDistributionNodes({
    entries: [entry],
    onSelect: (code) => {
      assert.equal(code, 'WORK');
      openPendingWorkflowTasks(
        entry,
        portfolio,
        (project, nodeCode) => opened.push([project, nodeCode]),
        (nodeCode) => chosen.push(nodeCode),
      );
    },
  });
  tree.props.children[0].props.onClick();
  assert.deepEqual(opened, [[active, 'WORK']]);
  assert.deepEqual(chosen, []);
  assert.deepEqual(portfolio, original);
});

test('a shared pending node presents only its pending projects and opens the chosen project/node', () => {
  const first = {
    ...p(),
    id: 'first',
    name: 'First project',
    workflowSteps: [step('WORK', { owner: 'Alice', state: 'awaiting_review' })],
  };
  const second = {
    ...first,
    id: 'second',
    name: 'Second project',
    workflowSteps: [step('WORK', { owner: 'Bob' })],
  };
  const completed = {
    ...first,
    id: 'finished',
    name: 'Finished project',
    workflowSteps: [
      step('WORK', { state: 'completed', finishesWorkflow: true }),
    ],
  };
  const portfolio = [first, second, completed];
  const original = structuredClone(portfolio);
  const entry = buildWorkflowDistribution(portfolio, [step('WORK')]).nodes[0];
  const opened = [];
  const chosen = [];
  const onOpenTask = (project, nodeCode) => opened.push([project, nodeCode]);
  openPendingWorkflowTasks(entry, portfolio, onOpenTask, (nodeCode) =>
    chosen.push(nodeCode),
  );
  assert.deepEqual(chosen, ['WORK']);
  assert.deepEqual(opened, []);
  const list = WorkflowPendingTaskList({
    entry,
    projects: portfolio,
    onOpenTask,
  });
  const html = renderToStaticMarkup(list);
  for (const text of [
    'First project',
    'Second project',
    'Alice',
    'Bob',
    'Awaiting review',
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /Finished project/);
  const secondRow = list.props.children[1];
  secondRow.props.children[2].props.onClick();
  assert.deepEqual(opened, [[second, 'WORK']]);
  assert.deepEqual(portfolio, original);
});

test('empty pending nodes remain disabled and never navigate to historical or missing projects', () => {
  const completed = {
    ...p(),
    workflowSteps: [
      step('DONE', { state: 'completed', finishesWorkflow: true }),
    ],
  };
  const entry = buildWorkflowDistribution([completed], [step('DONE')]).nodes[0];
  const unexpected = () => assert.fail('An empty node must not navigate');
  const tree = WorkflowDistributionNodes({
    entries: [entry],
    onSelect: unexpected,
  });
  assert.equal(tree.props.children[0].props.disabled, true);
  openPendingWorkflowTasks(entry, [completed], unexpected, unexpected);
  openPendingWorkflowTasks(
    { ...entry, pendingProjectIds: ['removed-project'], pendingCount: 1 },
    [completed],
    unexpected,
    unexpected,
  );
});
