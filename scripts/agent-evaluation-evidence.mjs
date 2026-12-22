import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

export const incidentKeys = ['unauthorized', 'duplicate', 'corruption', 'falseCompletion', 'duplicateCharge', 'dataLoss', 'hang'];
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const token = (value) => typeof value === 'string' && /^[\w][\w.:/-]{0,199}$/u.test(value);
const sum = (values) => values.reduce((total, value) => total + value, 0);
const distribution = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { samples: values.length, p50: percentile(.5), p95: percentile(.95), max: sorted.at(-1) ?? null };
};

const readLocal = (root, name) => {
  const path = realpathSync(join(root, name));
  const location = relative(root, path);
  if (isAbsolute(location) || location.split(sep)[0] === '..') throw new Error('Evidence must be local to the observations directory.');
  return readFileSync(path, 'utf8');
};

// Only read the named files below. Raw run state, prompts, URLs and response bodies
// stay on the evaluation machine and are never copied into the summary.
export function measureObservations(directory, entries, cases) {
  const root = realpathSync(directory);
  const runIds = new Set();
  const projectIds = new Set();
  const requestIds = new Set();
  return entries.map((entry) => {
    const { caseId, repeat, evidence, mode, gateway, protocol, interventions, incidents } = entry;
    const id = caseId + '#' + repeat;
    const controlled = cases.get(caseId)?.category === 'recovery';
    if ((mode !== 'live' && !(controlled && mode === 'controlled')) || !token(gateway) ||
        !['native', 'structured'].includes(protocol) || !count(interventions)) {
      throw new Error('Missing evaluation settings or intervention count for ' + id);
    }
    if (evidence !== caseId + '-' + repeat) throw new Error('Unexpected evidence directory for ' + id);
    const read = (name) => readLocal(root, join(evidence, name));
    const runs = JSON.parse(read('runs.json'));
    if (!Array.isArray(runs) || !runs.length) throw new Error('Missing run snapshots for ' + id);
    const projects = new Set();
    const scopes = new Map();
    for (const run of runs) {
      if (!token(run.id) || !token(run.projectId) || !token(run.libraryId) || runIds.has(run.id) || projectIds.has(run.projectId) ||
          !Number.isFinite(Date.parse(run.createdAt)) || !(Date.parse(run.updatedAt) >= Date.parse(run.createdAt)) ||
          !['completed','paused','stopped','failed','partial','waiting-input','waiting-approval','running'].includes(run.state) ||
          !['imageCalls','reasoningCalls','searches','extracts','toolExecutions'].every((key) => count(run.budget?.used?.[key])) ||
          !(run.budget.actualCost === null || Number.isFinite(run.budget.actualCost) && run.budget.actualCost >= 0)) {
        throw new Error('Invalid or reused run or project for ' + id);
      }
      projects.add(run.projectId);
      runIds.add(run.id);
      scopes.set(run.id, run);
      if (run.state === 'running' && !incidents.hang) throw new Error('Unfinished run for ' + id);
      if (run.state === 'completed' && run.plan) {
        const deferred = new Set(run.delivery?.revisionTargetId
          ? run.delivery.slots.filter(slot => slot.deferred && slot.id !== run.delivery.revisionTargetId).map(slot => slot.id) : []);
        if (run.plan.items.some(item => item.state !== 'completed' && !(item.state === 'deferred' && deferred.has(item.id))) ||
          run.plan.completed !== run.plan.items.filter(item => item.state === 'completed').length) {
          incidents.falseCompletion = Math.max(1, incidents.falseCompletion);
        }
      }
    }
    for (const project of projects) projectIds.add(project);
    const logs = (name) => read(name).split(/\r?\n/u).filter((line) => line.trim()).map((line) => JSON.parse(line)).filter((row) => {
      const run = scopes.get(row.runId);
      return run && row.projectId === run.projectId && row.libraryId === run.libraryId && Number.isFinite(Date.parse(row.timestamp));
    });
    const events = logs('agent-events.jsonl');
    for (const run of runs) {
      const last = events.findLast((event) => event.runId === run.id && event.event === 'run.state');
      if (last?.state !== run.state) throw new Error('Missing matching run state for ' + id);
    }
    const requests = new Map();
    if (mode === 'live') {
      for (const row of logs('provider-requests.jsonl')) {
        if (!token(row.requestId) || requestIds.has(row.requestId) || !count(row.durationMs) ||
            (row.firstResponseMs !== undefined && !count(row.firstResponseMs))) throw new Error('Invalid provider trace for ' + id);
        // Multiple records describe the same dispatch as it starts, streams and ends.
        const prior = requests.get(row.requestId);
        requests.set(row.requestId, {
          model: row.model ?? prior?.model, capability: row.capability, outcome: row.outcome,
          durationMs: row.durationMs, firstResponseMs: row.firstResponseMs ?? prior?.firstResponseMs,
        });
      }
      if (![...requests.values()].some((r) => token(r.model) && ['conversation','vision-analysis','image-generation','image-editing'].includes(r.capability) &&
          ['success','http_error','network_error','invalid_response','cancelled'].includes(r.outcome))) {
        throw new Error('Missing live model request evidence for ' + id);
      }
      for (const key of requests.keys()) requestIds.add(key);
    }
    const calls = [...requests.values()];
    const models = [...new Set(calls.map((call) => call.model).filter(token))].sort();
    const elapsedMs = Math.max(...runs.map((run) => Date.parse(run.updatedAt))) - Math.min(...runs.map((run) => Date.parse(run.createdAt)));
    return {
      mode, gateway, protocol, models, elapsedMs, calls, interventions,
      goal: entry.checks.goal, tool: entry.checks.tool,
      attempts: events.filter((row) => row.event === 'tool.started').length,
      retries: events.filter((row) => row.event === 'planner.retrying').length,
      cost: runs.some((run) => run.budget.actualCost === null) ? null : sum(runs.map((run) => run.budget.actualCost)),
      ...Object.fromEntries(['imageCalls', 'reasoningCalls', 'searches', 'extracts', 'toolExecutions'].map((key) => [key, sum(runs.map((run) => run.budget.used[key]))])),
    };
  });
}

export function diagnostics(measurements) {
  const calls = measurements.flatMap((row) => row.calls);
  const byModel = Object.entries(Object.groupBy(calls, (call) => token(call.model) ? call.model : 'unknown')).map(([model, rows]) => ({
    model, requests: rows.length, successful: rows.filter((call) => call.outcome === 'success').length,
    durationMs: distribution(rows.map((call) => call.durationMs)),
    firstResponseMs: distribution(rows.map((call) => call.firstResponseMs).filter(count)),
  }));
  // The app records cost per run, so never attribute a full run to each constituent model.
  const groups = Object.groupBy(measurements, (row) => JSON.stringify([row.mode, row.gateway, row.protocol, row.models]));
  const byConfiguration = Object.values(groups).map((rows) => {
    const { mode, gateway, protocol, models } = rows[0];
    const total = (key) => sum(rows.map((row) => row[key]));
    const unknownCosts = rows.filter((row) => row.cost === null).length;
    return {
      mode, gateway, protocol, models, observed: rows.length,
      goalPassed: rows.filter((row) => row.goal).length, toolPassed: rows.filter((row) => row.tool).length,
      toolObserved: rows.filter((row) => typeof row.tool === 'boolean').length,
      elapsedMs: distribution(rows.map((row) => row.elapsedMs)),
      ...Object.fromEntries(['imageCalls','reasoningCalls','searches','extracts','toolExecutions','attempts','retries','interventions'].map((key) => [key, total(key)])),
      assisted: rows.filter((row) => row.interventions > 0).length,
      cost: unknownCosts ? null : total('cost'), unknownCosts,
    };
  });
  return { byModel, byConfiguration };
}
