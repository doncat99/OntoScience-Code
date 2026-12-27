import {
  configureWorkbenchHost,
  type WorkbenchHostOptions,
} from "../../../apps/web/src/workbenchHost";
// Embedded consumers do not execute T3's application entrypoint. The workbench
// factory therefore owns the GT bootstrap before any runtime module can read
// I18nConfig.
import "../../../apps/web/src/i18n/initializeI18n";
export type { WorkbenchHostOptions } from "../../../apps/web/src/workbenchHost";

/** Configure before loading native stores, which resolve their environment on first use. */
export async function createNativeWorkbench(options: WorkbenchHostOptions) {
  configureWorkbenchHost(options);
  const { createWorkbench } = await import("./workbenchRuntime");
  return createWorkbench(options);
}
