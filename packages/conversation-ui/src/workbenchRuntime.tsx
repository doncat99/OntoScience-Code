import { createRoot } from "react-dom/client";
import { createWorkbenchSurfaceOwner } from "../../../apps/web/src/workbenchSurfaceOwner";
import { createMemoryHistory } from "@tanstack/react-router";
import { AppRoot } from "../../../apps/web/src/AppRoot";
import { startAppServices } from "../../../apps/web/src/appInit";
import { syncEmbeddedAppearance } from "../../../apps/web/src/theme/embeddedAppearance";
import { whenLocaleReady } from "../../../apps/web/src/i18n/runtime";
import {
  setWorkbenchLayout,
  readWorkbenchLayout,
  workbenchPortalContainer,
  type WorkbenchHostOptions,
} from "../../../apps/web/src/workbenchHost";
import "./workbench.css";

export async function createWorkbench(options: WorkbenchHostOptions) {
  options.signal.throwIfAborted();
  syncEmbeddedAppearance();
  const { router, dispose: stopServices } = startAppServices({
    history: createMemoryHistory({ initialEntries: [options.initialPath ?? "/"] }),
    hostOwnsAppearance: true,
  });
  options.signal.addEventListener("abort", stopServices, { once: true });
  try {
    await router.load();
    options.signal.throwIfAborted();
    await whenLocaleReady();
    options.signal.throwIfAborted();
  } catch (error) {
    stopServices();
    options.signal.removeEventListener("abort", stopServices);
    throw error;
  }
  const stopNavigation = router.subscribe("onResolved", () => {
    if (readWorkbenchLayout() === "workbench") options.onPathChange?.(router.state.location.href);
  });
  const rootContainer = document.createElement("div");
  rootContainer.style.display = "contents";
  workbenchPortalContainer().append(rootContainer);
  let disposed = false;
  const assertLive = () => {
    options.signal.throwIfAborted();
    if (disposed) throw new Error("Native workbench was released.");
  };
  const navigate = async (path: string) => {
    assertLive();
    if (!path.startsWith("/") || path.startsWith("//"))
      throw new Error("Workbench navigation must be an internal route.");
    setWorkbenchLayout("workbench");
    await router.navigate({ to: path });
    assertLive();
  };
  const surfaces = createWorkbenchSurfaceOwner(options, workbenchPortalContainer(), navigate);
  const root = createRoot(rootContainer, { onUncaughtError: surfaces.fail });
  root.render(<AppRoot router={router} />);
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    stopNavigation();
    surfaces.dispose();
    root.unmount();
    rootContainer.remove();
    stopServices();
    options.signal.removeEventListener("abort", stopServices);
    options.signal.removeEventListener("abort", dispose);
  };
  options.signal.addEventListener("abort", dispose, { once: true });
  return { navigate, createSurface: surfaces.createSurface, dispose };
}
