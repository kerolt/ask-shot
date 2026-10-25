import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  DeviceInfo,
  PairingInfo,
  PublicDevice,
} from "../shared/contracts.ts";
import type { Device } from "./contracts.ts";

export const COOKIE = "snap_device";
const SESSION_LIFETIME = 30 * 86400000;
const CODE_LIFETIME = 10 * 60000;

const hash = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");

const safeEqual = (a: unknown, b: unknown): boolean => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

export function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + "." + crypto.randomBytes(6).toString("hex") + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

export function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    throw new Error(
      "无法读取本地配置文件：" + path.basename(file) + "。请修复该文件后重启。",
    );
  }
}

export function cookieToken(header = ""): string {
  return (
    header
      .split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(COOKIE + "="))
      ?.slice(COOKIE.length + 1) || ""
  );
}

export class Pairing {
  file: string;
  now: () => number;
  devices: Device[];
  attempts = new Map<string | undefined, number[]>();
  token = "";
  code = "";
  expiresAt = 0;

  constructor(directory: string, now: () => number = Date.now) {
    this.file = path.join(directory, "devices.json");
    this.now = now;
    this.devices = readJson<Device[]>(this.file, []).filter(
      (item) => now() - item.lastSeen < SESSION_LIFETIME,
    );
    this.rotate();
  }

  rotate(): PairingInfo {
    this.token = crypto.randomBytes(32).toString("base64url");
    this.code = crypto.randomInt(1000000).toString().padStart(6, "0");
    this.expiresAt = this.now() + CODE_LIFETIME;
    return this.info();
  }

  info(): PairingInfo {
    if (this.now() >= this.expiresAt) return this.rotate();
    return { token: this.token, code: this.code, expiresAt: this.expiresAt };
  }

  pair(
    credential: unknown,
    name: unknown,
    address: string | undefined,
  ): string {
    if (typeof credential !== "string" || credential.length > 100)
      throw new Error("连接码格式不正确");
    const attemptsFor = (id: string | undefined) => {
      const attempts = (this.attempts.get(id) || []).filter(
        (time) => this.now() - time < 60000,
      );
      this.attempts.set(id, attempts);
      return attempts;
    };
    const perAddress = attemptsFor(address);
    const global = attemptsFor("*");
    if (perAddress.length >= 8 || global.length >= 40)
      throw new Error("尝试次数过多，请一分钟后再试");
    if (
      this.now() >= this.expiresAt ||
      !(safeEqual(credential, this.token) || safeEqual(credential, this.code))
    ) {
      perAddress.push(this.now());
      global.push(this.now());
      throw new Error("连接码不正确或已过期，请查看电脑 App");
    }
    this.devices = this.devices.filter(
      (item) => this.now() - item.lastSeen < SESSION_LIFETIME,
    );
    if (this.devices.length >= 8)
      throw new Error("最多连接 8 台设备，请先在电脑 App 移除旧设备");
    const token = crypto.randomBytes(32).toString("base64url");
    this.devices.push({
      id: crypto.randomUUID(),
      tokenHash: hash(token),
      name: String(name || "手机浏览器").slice(0, 60),
      createdAt: this.now(),
      lastSeen: this.now(),
    });
    writeJson(this.file, this.devices);
    return token;
  }

  authenticate(header?: string): PublicDevice | null {
    const token = cookieToken(header);
    if (!token || token.length > 100) return null;
    const item = this.devices.find((entry) =>
      safeEqual(entry.tokenHash, hash(token)),
    );
    if (!item || this.now() - item.lastSeen >= SESSION_LIFETIME) return null;
    if (this.now() - item.lastSeen > 15000) {
      item.lastSeen = this.now();
      writeJson(this.file, this.devices);
    }
    return toPublicDevice(item);
  }

  list(): PublicDevice[] {
    return this.devices.map(toPublicDevice);
  }

  revoke(id: string): void {
    this.devices = this.devices.filter((item) => item.id !== id);
    writeJson(this.file, this.devices);
  }
}

function toPublicDevice(device: Device): DeviceInfo {
  return {
    id: device.id,
    name: device.name,
    createdAt: device.createdAt,
    lastSeen: device.lastSeen,
  };
}
