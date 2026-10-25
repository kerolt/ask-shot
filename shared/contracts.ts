export interface NetworkAddress {
  name: string;
  address: string;
}

export interface DisplayInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface CapturedImage {
  image: string;
  width: number;
  height: number;
  displayId: string;
}

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number;
}

export type PublicDevice = DeviceInfo;

export interface PairingInfo {
  token: string;
  code: string;
  expiresAt: number;
}

// 手机端状态接口。服务端总是返回全部字段；客户端在断连时会保留旧的局部状态。
export interface StatusInfo {
  ready: boolean;
  paused: boolean;
  error: string;
  permission?: string;
  displays?: DisplayInfo[];
  maxImages?: number;
  disconnected?: boolean;
}

export interface ProviderInfo {
  id: string;
  name: string;
  models: string[];
  source: string;
  baseUrl: string;
  configured: boolean;
  custom: boolean;
  apiType: string;
}

export interface ProvidersInfo {
  verifiedAt: string;
  providers: ProviderInfo[];
}

export interface AvailableModels {
  available: boolean;
}

export interface GatewayState {
  ready: boolean;
  error: string;
  paused: boolean;
  networks: NetworkAddress[];
  selectedAddress: string;
  baseUrl: string;
  pairingUrl: string;
  code: string;
  expiresAt: number;
  qr: string;
  devices: DeviceInfo[];
  permission: string;
  platform: string;
  harness: string;
}

export interface ConnectionState extends GatewayState {
  appName: string;
  backgroundAvailable: boolean;
}

export interface SnapBridge {
  state(): Promise<ConnectionState>;
  refreshCode(): Promise<ConnectionState>;
  selectNetwork(address: string): Promise<ConnectionState>;
  revoke(id: string): Promise<ConnectionState>;
  pause(value: boolean): Promise<ConnectionState>;
  permission(): Promise<void>;
  testCapture(): Promise<{ width: number; height: number }>;
  copyAddress(): Promise<void>;
  openPhonePreview(): Promise<void>;
  quit(): Promise<void>;
}
