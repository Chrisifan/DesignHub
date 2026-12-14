import { useEffect, useRef, useState } from 'react';
import type { Locale } from '../../app/i18n';
import { SettingsHeading } from '../../app/studio/SettingsHeading';
import { Button, t } from '../../app/studio/ui';
import type { FeishuConnectionStatus, FeishuDesktopApi } from '../../platform/feishu-contracts';
import { getDesktopApi } from '../../platform/runtime';
import './feishu-connection-settings.css';

type Props = { locale: Locale; libraryId?: string; embedded?: boolean };
type Action = 'register' | 'browser' | 'connect' | 'disconnect' | 'forget';
type ActionResult = FeishuConnectionStatus | boolean | null;

const disconnected: FeishuConnectionStatus = { state: 'disconnected', enabled: false, bound: false };
const statusCopy = {
  disconnected: ['已断开', 'Disconnected'],
  registering: ['等待飞书授权', 'Waiting for Feishu authorization'],
  connecting: ['正在连接', 'Connecting'],
  connected: ['已连接', 'Connected'],
  error: ['连接异常', 'Connection error'],
} as const;
const errorCopy = {
  load: ['无法读取飞书连接状态。', 'Could not load Feishu connection status.'],
  register: ['无法开始飞书授权，请重试。', 'Could not start Feishu setup. Try again.'],
  browser: ['无法打开飞书授权网页，请重试。', 'Could not open Feishu setup in the browser. Try again.'],
  connect: ['无法连接飞书，请重试。', 'Could not connect to Feishu. Try again.'],
  disconnect: ['无法断开飞书，请重试。', 'Could not disconnect Feishu. Try again.'],
  forget: ['无法移除飞书连接，请重试。', 'Could not remove the Feishu connection. Try again.'],
  service: ['飞书连接失败，请重试。', 'Feishu connection failed. Try again.'],
} as const;

export const FeishuConnectionSettings = ({ locale, libraryId, embedded = false }: Props) => {
  const api: FeishuDesktopApi = getDesktopApi() as ReturnType<typeof getDesktopApi> & FeishuDesktopApi;
  const [status, setStatus] = useState<FeishuConnectionStatus | null>(null);
  const [problem, setProblem] = useState<Action | 'load' | null>(null);
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [retry, setRetry] = useState(0);
  const session = useRef(0);
  const revision = useRef(0);
  const actionPending = useRef(false);

  useEffect(() => {
    const { getFeishuStatus, onFeishuStatusChanged } = api;
    if (!getFeishuStatus) return;
    const current = ++session.current;
    actionPending.current = false;
    const requestedAt = revision.current;
    const isCurrent = () => session.current === current && revision.current === requestedAt;
    const updateStatus = (next: FeishuConnectionStatus) => {
      if (session.current !== current) return;
      revision.current++;
      setStatus(next);
      setProblem(null);
    };
    const stopListening = onFeishuStatusChanged?.(updateStatus);
    const readStatus = async () => {
      try {
        const next = await getFeishuStatus();
        if (!isCurrent()) return;
        if (next) updateStatus(next);
        else setProblem('load');
      } catch {
        if (isCurrent()) setProblem('load');
      }
    };
    void readStatus();
    return () => {
      session.current++;
      stopListening?.();
    };
  }, [api, retry]);

  useEffect(() => {
    const read = api.getFeishuStatus;
    if (!read || !status || !['registering', 'connecting'].includes(status.state)) return;
    let disposed = false;
    let pending = false;
    const current = session.current;
    const poll = async () => {
      if (pending) return;
      pending = true;
      const requestedAt = revision.current;
      try {
        const next = await read();
        if (next && !disposed && session.current === current && revision.current === requestedAt) {
          revision.current++;
          setStatus(next);
        }
      } catch { /* Main-process deadlines report actionable connection failures. */ }
      finally { pending = false; }
    };
    const timer = setInterval(() => { void poll(); }, 1000);
    return () => { disposed = true; clearInterval(timer); };
  }, [api, status?.state]);

  const runAction = async (action: Action, perform?: () => Promise<ActionResult>) => {
    if (!perform || actionPending.current) return;
    actionPending.current = true;
    setWorking(true);
    setProblem(null);
    const current = session.current;
    const requestedAt = revision.current;
    try {
      const result = await perform();
      if (session.current !== current) return;
      if (!result) {
        setProblem(action);
        return;
      }
      if (typeof result === 'object' && revision.current === requestedAt) { revision.current++; setStatus(result); }
      if (action === 'forget') setConfirming(false);
    } catch {
      if (session.current === current) setProblem(action);
    } finally {
      if (session.current === current) {
        actionPending.current = false;
        setWorking(false);
      }
    }
  };

  const forget = async () => (await api.forgetFeishu?.()) ? disconnected : false;
  const title = t(locale, '飞书连接', 'Feishu connection');
  const registering = status?.state === 'registering';
  const saved = Boolean(status?.appId);
  const active = status?.state === 'connected' || status?.state === 'connecting';
  const pairingCode = status?.state === 'connected' && !status.bound ? status.pairingCode : undefined;
  const error = problem ?? (status?.state === 'error' ? 'service' : null);
  const copyIndex = locale === 'zh-CN' ? 0 : 1;
  const preparing = registering && !status?.registrationUrl;
  const connectionLabel = preparing ? t(locale, '正在准备飞书授权。', 'Preparing Feishu setup.')
    : status?.state === 'disconnected' && !saved ? t(locale, '未链接', 'Not connected')
      : status ? statusCopy[status.state][copyIndex] : null;
  const pairingLabel = saved
    ? status?.bound ? t(locale, '已绑定', 'Paired') : t(locale, '未绑定', 'Not paired')
    : null;
  const statusText = connectionLabel
    ? [connectionLabel, pairingLabel].filter(Boolean).join(' · ')
    : t(locale, '正在读取状态…', 'Loading connection status…');
  const canDisconnect = registering || active || Boolean(status?.enabled);
  const registrationFailed = status?.state === 'error' && ['FEISHU_REGISTRATION_TIMEOUT', 'FEISHU_REGISTRATION_EXPIRED', 'FEISHU_REGISTRATION_FAILED'].includes(status.errorCode ?? '');
  const serviceError = status?.errorCode === 'FEISHU_REGISTRATION_TIMEOUT' ? t(locale, '获取二维码超时，请检查网络后重试。', 'The setup QR code timed out. Check your connection and retry.')
    : status?.errorCode === 'FEISHU_REGISTRATION_EXPIRED' ? t(locale, '授权二维码已过期，请重试获取。', 'The authorization code expired. Retry to get a new one.')
      : errorCopy.service[copyIndex];

  return (
    <section className={embedded ? 'settings-section feishu-connection feishu-connection--embedded' : 'settings-section feishu-connection'} aria-label={title}>
      {!embedded && <SettingsHeading locale={locale} icon="message-square" title={title}>
        {t(locale, '通过飞书机器人私聊使用本机的设计助手。', 'Use your local design agent from a Feishu bot direct message.')}
      </SettingsHeading>}
      <div className="provider-profile-section feishu-connection__body">
        <div className="feishu-connection__stage" data-testid="feishu-connection-stage" aria-busy={preparing || status?.state === 'connecting'}>
          {(preparing || status?.state === 'connecting' || !status && !problem) && <span className="feishu-connection__pending" aria-hidden="true" />}
          <output className="feishu-connection__status">
            {!api.getFeishuStatus
              ? t(locale, '请在 Formelier 桌面应用中连接飞书。', 'Connect Feishu from the Formelier desktop app.')
              : problem === 'load' ? t(locale, '状态不可用', 'Status unavailable') : statusText}
          </output>
          {registering && status?.registrationUrl && (
            <div className="feishu-connection__signup">
              {status.qrDataUrl && <img src={status.qrDataUrl} alt={t(locale, '飞书连接二维码', 'Feishu setup QR code')} width={160} height={160} />}
              <p>{status.qrDataUrl
                ? t(locale, '用飞书扫描二维码并完成授权。', 'Scan the QR code with Feishu and complete authorization.')
                : t(locale, '在浏览器中打开飞书并完成授权。', 'Open Feishu in your browser to complete authorization.')}</p>
              {api.openFeishuRegistration && <Button variant="secondary" icon="external-link" disabled={working} onClick={() => void runAction('browser', api.openFeishuRegistration)}>
                {t(locale, '在浏览器中打开', 'Open in browser')}
              </Button>}
            </div>
          )}
          {pairingCode && <div className="feishu-connection__instructions">
            <p>{t(locale, '在飞书中向机器人私聊发送以下命令以绑定你的账号。', 'Send this command in a direct message to your Feishu bot to pair your account.')}</p>
            <code className="feishu-connection__command">绑定 {pairingCode}</code>
          </div>}
          {status?.state === 'connected' && status.bound && !libraryId && <p className="feishu-connection__context-note">{t(locale, '打开本地项目库后即可发送设计需求。', 'Open a local project library to send design requests.')}</p>}
          {error && <p className="feishu-connection__error" role="alert">{error === 'service' ? serviceError : errorCopy[error][copyIndex]}</p>}
        </div>
        <footer className="feishu-connection__footer">
          {saved && confirming ? (
            <div className="feishu-connection__instructions">
              <p>{t(locale, '移除飞书连接会解除账号绑定。项目仍保留在项目库中。', 'Removing the Feishu connection clears account pairing. Your projects stay in your library.')}</p>
              <div className="feishu-connection__actions">
                <Button variant="secondary" disabled={working} onClick={() => setConfirming(false)}>{t(locale, '取消', 'Cancel')}</Button>
                <Button variant="primary" disabled={working} onClick={() => void runAction('forget', forget)}>
                  {t(locale, '移除飞书连接', 'Remove Feishu connection')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="feishu-connection__actions">
              {saved && api.forgetFeishu && (
                <Button className="feishu-connection__remove" variant="secondary" disabled={working} onClick={() => setConfirming(true)}>
                  {t(locale, '移除连接', 'Remove connection')}
                </Button>
              )}
              {canDisconnect && api.disconnectFeishu && (
                <Button variant="secondary" disabled={working} onClick={() => void runAction('disconnect', api.disconnectFeishu)}>
                  {registering ? t(locale, '取消设置', 'Cancel setup') : t(locale, '断开连接', 'Disconnect')}
                </Button>
              )}
              {problem === 'load' && (
                <Button variant="primary" onClick={() => { setProblem(null); setRetry((value) => value + 1); }}>
                  {t(locale, '重试', 'Retry')}
                </Button>
              )}
              {status && (!saved || registrationFailed) && !registering && !active && api.startFeishuRegistration && (
                <Button variant="primary" disabled={working} onClick={() => void runAction('register', api.startFeishuRegistration)}>
                  {status.state === 'error' ? t(locale, '重试', 'Retry') : t(locale, '设置飞书', 'Set up Feishu')}
                </Button>
              )}
              {saved && !registrationFailed && !active && !registering && api.connectFeishu && (
                <Button variant="primary" disabled={working} onClick={() => void runAction('connect', api.connectFeishu)}>
                  {t(locale, '重新连接', 'Reconnect')}
                </Button>
              )}
            </div>
          )}

        </footer>
      </div>
    </section>
  );
};
