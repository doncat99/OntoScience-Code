import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { OwnerWindowContext } from "../../lib/ownerWindow";

import { act, render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { PortalContainerContext } from "../ui/portal-container";
import { configureWorkbenchHost, readWorkbenchHost } from "../../workbenchHost";
import { ProviderModelPicker } from "./ProviderModelPicker";

let managedCodexMode = true;
const instanceId = ProviderInstanceId.make("codex-local");
const channelLogoUrl = (channel: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><title>${channel}</title></svg>`)}`;

function Picker({ keybindings = [] }: { keybindings?: ResolvedKeybindingsConfig }) {
  const pickerInstanceId = readWorkbenchHost()
    ? ProviderInstanceId.make("codex-managed")
    : instanceId;
  const [model, setModel] = useState("original");
  return (
    <>
      <output aria-label="Selected model">{model}</output>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={pickerInstanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries([
          {
            instanceId: pickerInstanceId,
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00.000Z",
            models: [],
            slashCommands: [],
            skills: [],
          },
        ])}
        keybindings={keybindings}
        modelOptionsByInstance={
          new Map([
            [
              pickerInstanceId,
              [
                { slug: "original", name: "Original model" },
                { slug: "target", name: "Target model" },
              ],
            ],
          ])
        }
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(_, selected) => setModel(selected)}
      />
    </>
  );
}

function HostedPicker({
  showDetails = false,
  withPricing = true,
  withChannels = false,
  includeUnmatchedSearchModels = false,
  duplicateOpenCcInDefault = false,
  manyModels = false,
  emptyOntoScience = false,
  missingSelection = false,
  abilities = ["vision", "toolUse"],
  selectedChannel,
  onSelect,
}: {
  showDetails?: boolean;
  withPricing?: boolean;
  withChannels?: boolean;
  includeUnmatchedSearchModels?: boolean;
  duplicateOpenCcInDefault?: boolean;
  manyModels?: boolean;
  emptyOntoScience?: boolean;
  missingSelection?: boolean;
  abilities?: string[];
  selectedChannel?: string;
  onSelect?: (instanceId: ProviderInstanceId, model: string) => void;
}) {
  const hostDefaultId = ProviderInstanceId.make("codex-managed");
  const hostOntoScienceId = ProviderInstanceId.make("hostOntoScience");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: hostDefaultId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Default",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: hostOntoScienceId,
      driver: ProviderDriverKind.make("ontoscience"),
      displayName: "OntoScience",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  return (
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={selectedChannel ? hostOntoScienceId : hostDefaultId}
      model={
        missingSelection
          ? "removed-model"
          : selectedChannel
            ? `${selectedChannel}:gpt`
            : "codex-model"
      }
      lockedProvider={null}
      instanceEntries={
        missingSelection
          ? entries.map((entry) => ({ ...entry, enabled: false, isAvailable: false }))
          : entries
      }
      modelOptionsByInstance={
        new Map([
          [instanceId, [{ slug: "local-only", name: "Local-only model" }]],
          [
            hostDefaultId,
            [
              {
                slug: "codex-model",
                name: "Codex model",
                details: {
                  contextWindowTokens: 1_050_000,
                  description: "Factual model description",
                  abilities,
                  reasoningLevels: ["none", "max"],
                  verbosityLevels: ["low", "high"],
                  ...(withPricing
                    ? {
                        pricing: {
                          currency: "USD",
                          units: [
                            {
                              name: "textInput",
                              originalRate: 3,
                              rate: 2.5,
                              strategy: "fixed",
                              unit: "millionTokens",
                            },
                            {
                              name: "textOutput",
                              strategy: "tiered",
                              tiers: [
                                { rate: 10, upTo: 271_999 },
                                { rate: 15, upTo: "infinity" },
                              ],
                              unit: "millionTokens",
                            },
                            {
                              name: "imageInput",
                              strategy: "lookup",
                              lookup: {
                                pricingParams: ["resolution"],
                                prices: { high: 0.04, low: 0.02 },
                              },
                              unit: "image",
                            },
                            {
                              name: "audioInput",
                              rate: 1,
                              strategy: "fixed",
                              unit: "millionTokens",
                            },
                            {
                              name: "audioInput_cacheRead",
                              rate: 2,
                              strategy: "fixed",
                              unit: "millionTokens",
                            },
                            {
                              name: "audioOutput",
                              rate: 3,
                              strategy: "fixed",
                              unit: "millionTokens",
                            },
                            { name: "imageGeneration", rate: 4, strategy: "fixed", unit: "image" },
                            {
                              name: "imageInput_cacheRead",
                              rate: 5,
                              strategy: "fixed",
                              unit: "image",
                            },
                            { name: "imageOutput", rate: 6, strategy: "fixed", unit: "image" },
                            {
                              name: "textInput_cacheRead",
                              rate: 7,
                              strategy: "fixed",
                              unit: "millionTokens",
                            },
                            {
                              name: "textInput_cacheWrite",
                              rate: 8,
                              strategy: "fixed",
                              unit: "millionTokens",
                            },
                            { name: "videoGeneration", rate: 9, strategy: "fixed", unit: "video" },
                            { name: "videoInput", rate: 10, strategy: "fixed", unit: "video" },
                          ],
                        },
                      }
                    : {}),
                },
              },
              ...(duplicateOpenCcInDefault
                ? [
                    {
                      slug: "opencc:gpt",
                      name: "GPT-6 Sol",
                      details: {
                        channel: {
                          bindingId: "OpenCC",
                          providerId: "OpenCC",
                          displayName: "OpenCC",
                          modelId: "gpt",
                          logoUrl: channelLogoUrl("OpenCC"),
                        },
                      },
                    },
                  ]
                : []),
              ...(manyModels
                ? Array.from({ length: 40 }, (_, index) => ({
                    slug: `scrollable-model-${index}`,
                    name: `Scrollable model ${index}`,
                  }))
                : []),
            ],
          ],
          [
            hostOntoScienceId,
            emptyOntoScience
              ? []
              : withChannels
                ? [
                    ...(includeUnmatchedSearchModels
                      ? [
                          {
                            slug: "aion-labs/aion-rp-llama-3.1-8b",
                            name: "Aion-RP 1.0 (8B)",
                          },
                          {
                            slug: "anthropic/claude-mythos-5",
                            name: "Claude Mythos 5",
                          },
                          {
                            slug: "anthropic/claude-mythos-5.1",
                            name: "Claude Mythos 5.1",
                          },
                        ]
                      : []),
                    {
                      slug: "zulu",
                      name: "Zulu",
                      details: {
                        channel: {
                          bindingId: "local",
                          providerId: "ollama",
                          displayName: "Ollama",
                          modelId: "zulu",
                        },
                      },
                    },
                    ...["OpenRouter", "OntoScience", "OpenCC"].map((channel) => ({
                      slug: `${channel}:gpt`,
                      name: "GPT-6 Sol",
                      details: {
                        channel: {
                          bindingId: channel,
                          providerId: channel,
                          displayName: channel,
                          modelId: "gpt",
                          logoUrl: channelLogoUrl(channel),
                        },
                      },
                    })),
                    { slug: "alpha", name: "Alpha" },
                  ]
                : [{ slug: "default-model", name: "Default model" }],
          ],
        ])
      }
      triggerAriaLabel="Choose hosted model"
      {...(showDetails ? { effortColumn: <div>Native model controls</div> } : {})}
      {...(showDetails ? { footer: <div>Permission status</div> } : {})}
      onInstanceModelChange={(selectedInstanceId, model) => onSelect?.(selectedInstanceId, model)}
    />
  );
}

it("shows separate equal-name channel choices with channel logos and alphabetical order", async () => {
  configureWorkbenchHost({
    isOntoScienceProviderForCodexEnabled: () => managedCodexMode,
    isOntoScienceProviderForClaudeEnabled: () => true,
    workspaceId: "workspace",
    signal: new AbortController().signal,
    httpBaseUrl: "http://127.0.0.1:13775",
    wsBaseUrl: "ws://127.0.0.1:13775",
    branding: { appName: "OntoScience", markUrl: "/branding/ontoscience-symbol.svg" },
    readBearerToken: async () => "token",
  });
  await using screen = await render(<HostedPicker withChannels />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await page.getByRole("button", { name: "OntoScience", exact: true }).click();
  await expect.element(page.getByRole("option", { name: /Alpha/ })).toBeVisible();
  const options = Array.from(screen.container.ownerDocument.querySelectorAll('[role="option"]'));
  expect(options.map((option) => option.textContent)).toEqual([
    expect.stringContaining("Alpha"),
    expect.stringContaining("GPT-6 Sol"),
    expect.stringContaining("GPT-6 Sol"),
    expect.stringContaining("GPT-6 Sol"),
    expect.stringContaining("Zulu"),
  ]);
  expect(
    options.slice(1, 4).map((option) => option.querySelector("img")?.getAttribute("src")),
  ).toEqual(["OntoScience", "OpenCC", "OpenRouter"].map(channelLogoUrl));
  expect(options.slice(1, 4).map((option) => option.textContent)).toEqual([
    "GPT-6 Sol",
    "GPT-6 Sol",
    "GPT-6 Sol",
  ]);
});

it("keeps the browsed provider when search finds the same Model Bank model on active Codex", async () => {
  if (!readWorkbenchHost())
    configureWorkbenchHost({
      isOntoScienceProviderForCodexEnabled: () => managedCodexMode,
      isOntoScienceProviderForClaudeEnabled: () => true,
      workspaceId: "workspace",
      signal: new AbortController().signal,
      httpBaseUrl: "http://127.0.0.1:13775",
      wsBaseUrl: "ws://127.0.0.1:13775",
      branding: { appName: "OntoScience", markUrl: "/branding/ontoscience-symbol.svg" },
      readBearerToken: async () => "token",
    });
  const onSelect = vi.fn();
  await using screen = await render(
    <HostedPicker withChannels duplicateOpenCcInDefault onSelect={onSelect} />,
  );
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  const panel = screen.container.ownerDocument.querySelector("[data-model-picker-content]");
  expect(panel).not.toBeNull();
  await page
    .elementLocator(panel as HTMLElement)
    .getByRole("toolbar", { name: "Providers", exact: true })
    .getByRole("button", { name: "OntoScience", exact: true })
    .click();

  const search = page.getByPlaceholder("Search models...");
  await search.fill("GPT-6 Sol");
  const options = Array.from(screen.container.ownerDocument.querySelectorAll('[role="option"]'));
  expect(options).toHaveLength(3);
  const openCc = options.find(
    (option) => option.querySelector("img")?.getAttribute("src") === channelLogoUrl("OpenCC"),
  );
  expect(openCc).toBeDefined();
  await page.elementLocator(openCc as HTMLElement).click();
  expect(onSelect).toHaveBeenCalledWith(ProviderInstanceId.make("hostOntoScience"), "OpenCC:gpt");
});

it("keeps the active OntoScience execution instance when a searched binding is duplicated", async () => {
  if (!readWorkbenchHost())
    configureWorkbenchHost({
      isOntoScienceProviderForCodexEnabled: () => managedCodexMode,
      isOntoScienceProviderForClaudeEnabled: () => true,
      workspaceId: "workspace",
      signal: new AbortController().signal,
      httpBaseUrl: "http://127.0.0.1:13775",
      wsBaseUrl: "ws://127.0.0.1:13775",
      branding: { appName: "OntoScience", markUrl: "/branding/ontoscience-symbol.svg" },
      readBearerToken: async () => "token",
    });
  const onSelect = vi.fn();
  await using screen = await render(
    <HostedPicker
      withChannels
      duplicateOpenCcInDefault
      selectedChannel="OpenRouter"
      onSelect={onSelect}
    />,
  );
  await page.getByRole("button", { name: "Choose hosted model" }).click();

  const search = page.getByPlaceholder("Search models...");
  await search.fill("GPT-6 Sol");
  const options = Array.from(screen.container.ownerDocument.querySelectorAll('[role="option"]'));
  expect(options).toHaveLength(3);
  const openCc = options.find(
    (option) => option.querySelector("img")?.getAttribute("src") === channelLogoUrl("OpenCC"),
  );
  expect(openCc).toBeDefined();
  await page.elementLocator(openCc as HTMLElement).click();
  expect(onSelect).toHaveBeenCalledWith(ProviderInstanceId.make("hostOntoScience"), "OpenCC:gpt");
});

it("replaces recycled model rows when the search result set changes", async () => {
  await using screen = await render(<HostedPicker manyModels />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await page.getByRole("button", { name: "OntoScience", exact: true }).click();

  const search = page.getByPlaceholder("Search models...");
  await search.fill("Scrollable model 3");
  await expect.element(page.getByText("Scrollable model 3", { exact: true })).toBeVisible();

  const firstResults = Array.from(
    screen.container.ownerDocument.querySelectorAll('[role="option"]'),
  )
    .map((option) => option.textContent ?? "")
    .filter((text) => text.includes("Scrollable model"));
  expect(firstResults.length).toBeGreaterThan(1);
  expect(firstResults.every((text) => text.includes("3"))).toBe(true);

  await search.fill("Scrollable model 39");
  const secondResults = Array.from(
    screen.container.ownerDocument.querySelectorAll('[role="option"]'),
  )
    .map((option) => option.textContent ?? "")
    .filter((text) => text.includes("Scrollable model"));
  expect(secondResults).toEqual([expect.stringContaining("Scrollable model 39")]);
});

it("shows only models matching the search text", async () => {
  await using screen = await render(<HostedPicker withChannels includeUnmatchedSearchModels />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await page.getByRole("button", { name: "OntoScience", exact: true }).click();

  await page.getByPlaceholder("Search models...").fill("sol");

  const options = Array.from(screen.container.ownerDocument.querySelectorAll('[role="option"]'));
  expect(options.map((option) => option.textContent)).toEqual([
    expect.stringContaining("GPT-6 Sol"),
    expect.stringContaining("GPT-6 Sol"),
    expect.stringContaining("GPT-6 Sol"),
  ]);
});

it("keeps models without Codex qualification out of the Codex provider list", async () => {
  if (!readWorkbenchHost()) {
    configureWorkbenchHost({
      isOntoScienceProviderForCodexEnabled: () => managedCodexMode,
      isOntoScienceProviderForClaudeEnabled: () => true,
      workspaceId: "workspace",
      signal: new AbortController().signal,
      httpBaseUrl: "http://127.0.0.1:13775",
      wsBaseUrl: "ws://127.0.0.1:13775",
      branding: { appName: "OntoScience", markUrl: "/branding/ontoscience-symbol.svg" },
      readBearerToken: async () => "token",
    });
  }
  const onSelect = vi.fn();
  await using screen = await render(<HostedPicker withChannels onSelect={onSelect} />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();

  const options = Array.from(screen.container.ownerDocument.querySelectorAll('[role="option"]'));
  expect(options.map((option) => option.textContent)).toEqual([
    expect.stringContaining("Codex model"),
  ]);
  await page.getByRole("button", { name: "OntoScience", exact: true }).click();
  await expect.element(page.getByRole("option", { name: /Alpha/ })).toBeVisible();
  const channelOptions = Array.from(
    screen.container.ownerDocument.querySelectorAll('[role="option"]'),
  );
  const openCc = channelOptions.find(
    (option) => option.querySelector("img")?.getAttribute("src") === channelLogoUrl("OpenCC"),
  );
  expect(openCc).toBeDefined();
  await page.elementLocator(openCc as HTMLElement).click();
  expect(onSelect).toHaveBeenCalledWith(ProviderInstanceId.make("hostOntoScience"), "OpenCC:gpt");
});

it("clears selected details and controls while browsing an empty executor", async () => {
  await using screen = await render(<HostedPicker showDetails emptyOntoScience />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await expect.element(page.getByText("Native model controls")).toBeVisible();
  await page.getByRole("button", { name: "OntoScience", exact: true }).click();
  await expect.element(page.getByText("Native model controls")).not.toBeInTheDocument();
  expect(screen.container.ownerDocument.querySelector("[data-model-pricing]")).toBeNull();
  await expect
    .element(page.getByText("Select a model to view its details and options."))
    .toBeVisible();
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  await expect.element(page.getByText("Native model controls")).toBeVisible();
});

it("keeps an unavailable saved label without attaching options from a different model", async () => {
  await using screen = await render(<HostedPicker showDetails missingSelection />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await expect.element(page.getByText("Native model controls")).not.toBeInTheDocument();
  expect(screen.container.ownerDocument.querySelector("[data-model-pricing]")).toBeNull();
  await expect
    .element(page.getByText("Select a model to view its details and options."))
    .toBeVisible();
});

it("uses the selected Model Bank provider logo in model details", async () => {
  await using screen = await render(
    <HostedPicker showDetails withChannels selectedChannel="OpenRouter" />,
  );
  await page.getByRole("button", { name: "Choose hosted model" }).click();

  const details = screen.container.ownerDocument.querySelector<HTMLElement>("[data-model-details]");
  expect(details?.textContent).toContain("OpenRouter");
  expect(details?.querySelector("img")?.getAttribute("src")).toBe(channelLogoUrl("OpenRouter"));
});

it("uses distinct icons for model abilities", async () => {
  const abilities = [
    "files",
    "functionCall",
    "imageOutput",
    "reasoning",
    "responses",
    "search",
    "structuredOutput",
    "toolUse",
    "video",
    "vision",
    "unrecognized",
  ];
  await using screen = await render(<HostedPicker showDetails abilities={abilities} />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();

  const icons = Array.from(
    screen.container.ownerDocument.querySelectorAll<HTMLElement>("[data-model-ability-icon]"),
  );
  expect(icons.map((icon) => icon.dataset.modelAbility)).toEqual(abilities);
  expect(icons.map((icon) => icon.dataset.modelAbilityIcon)).toEqual([
    "paperclip",
    "function-square",
    "image",
    "brain",
    "message-square-code",
    "search",
    "braces",
    "wrench",
    "video",
    "eye",
    "circle-help",
  ]);
  await userEvent.hover(icons.find((icon) => icon.dataset.modelAbility === "functionCall")!);
  await expect.element(page.getByText("Supports function calls")).toBeVisible();
});

it("shows compact pricing details beside native configuration at desktop and mobile widths", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 900);
  await using _restoreViewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await using _screen = await render(<HostedPicker showDetails />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await expect.element(page.getByText("1.05M tokens")).toBeVisible();
  await expect.element(page.getByText("Factual model description")).toBeVisible();
  await expect.element(page.getByText("Context Length", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Abilities", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Pricing", { exact: false })).toBeVisible();
  await expect.element(page.getByRole("deletion")).toBeVisible();
  await expect.element(page.getByText("$10.00 ~ $15.00/M tokens", { exact: true })).toBeVisible();
  await expect.element(page.getByText("$0.0200 ~ $0.0400/img", { exact: true })).toBeVisible();
  const pricing = _screen.container.ownerDocument.querySelector("[data-model-pricing]")!;
  const description = _screen.container.ownerDocument.querySelector("[data-model-description]")!;
  const controls = page.getByText("Native model controls").element();
  expect(pricing.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    controls.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(pricing.querySelectorAll("details")).toHaveLength(0);
  expect(pricing.textContent).not.toContain("271,999");
  await expect.element(page.getByText(/\d+ rates/)).not.toBeVisible();
  await expect.element(page.getByText("Reasoning intensity")).not.toBeInTheDocument();
  await expect.element(page.getByText("Native model controls")).toBeVisible();
  const detailsColumn = _screen.container.ownerDocument.querySelector<HTMLElement>(
    "[data-model-picker-effort]",
  );
  await expect.poll(() => detailsColumn!.getBoundingClientRect().width).toBe(410);
  expect(detailsColumn!.getBoundingClientRect().height).toBeCloseTo(346, 0);
  await page.viewport(390, 844);
  await expect.poll(() => detailsColumn!.getBoundingClientRect().width).toBeLessThanOrEqual(390);
  expect(detailsColumn!.scrollWidth).toBeLessThanOrEqual(detailsColumn!.clientWidth);
  await expect.element(page.getByText("vision", { exact: true })).toBeInTheDocument();
});

it("shows unavailable pricing without changing the desktop picker height", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 900);
  await using _restoreViewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await using screen = await render(<HostedPicker showDetails withPricing={false} />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  const pricing = screen.container.ownerDocument.querySelector<HTMLElement>("[data-model-pricing]");
  expect(pricing?.textContent).toContain("Unavailable");
  const column = screen.container.ownerDocument.querySelector<HTMLElement>(
    "[data-model-picker-effort]",
  );
  await expect.poll(() => column!.getBoundingClientRect().height).toBeCloseTo(346, 0);
});

it("keeps the details column scrollable while the picker footer stays visible", async () => {
  await using screen = await render(<HostedPicker showDetails />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();

  const popup = screen.container.ownerDocument.querySelector<HTMLElement>(
    "[data-model-picker-effort]",
  );
  const footer = screen.container.ownerDocument.querySelector<HTMLElement>(
    "[data-model-picker-footer]",
  );
  expect(popup).not.toBeNull();
  expect(footer).not.toBeNull();
  expect(getComputedStyle(popup!).overflowY).toBe("auto");
  expect(popup!.scrollHeight).toBeGreaterThan(popup!.clientHeight);
  expect(getComputedStyle(footer!).flexShrink).toBe("0");
  const footerBounds = footer!.getBoundingClientRect();
  popup!.scrollTop = popup!.scrollHeight;
  expect(popup!.scrollTop).toBeGreaterThan(0);
  expect(footer!.getBoundingClientRect().top).toBe(footerBounds.top);
});

it("does not redirect details-column wheel input to the model list", async () => {
  await using screen = await render(<HostedPicker showDetails manyModels />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();

  const detailsColumn = screen.container.ownerDocument.querySelector<HTMLElement>(
    "[data-model-picker-effort]",
  );
  expect(detailsColumn).not.toBeNull();
  expect(detailsColumn!.scrollHeight).toBeGreaterThan(detailsColumn!.clientHeight);

  const wheel = (deltaY: number) => {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
    detailsColumn!.dispatchEvent(event);
    return event;
  };

  detailsColumn!.scrollTop = 10;
  const detailsWheel = wheel(120);
  expect(detailsWheel.defaultPrevented).toBe(false);
});

it("keeps composition keys out of model selection and dismissal", async () => {
  await using screen = await render(<Picker />);
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Target");
  await expect.element(page.getByRole("option", { name: /Target model/ })).toBeVisible();

  for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
    for (const key of ["Enter", "Escape"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        ...nativeEvent,
        bubbles: true,
        cancelable: true,
      });
      await act(() => search.element().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      await expect.element(search).toBeVisible();
      await expect
        .element(screen.getByRole("status", { name: "Selected model" }))
        .toHaveTextContent("original");
    }
  }

  await userEvent.keyboard("{Enter}");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(search).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("opens the active provider catalog with OntoScience first in the workbench", async () => {
  if (!readWorkbenchHost())
    configureWorkbenchHost({
      isOntoScienceProviderForCodexEnabled: () => managedCodexMode,
      isOntoScienceProviderForClaudeEnabled: () => true,
      workspaceId: "workspace",
      signal: new AbortController().signal,
      httpBaseUrl: "http://127.0.0.1:13775",
      wsBaseUrl: "ws://127.0.0.1:13775",
      branding: { appName: "OntoScience", markUrl: "/branding/ontoscience-symbol.svg" },
      readBearerToken: async () => "token",
    });
  await using screen = await render(<HostedPicker />);

  expect(
    screen.container.querySelector(
      "[data-chat-provider-model-picker-icon] [data-provider-accent-color] > span[aria-hidden='true']",
    ),
  ).toBeNull();

  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await expect.element(page.getByRole("option", { name: /Codex model/ })).toBeVisible();
  expect(page.getByRole("button", { name: "Favorites" }).elements()).toHaveLength(0);

  const providers = screen.container.ownerDocument.querySelectorAll(
    "[data-model-picker-sidebar='true'] [data-model-picker-provider]",
  );
  expect(providers).toHaveLength(2);
  expect(providers[0]?.getAttribute("data-model-picker-provider")).toBe("hostOntoScience");
  expect(providers[0]?.querySelector("img")?.getAttribute("src")).toBe(
    "/branding/ontoscience-symbol.svg",
  );
  expect(providers[1]?.getAttribute("data-model-picker-provider")).toBe("codex-managed");
  expect(providers[1]?.querySelector("img")).toBeNull();

  await page.getByRole("button", { name: "OntoScience", exact: true }).click();
  await expect.element(page.getByRole("option", { name: /Default model/ })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Choose hosted model" }))
    .toHaveTextContent("Codex model");
});

it("locks background scroll on the owning pop-out window instead of the main window", async () => {
  const popout = window.open("about:blank", "", "popup,width=640,height=480");
  if (popout === null) throw new Error("expected pop-out window to open");
  using _popout = { [Symbol.dispose]: () => popout.close() };

  await using _screen = await render(
    createPortal(
      <OwnerWindowContext value={popout}>
        <PortalContainerContext value={popout.document.body}>
          <Picker />
        </PortalContainerContext>
      </OwnerWindowContext>,
      popout.document.body,
    ),
  );

  const trigger = popout.document.querySelector<HTMLButtonElement>(
    'button[aria-label="Choose model"]',
  );
  if (trigger === null) throw new Error("expected model picker trigger in pop-out");
  await act(() => trigger.click());
  const pickerContent = await vi.waitFor(() => {
    const node = popout.document.querySelector<HTMLElement>("[data-model-picker-content]");
    expect(node).not.toBeNull();
    return node!;
  });

  const PopoutWheelEvent = (popout as typeof window).WheelEvent;
  const wheel = (target: EventTarget, Wheel: typeof WheelEvent = PopoutWheelEvent) => {
    const event = new Wheel("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  expect(wheel(popout.document.body)).toBe(true);
  expect(popout.document.body.style.overflow).toBe("hidden");
  expect(wheel(pickerContent)).toBe(false);
  expect(wheel(document.body, WheelEvent)).toBe(false);
  expect(document.body.style.overflow).not.toBe("hidden");

  await act(() => trigger.click());
  await vi.waitFor(() =>
    expect(popout.document.querySelector("[data-model-picker-content]")).toBeNull(),
  );
  expect(wheel(popout.document.body)).toBe(false);
  expect(popout.document.body.style.overflow).toBe("");
});

it("filters mode-specific searches without replacing the saved execution selection", async () => {
  try {
    for (const managed of [true, false]) {
      managedCodexMode = managed;
      const onSelect = vi.fn();
      await using _screen = await render(<HostedPicker onSelect={onSelect} />);
      await page.getByRole("button", { name: "Choose hosted model" }).click();
      // Opening a saved selection must not switch the thread's execution mode.
      expect(onSelect).not.toHaveBeenCalled();
      await page.getByRole("button", { name: "Codex", exact: true }).click();
      const search = page.getByPlaceholder("Search models...");
      await search.fill(managed ? "Local-only" : "Codex model");
      await expect
        .element(page.getByRole("option", { name: managed ? /Local-only model/ : /Codex model/ }))
        .not.toBeInTheDocument();
      await search.fill(managed ? "Codex model" : "Local-only");
      const option = page.getByRole("option", {
        name: managed ? /Codex model/ : /Local-only model/,
      });
      await expect.element(option).toBeVisible();
      await option.click();
      expect(onSelect).toHaveBeenCalledWith(
        ProviderInstanceId.make(managed ? "codex-managed" : "codex-local"),
        managed ? "codex-model" : "local-only",
      );
    }
  } finally {
    managedCodexMode = true;
  }
});
