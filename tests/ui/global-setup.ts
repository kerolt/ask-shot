import { buildPhone } from "../../scripts/build-phone.ts";

export default async function globalSetup(): Promise<void> {
  await buildPhone();
}
