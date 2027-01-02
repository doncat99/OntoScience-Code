import {
  configureWorkbenchHost,
  type WorkbenchHostOptions,
} from "../../../apps/web/src/workbenchHost";
import { requestEnvironmentShellReload } from "../../../apps/web/src/state/shell";
import { ensureNativeI18nInitialized, type NativeI18nOptions } from "./nativeI18n";
export type {
  WorkbenchHostOptions,
  NativeSurface,
  NativeSurfaceSnapshot,
  NativeSurfacePresentation,
  NativeSurfaceEvent,
  NativeSurfaceOptions,
  NativeHostTurn,
  NativeTurnIdentity,
  CapturedHostTurn,
  ComposerHostSlot,
  ComposerHostState,
  ConversationHost,
  ConversationHostCommand,
  ConversationHostState,
  HostProject,
  WorkbenchProjectHost,
} from "../../../apps/web/src/workbenchHost";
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
  let refresh: Promise<void> | undefined;
  const refreshCatalog = () => {
    if (!options.projects) return Promise.resolve();
    if (refresh) return refresh;
    refresh =
      options.projects.refreshCatalog?.({ signal: options.signal }).finally(() => {
        refresh = undefined;
      }) ?? Promise.resolve();
    return refresh;
  };
  const stopProjectSubscription = options.projects?.subscribeCatalog?.(() => {
    if (options.signal.aborted) return;
    void refreshCatalog()
      .then(() => requestEnvironmentShellReload())
      .catch((error: unknown) => options.projects?.onCatalogRefreshError?.(error));
  });
  try {
    await refreshCatalog();
    // Host registration is performed by a separate T3 command process. The
    // long-lived web shell therefore needs an explicit authoritative reload;
    // its live event stream cannot observe that process-local mutation.
    requestEnvironmentShellReload();
  } catch (error) {
    stopProjectSubscription?.();
    throw error;
  }
  const projectHost = options.projects;
  const hostOptions: NativeWorkbenchOptions = projectHost
    ? {
        ...options,
        projects: {
          ...projectHost,
          createNamedProject: async (input) => {
            const project = await projectHost.createNamedProject(input);
            requestEnvironmentShellReload();
            return project;
          },
          importWorkspace: async (input) => {
            const project = await projectHost.importWorkspace(input);
            requestEnvironmentShellReload();
            return project;
          },
        },
      }
    : options;
  configureWorkbenchHost(hostOptions);
  const { createWorkbench } = await import("./workbenchRuntime");
  try {
    const workbench = await createWorkbench(hostOptions);
    return {
      ...workbench,
      dispose() {
        stopProjectSubscription?.();
        workbench.dispose();
      },
    };
  } catch (error) {
    stopProjectSubscription?.();
    throw error;
  }
}
