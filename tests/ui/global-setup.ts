import { buildWeb } from "../../scripts/build-web.ts";

export default async function globalSetup(): Promise<void> {
  await buildWeb();
}
