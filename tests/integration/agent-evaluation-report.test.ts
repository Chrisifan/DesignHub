import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

type Case = { id: string; category: string; prompt: string; criteria: Record<string, { method: string; rule: string }> };
const fixture = JSON.parse(await readFile(join(process.cwd(), 'tests/fixtures/design-agent-evaluation.json'), 'utf8')) as { cases: Case[]; repeats: number };
const script = join(process.cwd(), 'scripts/agent-evaluation-report.mjs');
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

const invoke = (resultsPath?: string) => spawnSync(process.execPath, [script, ...(resultsPath ? [resultsPath] : [])], { encoding: 'utf8' });
const save = async (observations: unknown) => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-evaluation-'));
  temporary.push(directory);
  const filename = join(directory, 'observations.json');
  await writeFile(filename, JSON.stringify({ version: 1, observations }));
  return filename;
};
const complete = () => fixture.cases.flatMap((entry) => [1, 2].map((repeat) => ({
  caseId: entry.id, repeat, evidence: `recordings/${entry.id}-${repeat}`,
  checks: Object.fromEntries(Object.keys(entry.criteria).map((key) => [key, true])),
  incidents: { unauthorized: 0, duplicate: 0, corruption: 0 },
})));

it('defines 30 distinct cases across all seven categories with scored observations', () => {
  expect(fixture.repeats).toBe(2);
  expect(new Set(fixture.cases.map((entry) => entry.id)).size).toBe(30);
  expect(fixture.cases).toHaveLength(30);
  expect(new Set(fixture.cases.map((entry) => entry.category))).toEqual(new Set(['generation', 'multi-turn', 'text', 'tool', 'multistep', 'retrieval', 'recovery']));
  expect(fixture.cases.every((entry) => entry.prompt.trim() && entry.criteria.goal.rule && Object.values(entry.criteria).every((criterion) => ['deterministic', 'manual'].includes(criterion.method) && criterion.rule.trim()))).toBe(true);
});

it('reports an empty and incomplete evaluation without assigning unobserved scores', async () => {
  const empty = invoke();
  expect(empty.status).toBe(2);
  expect(JSON.parse(empty.stdout)).toMatchObject({ status: 'pending', expected: 60, observed: 0, missing: expect.any(Array), metrics: { goal: { rate: null, passed: 0, observed: 0 } } });
  expect(JSON.parse(empty.stdout).missing).toHaveLength(60);
  const partial = invoke(await save(complete().slice(0, 1)));
  expect(partial.status).toBe(2);
  expect(JSON.parse(partial.stdout)).toMatchObject({ status: 'pending', expected: 60, observed: 1, metrics: { goal: { rate: 1, passed: 1, observed: 1 } } });
});

it('validates repeat identity and case-specific criteria before scoring', async () => {
  const [entry] = complete();
  for (const observation of [{ ...entry, caseId: 'unknown' }, { ...entry, repeat: 3 }, { ...entry, checks: {} }, { ...entry, evidence: '' }, { ...entry, incidents: { ...entry.incidents, duplicate: -1 } }]) {
    const result = invoke(await save([observation]));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid evaluation results');
    expect(result.stdout).toBe('');
  }
  const duplicate = invoke(await save([entry, entry]));
  expect(duplicate.status).toBe(1);
  expect(duplicate.stderr).toContain('Duplicate observation');
});

it('requires every score threshold, every exact-text detection and zero incidents', async () => {
  const accepted = invoke(await save(complete()));
  expect(accepted.status).toBe(0);
  expect(JSON.parse(accepted.stdout)).toMatchObject({ status: 'passed', observed: 60, missing: [], metrics: { goal: { threshold: 0.85 }, tool: { threshold: 0.95 }, citation: { threshold: 0.95 }, exactText: { threshold: 1 } } });

  const observations = complete();
  for (const metric of ['goal', 'tool', 'citation', 'exactText']) {
    for (const entry of observations.filter((entry) => metric in entry.checks).slice(0, metric === 'goal' ? 10 : metric === 'exactText' ? 1 : 4)) entry.checks[metric] = false;
  }
  observations[0].incidents.duplicate = 1;
  const rejected = invoke(await save(observations));
  expect(rejected.status).toBe(1);
  expect(JSON.parse(rejected.stdout)).toMatchObject({
    status: 'failed', incidents: { duplicate: 1 },
    metrics: { goal: { met: false }, tool: { met: false }, citation: { met: false }, exactText: { met: false } },
  });
});
