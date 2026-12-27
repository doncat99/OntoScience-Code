import type { ReactNode } from "react";
import { ensureNativeI18nInitialized } from "./nativeI18n";
import { I18nProvider } from "../../../apps/web/src/i18n/I18nProvider";
import { startI18n } from "../../../apps/web/src/i18n/runtime";
import { AppAtomRegistryProvider } from "../../../apps/web/src/rpc/atomRegistry";
import { TooltipProvider } from "../../../apps/web/src/components/ui/tooltip";
import { SharedTooltipProvider } from "../../../apps/web/src/components/ui/shared-tooltip";
export function NativeConversationProvider({ children }: { children: ReactNode }) {
  // The workbench factory awaits this before mounting. Calling it here also keeps
  // the provider safe when consumed directly from the public conversation entry.
  void ensureNativeI18nInitialized();
  startI18n();
  return (
    <I18nProvider>
      <AppAtomRegistryProvider>
        <TooltipProvider>
          <SharedTooltipProvider>{children}</SharedTooltipProvider>
        </TooltipProvider>
      </AppAtomRegistryProvider>
    </I18nProvider>
  );
}
