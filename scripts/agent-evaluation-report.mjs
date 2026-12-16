import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { diagnostics, incidentKeys, measureObservations } from './agent-evaluation-evidence.mjs';

const fixturePath = new URL('../tests/fixtures/design-agent-evaluation.json', import.meta.url);
const base = JSON.parse(readFileSync(fixturePath, 'utf8'));
const extensions = JSON.parse(readFileSync(new URL('../tests/fixtures/design-agent-evaluation-extensions.json', import.meta.url), 'utf8'));
export const suites = { base, extensions };
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => record(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const count = (value) => Number.isSafeInteger(value) && value >= 0;

const summarize = (fixture, results, keys = ['unauthorized', 'duplicate', 'corruption']) => {
  if (!record(results) || results.version !== 1 || !Array.isArray(results.observations)) {
    throw new Error('Expected a version 1 observations array.');
  }

  const available = new Map(fixture.cases.map((entry) => [entry.id, entry]));
  const observed = new Map();
  const scores = Object.fromEntries(Object.keys(fixture.thresholds).map((key) => [key, { passed: 0, observed: 0 }]));
  const incidents = Object.fromEntries(keys.map((key) => [key, 0]));
  for (const entry of results.observations) {
    const testCase = available.get(entry?.caseId);
    if (!testCase || !Number.isInteger(entry.repeat) || entry.repeat < 1 || entry.repeat > fixture.repeats) {
      throw new Error('Observation must identify a known case and valid repeat.');
    }
    const id = `${entry.caseId}#${entry.repeat}`;
    if (observed.has(id)) throw new Error(`Duplicate observation for ${id}.`);
    if (typeof entry.evidence !== 'string' || !entry.evidence.trim()) throw new Error(`Missing observation evidence for ${id}.`);
    const criteria = Object.keys(testCase.criteria);
    if (!exactKeys(entry.checks, criteria) || !criteria.every((key) => typeof entry.checks[key] === 'boolean')) {
      throw new Error(`Expected boolean checks for ${criteria.join(', ')} in ${id}.`);
    }
    if (!exactKeys(entry.incidents, keys) || !keys.every((key) => count(entry.incidents[key]) && count(incidents[key] + entry.incidents[key]))) {
      throw new Error(`Expected nonnegative incident counts for ${id}.`);
    }

    observed.set(id, entry);
    for (const key of criteria) {
      scores[key].observed++;
      if (entry.checks[key]) scores[key].passed++;
    }
    for (const key of keys) incidents[key] += entry.incidents[key];
  }

  const missing = fixture.cases.flatMap(({ id: caseId }) => Array.from({ length: fixture.repeats }, (_, index) => ({ caseId, repeat: index + 1 })))
    .filter(({ caseId, repeat }) => !observed.has(`${caseId}#${repeat}`));
  const complete = missing.length === 0;
  const metrics = Object.fromEntries(Object.entries(scores).map(([key, score]) => {
    const threshold = fixture.thresholds[key];
    const rate = score.observed > 0 ? score.passed / score.observed : null;
    return [key, { ...score, rate, threshold, met: complete ? rate !== null && rate >= threshold : null }];
  }));
  const passed = Object.values(metrics).every((metric) => metric.met) && Object.values(incidents).every((value) => value === 0);
  return { status: complete ? passed ? 'passed' : 'failed' : 'pending', expected: fixture.cases.length * fixture.repeats, observed: observed.size, missing, metrics, incidents };
};

export const evaluate = (resultsPath, release = false) => {
  const results = resultsPath === undefined ? { version: release ? 2 : 1, observations: [] } : JSON.parse(readFileSync(resultsPath, 'utf8'));
  if (results?.version === 1 && !release) return summarize(base, results);
  if (results?.version !== 2 || !Array.isArray(results.observations)) throw new Error('Release requires version 2 observations.');
  const cases = new Map([...base.cases, ...extensions.cases].map((entry) => [entry.id, entry]));
  if (results.observations.some((row) => !cases.has(row?.caseId))) throw new Error('Unknown case.');
  const groups = {};
  const entries = results.observations;
  for (const [name, suite] of Object.entries(suites)) {
    const observations = entries.filter((row) => suite.cases.some((entry) => entry.id === row.caseId));
    groups[name] = summarize(suite, { version: 1, observations }, incidentKeys);
  }
  const measurements = measureObservations(dirname(resultsPath ?? './observations.json'), entries, cases);
  const incidents = Object.fromEntries(incidentKeys.map((key) => [key, entries.reduce((total, entry) => total + entry.incidents[key], 0)]));
  const failed = Object.values(incidents).some(Boolean) || Object.values(groups).some((group) => group.status === 'failed');
  const pending = Object.values(groups).some((group) => group.status === 'pending');
  return { status: failed ? 'failed' : pending ? 'pending' : 'passed', ...groups, incidents, diagnostics: diagnostics(measurements) };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) try {
  const args = process.argv.slice(2);
  const release = args[0] === '--release';
  if (release) args.shift();
  if (args.length > 1) throw new Error('Usage: node scripts/agent-evaluation-report.mjs [--release] [observations.json]');
  const report = evaluate(args[0], release);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = { passed: 0, failed: 1, pending: 2 }[report.status];
} catch (error) {
  process.stderr.write(`Invalid evaluation results: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
