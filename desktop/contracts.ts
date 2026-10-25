import type {
  CapturedImage,
  DeviceInfo,
  DisplayInfo,
  ProvidersInfo,
} from "../shared/contracts.ts";

export interface Device extends DeviceInfo {
  tokenHash: string;
}

export interface NativeAdapter {
  permission(): string;
  displays(): DisplayInfo[];
  capture(displayId?: string): Promise<CapturedImage>;
  openPermission(): Promise<void>;
  copy(text: string): void;
}

export type GatewayNative = Pick<
  NativeAdapter,
  "permission" | "displays" | "capture"
>;

export interface RequestOptions {
  method?: string;
  body?: unknown;
}

export interface ProviderChanges {
  apiKey?: unknown;
  baseUrl?: unknown;
  name?: unknown;
  models?: unknown;
  apiType?: unknown;
  remove?: unknown;
}

export interface GatewayRuntime {
  ready: boolean;
  error: string;
  url: string;
  providers(): Promise<ProvidersInfo>;
  request<T>(
    route: string,
    options?: RequestOptions,
    authenticated?: boolean,
  ): Promise<T>;
  saveProvider(id: string, data: ProviderChanges): Promise<{ success: true }>;
}

export interface CatalogProvider {
  id: string;
  name: string;
  legacyKey: string;
  envKey: string;
  baseUrl: string;
  apiType: string;
  models: string[];
  source: string;
  labels: Record<string, string>;
}

export interface Catalog {
  verifiedAt: string;
  providers: CatalogProvider[];
}

export interface BootstrapState {
  models: string[];
  prompts: boolean;
}
