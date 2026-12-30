# OntoScience Code branding audit

## Scope and current result

Product self-identification is OntoScience Code across Web, desktop, both mobile
clients, CLI/server messages, provider-facing descriptions and user documentation.
Catalogs were regenerated against source without replacing existing translations
with English. Technical identifiers are not product labels.

## Retained references

- LICENSE and TRADEMARK preserve upstream ownership and attribution.
- README explicitly identifies the unofficial fork and disclaims affiliation.
- MCP server names, package namespaces, URI schemes and old profile directory names
  remain contract identifiers. No product version or persisted contract changed.
- T3 Connect remains a separately operated service and must not be relabeled as a
  NeuraEdge service.
- Recorded upstream transcripts remain evidence rather than product marketing.

## Open delivery gaps

- The upstream marketing application contains third-party legal documents,
  testimonials, download links and service promises. Its shared layout now labels
  it as upstream reference content and defaults to noindex. It is not approved as
  the fork marketing site. Replacing it requires reviewed fork-owned content;
  renaming the third-party legal promises would be inaccurate.
- Full app icon export is blocked: the installed Xcode ictool is the asset compiler,
  not the Icon Composer 2 export-capable tool required by export-brand-icons.ts.
  The command exits with IconExportToolResolutionError. No complete desktop/iOS/
  web generated-icon verification is claimed. Android artwork was regenerated
  from the existing OntoScience mark with corrected path bounds.
- No release artifact, installation, or integrated client visual acceptance was
  performed. Source changes alone do not update an installed App.

## Verification

- Web, mobile and desktop source/catalog checks passed.
- Desktop custom frontend, desktop updates, managed policy and MCP presentation:
  46 tests passed, 1 skipped. A mistakenly renamed MCP protocol-label test input
  was corrected to preserve the actual wire identity.
- git diff --check passed after formatting.
- check:changed completed with failures in formatting and both test batches.
  Static checks, knip, GraphQL, HTML assets, i18n, Astro and React compiler passed.
  Test failures include provider maintenance, usage, prompt links and browser tests;
  their attribution is not fully established. Full integration acceptance is not passed.

This commit contains the branding cleanup only. Unrelated onboarding changes
remain outside the commit. Generated icon and integrated acceptance gaps above
remain open.
