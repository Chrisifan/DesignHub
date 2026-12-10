// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeProjectLibrary, openProjectLibrary } from './project-library-store';
import { listToolActivities, saveToolActivity } from './tool-activity-store';
import { recordToolOperation } from '../services/tool-activity';
import type { ToolActivity } from '../../features/delivery/tool-activity';

const entry: ToolActivity = { id: 'export-1', projectId: 'project-1', designId: 'image-1', title: '海报', tool: 'export-image', format: 'png', state: 'running', createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z' };

it('serializes concurrent updates and restores export records by project after reopening', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'formelier-tool-activity-'));
  let library = await initializeProjectLibrary(directory);
  try {
    await Promise.all([
      recordToolOperation(library, entry, async () => ({ path: '/Exports/poster.png' }), (result) => result.path),
      saveToolActivity(library, { ...entry, id: 'export-2', projectId: 'project-2', state: 'completed', path: '/Exports/second.png' }),
    ]);
    library.close(); library = await openProjectLibrary(directory);
    expect(await listToolActivities(library, 'project-1')).toEqual([expect.objectContaining({ id: 'export-1', state: 'completed', path: '/Exports/poster.png' })]);
    expect(await listToolActivities(library, 'project-2')).toHaveLength(1);
    const stored = JSON.parse(await readFile(join(directory, '.designhub/tool-activities.json'), 'utf8'));
    expect(stored).toHaveLength(2);
  } finally { library.close(); await rm(directory, { recursive: true, force: true }); }
});

it('records cancellation, failure and interruption without reporting a nonexistent result file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'formelier-tool-state-'));
  const library = await initializeProjectLibrary(directory);
  try {
    await recordToolOperation(library, entry, async () => null);
    await expect(recordToolOperation(library, { ...entry, id: 'failed' }, async () => { throw new Error('PSD_PLAN_INVALID'); })).rejects.toThrow('PSD_PLAN_INVALID');
    const records = await listToolActivities(library, 'project-1');
    expect(records.find((item) => item.id === entry.id)).toMatchObject({ state: 'cancelled' });
    expect(records.find((item) => item.id === 'failed')).toMatchObject({ state: 'failed', error: 'PSD_PLAN_INVALID' });
    expect(records.every((item) => item.path === undefined)).toBe(true);
    await writeFile(join(directory, '.designhub/tool-activities.json'), JSON.stringify([{ ...entry, id: 'interrupted' }]));
    expect((await listToolActivities(library, 'project-1')).find((item) => item.id === 'interrupted')).toMatchObject({ state: 'interrupted' });
  } finally { library.close(); await rm(directory, { recursive: true, force: true }); }
});
