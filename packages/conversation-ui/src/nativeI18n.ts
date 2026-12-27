import { getLocales, initializeGT } from "gt-react";

const DEFAULT_LOCALE = "en";
const DEFAULT_LOCALES = [
  "en",
  "de",
  "es",
  "fr",
  "ja",
  "ko",
  "pl",
  "pt-BR",
  "ru",
  "sv",
  "zh",
] as const;

export interface NativeI18nOptions {
  readonly locale?: string;
  readonly defaultLocale?: string;
  readonly locales?: readonly string[];
  /** A URL or `{locale}` URL template returning the compiled translation catalog. */
  readonly translationEndpoint?: string;
}

// oxlint-disable-next-line effecttsgo/extends-native-error -- public artifact boundary exposes a typed browser Error.
export class NativeWorkbenchInitializationError extends Error {
  readonly code = "NATIVE_WORKBENCH_INITIALIZATION_FAILED" as const;

  constructor(cause: unknown) {
    super("The embedded workbench could not initialize its i18n runtime.", { cause });
    this.name = "NativeWorkbenchInitializationError";
  }
}

let initialization: Promise<void> | undefined;

function isInitialized(): boolean {
  try {
    getLocales();
    return true;
  } catch {
    return false;
  }
}

function translationUrl(endpoint: string, locale: string): string {
  if (endpoint.includes("{locale}"))
    return endpoint.replaceAll("{locale}", encodeURIComponent(locale));
  const url = new URL(endpoint, globalThis.location?.href);
  url.searchParams.set("locale", locale);
  return url.href;
}

async function loadTranslations(endpoint: string | undefined, locale: string): Promise<unknown> {
  if (locale === DEFAULT_LOCALE) return {};
  if (endpoint) {
    // oxlint-disable-next-line effecttsgo/global-fetch -- this is the artifact's browser translation boundary.
    const response = await fetch(translationUrl(endpoint, locale));
    if (!response.ok) throw new Error(`Translation catalog request failed (${response.status}).`);
    const payload: unknown = await response.json();
    return payload && typeof payload === "object" && "default" in payload
      ? (payload as { default: unknown }).default
      : payload;
  }
  const module: { default: unknown } = await import(
    `../../../apps/web/src/i18n/translations/${locale}.json`
  );
  return module.default;
}

/** Initialize the artifact-owned GT v12 runtime exactly once for an embedded host. */
export async function ensureNativeI18nInitialized(options: NativeI18nOptions = {}): Promise<void> {
  if (isInitialized()) return;
  if (!initialization) {
    const defaultLocale = options.defaultLocale ?? DEFAULT_LOCALE;
    try {
      if (options.locale && typeof document !== "undefined") {
        document.documentElement.lang = options.locale;
      }
      initializeGT({
        defaultLocale,
        locales: [...(options.locales ?? DEFAULT_LOCALES)],
        loadTranslations: (locale: string) => loadTranslations(options.translationEndpoint, locale),
      });
      initialization = Promise.resolve();
    } catch (error: unknown) {
      initialization = undefined;
      throw new NativeWorkbenchInitializationError(error);
    }
  }
  await initialization;
}
