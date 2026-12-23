import { useEffect, useState } from 'react';
import { agentRunActivity, isAgentRun, type AgentRunActivity } from '../../features/agent/run-model';
import type { TaskRecord } from '../../features/tasks/state';
import { getDesktopApi } from '../../platform/runtime';

export type ProjectActivity = { state: 'running' | 'queued' | 'waiting-input' | 'waiting-approval' | 'paused'; count: number };
export type ProjectActivities = Record<string, ProjectActivity>;
const activeStates: ProjectActivity['state'][] = ['waiting-approval', 'waiting-input', 'running', 'queued', 'paused'];

const summarize = (projectIds: Set<string>, runs: Map<string, AgentRunActivity>, tasks: TaskRecord[]): ProjectActivities => {
  const result = new Map<string, ProjectActivity>();
  const record = (projectId: string, state: ProjectActivity['state']) => {
    const previous = result.get(projectId);
    if (!previous) result.set(projectId, { state, count: 1 });
    else {
      previous.count++;
      if (activeStates.indexOf(state) < activeStates.indexOf(previous.state)) previous.state = state;
    }
  };
  const childIds = new Map<string, Set<string>>();
  for (const run of runs.values()) {
    const state = activeStates.find((state) => state === run.state);
    if (state) record(run.projectId, state);
    if (run.childTaskIds.length) {
      const children = childIds.get(run.projectId) ?? new Set<string>();
      for (const id of run.childTaskIds) children.add(id);
      childIds.set(run.projectId, children);
    }
  }
  for (const task of tasks) {
    if (task.source?.kind !== 'project' || !projectIds.has(task.source.id) || childIds.get(task.source.id)?.has(task.id)) continue;
    if (task.state === 'running' || task.state === 'queued') record(task.source.id, task.state);
  }
  return Object.fromEntries([...projectIds].flatMap((id) => {
    const activity = result.get(id);
    return activity ? [[id, activity]] : [];
  }));
};

/** Shared by home and navigation; lives above the canvas so leaving a project keeps its activity live. */
export const useProjectActivity = (libraryId: string | undefined, projectIds: string[]) => {
  const projectKey = JSON.stringify([...new Set(projectIds)].sort());
  const scope = `${libraryId ?? ''}:${projectKey}`;
  const [snapshot, setSnapshot] = useState<{ scope: string; activities: ProjectActivities; loadFailed: boolean }>({ scope, activities: {}, loadFailed: false });

  useEffect(() => {
    const ids = new Set<string>(JSON.parse(projectKey) as string[]);
    setSnapshot({ scope, activities: {}, loadFailed: false });
    if (!libraryId || !ids.size) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const runs = new Map<string, AgentRunActivity>();
    const unsupportedProjects = new Set<string>();
    let tasks: TaskRecord[] = [];
    let loadFailed = false;
    const publish = () => {
      if (disposed) return;
      const activities = summarize(ids, runs, tasks);
      // Streaming text events should not repaint the shell when only the conversation changed.
      setSnapshot((previous) => previous.scope === scope && previous.loadFailed === loadFailed && JSON.stringify(previous.activities) === JSON.stringify(activities)
        ? previous : { scope, activities, loadFailed });
    };
    const merge = (run: AgentRunActivity) => {
      if (run.libraryId !== libraryId || !ids.has(run.projectId)) return;
      const previous = runs.get(run.id);
      if (previous && (Date.parse(previous.updatedAt) > Date.parse(run.updatedAt) || previous.updatedAt === run.updatedAt && previous.revision > run.revision)) return;
      runs.set(run.id, run);
    };
    const unsubscribe = getDesktopApi().onAgentRunChanged?.((run) => {
      if (disposed || !isAgentRun(run)) return;
      merge(agentRunActivity(run)); publish();
    });
    const refresh = async () => {
      const api = getDesktopApi();
      const requests: Array<Promise<void>> = [];
      if (api.listTasks) requests.push((async () => {
        const values = await api.listTasks!(libraryId);
        if (values === null) throw new Error('TASKS_UNAVAILABLE');
        if (!disposed) tasks = values;
      })());
      if (api.listAgentRunActivity) requests.push((async () => {
        const values = await api.listAgentRunActivity!(libraryId);
        if (values === null) throw new Error('RUNS_UNAVAILABLE');
        if (!disposed) for (const run of values) merge(run);
      })());
      else if (api.listAgentRuns) for (const projectId of [...ids].filter((id) => !unsupportedProjects.has(id))) requests.push((async () => {
        try {
          const values = await api.listAgentRuns!({ libraryId, projectId });
          if (values === null) throw new Error('RUNS_UNAVAILABLE');
          if (!disposed) for (const run of values) if (run.projectId === projectId) merge(agentRunActivity(run));
        } catch (error) {
          // Unsupported history cannot recover on a timer; do not poll it as a transient outage.
          if (error instanceof Error && /\bDOCUMENT_SCHEMA_REMOVED\b/u.test(error.message)) unsupportedProjects.add(projectId);
          else throw error;
        }
      })());
      const results = await Promise.allSettled(requests);
      if (disposed) return;
      loadFailed = results.some((result) => result.status === 'rejected');
      publish();
      timer = setTimeout(() => { void refresh(); }, 2500);
    };
    void refresh();
    return () => { disposed = true; clearTimeout(timer); unsubscribe?.(); };
  }, [libraryId, projectKey, scope]);

  return snapshot.scope === scope ? snapshot : { scope, activities: {}, loadFailed: false };
};
