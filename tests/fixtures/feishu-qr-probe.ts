import { app, nativeImage } from 'electron';
import { registrationQrDataUrl } from '../../src/desktop/services/feishu-sdk';

void app.whenReady().then(async () => {
  try {
    const data = await registrationQrDataUrl('https://open.feishu.cn/page/launcher?user_code=TEST-ONLY');
    const png = nativeImage.createFromDataURL(data);
    console.log(JSON.stringify({ png: data.startsWith('data:image/png;base64,'), ...png.getSize() }));
    app.exit(png.isEmpty() ? 1 : 0);
  } catch {
    console.error('FEISHU_QR_PROBE_FAILED');
    app.exit(1);
  }
});
