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

## Marketing site removal

The upstream marketing application, its assets, legal pages, testimonials, download
links and deployment jobs have been deleted at the product owner's request. Root
commands, workspace lock importer and check/release tooling no longer reference it.
The documentation app remains independently buildable. User-facing third-party
notices are presented in OntoScience; source LICENSE and TRADEMARK remain with
the independently distributed fork as attribution, not product marketing.

Removal verification: 28 workflow credential/deployment tests and 12 check-changed
helper tests passed; focused static checks passed on the six changed source files.
OntoScience now displays the original T3 copyright and full MIT text in all three
legal-page languages; its five focused notice-page tests passed. Acceptance Case
`page-legal-third-party-notices` remains owned by the existing legal-page journey
(keep, no baseline change). Packaged visual acceptance was not run.
The pre-push check:changed run passed static checks, unused patches, HTML assets,
workflow tests and React compiler checks; it failed formatting on unstaged Web
translations, Desktop catalog freshness, onboarding browser tests and the agent
context budget assertion. Its initial knip failure identified a schema exporter
whose only consumer was the deleted site; that obsolete export was also removed,
and the remaining schema URL was made private. Knip then passed; the focused
project-file parser test also passed.
These broader checks do not constitute a full integration pass.
