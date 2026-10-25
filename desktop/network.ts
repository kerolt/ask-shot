import os from "node:os";
import type { NetworkAddress } from "../shared/contracts.ts";

export function addresses(): NetworkAddress[] {
  return Object.entries(os.networkInterfaces())
    .flatMap(([name, entries]) =>
      (entries || [])
        .filter((item) => item.family === "IPv4" && !item.internal)
        .map((item) => ({ name, address: item.address })),
    )
    .sort(
      (a, b) =>
        Number(/utun|docker|vmnet|vEthernet|bridge/i.test(a.name)) -
        Number(/utun|docker|vmnet|vEthernet|bridge/i.test(b.name)),
    );
}
