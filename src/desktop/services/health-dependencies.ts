import { createRequire } from 'node:module';
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import type { HealthFinding } from '../../features/health/model';
import { createSharpCodec } from '../../features/delivery/node-codec';

/** Local probes only: no model requests, OCR downloads or export to user directories. */
export const inspectHealthDependencies = async (psdWorker: string): Promise<HealthFinding[]> => {
  const findings: HealthFinding[] = [];
  const check = async (id: string, code: string, probe: () => Promise<unknown>) => {
    try { await probe(); findings.push({ id, group: 'dependencies', code: `${code}_OK`, status: 'ok' }); }
    catch { findings.push({ id, group: 'dependencies', code: `${code}_UNAVAILABLE`, status: 'error' }); }
  };
  await check('dependency:images', 'IMAGE_CODEC', async () => {
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 4, background: '#ffffff' } }).png().toBuffer();
    const codec = createSharpCodec();
    await Promise.all(['png', 'jpeg', 'webp'].map((format) => codec.encode(bytes, { format: format as 'png', ...(format === 'jpeg' ? { background: '#ffffff' } : {}) })));
    await codec.toPdf(bytes);
  });
  await check('dependency:ocr', 'OCR_RESOURCES', async () => {
    const require = createRequire(typeof __filename === 'string' ? __filename : join(process.cwd(), 'package.json'));
    for (const name of ['tesseract.js', 'tesseract.js-core']) require.resolve(name);
    for (const code of ['eng', 'chi_sim']) {
      const root = dirname(require.resolve(`@tesseract.js-data/${code}/package.json`));
      const bytes = await readFile(join(root, '4.0.0', `${code}.traineddata.gz`));
      if (bytes.length < 1000 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error('OCR_DATA_INVALID');
    }
  });
  await check('dependency:psd', 'PSD_WORKER', () => access(psdWorker, constants.R_OK));
  findings.push({ id: 'dependency:export-grant', group: 'dependencies', code: 'EXPORT_DIRECTORY_SESSION_SCOPED', status: 'unverified' });
  return findings;
};
