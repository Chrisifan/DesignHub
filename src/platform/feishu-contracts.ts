export type FeishuConnectionStatus = {
  state: 'disconnected' | 'registering' | 'connecting' | 'connected' | 'error';
  enabled: boolean;
  appId?: string;
  bound: boolean;
  pairingCode?: string;
  registrationUrl?: string;
  qrDataUrl?: string;
  errorCode?: string;
};

export type FeishuDesktopApi = {
  getFeishuStatus?: () => Promise<FeishuConnectionStatus | null>;
  startFeishuRegistration?: () => Promise<FeishuConnectionStatus | null>;
  openFeishuRegistration?: () => Promise<boolean>;
  connectFeishu?: () => Promise<FeishuConnectionStatus | null>;
  disconnectFeishu?: () => Promise<FeishuConnectionStatus | null>;
  forgetFeishu?: () => Promise<boolean>;
  onFeishuStatusChanged?: (listener: (status: FeishuConnectionStatus) => void) => () => void;
};
