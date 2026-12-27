import {
  configureWorkbenchHost,
  type WorkbenchHostOptions,
} from "../../../apps/web/src/workbenchHost";
import { ensureNativeI18nInitialized, type NativeI18nOptions } from "./nativeI18n";
export type { WorkbenchHostOptions } from "../../../apps/web/src/workbenchHost";
export {
  ensureNativeI18nInitialized,
  NativeWorkbenchInitializationError,
  type NativeI18nOptions,
} from "./nativeI18n";

export type NativeWorkbenchOptions = WorkbenchHostOptions & {
  readonly i18n?: NativeI18nOptions;
};

/** Configure before loading native stores, which resolve their environment on first use. */
export async function createNativeWorkbench(options: NativeWorkbenchOptions) {
  await ensureNativeI18nInitialized(options.i18n);
  configureWorkbenchHost(options);
  const { createWorkbench } = await import("./workbenchRuntime");
  return createWorkbench(options);
}
