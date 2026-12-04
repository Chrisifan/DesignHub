// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Blob as NodeBlob } from 'node:buffer';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { initializeProjectLibrary } from '../../src/desktop/storage/project-library-store';
import { loadProviderImageCompressionThresholdMb, saveWorkspaceSettings } from '../../src/desktop/storage/settings-store';
import { prepareProviderImageEdit } from '../../src/desktop/services/task-service-factory';

it('uses the saved threshold for subsequent image preparations without restarting the library', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-image-settings-'));
  const handle = await initializeProjectLibrary(root);
  try {
    const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#334455' } }).jpeg().toBuffer();
    const bytes = new Uint8Array(3 * 1024 * 1024); bytes.set(jpeg);
    const input = { projectId: 'project', connectionId: 'provider', prompt: 'Edit', image: new NodeBlob([bytes], { type: 'image/jpeg' }) as unknown as Blob };
    const initial = await prepareProviderImageEdit(input, await loadProviderImageCompressionThresholdMb(handle));
    expect(initial.image.size).toBe(bytes.byteLength);
    await saveWorkspaceSettings(handle, handle.library.libraryId, {
      formatVersion: 1, backup: { destinationParentDirectory: null, schedule: 'manual', lastRunAt: null, lastArtifactPath: null }, providerImageCompressionThresholdMb: 2,
    });
    const next = await prepareProviderImageEdit(input, await loadProviderImageCompressionThresholdMb(handle));
    expect(next.image.size).toBeLessThan(bytes.byteLength);
    expect(await sharp(Buffer.from(await next.image.arrayBuffer())).metadata()).toMatchObject({ width: 32, height: 32 });
  } finally { handle.close(); await rm(root, { recursive: true, force: true }); }
});
