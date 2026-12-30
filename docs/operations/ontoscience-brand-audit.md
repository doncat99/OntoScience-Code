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
The original pre-push check failed on catalog freshness/formatting, onboarding
browser fixtures and the agent-context measurement snapshot. An isolated checkout
reproduced all three failures in committed HEAD; they were not caused solely by
unstaged translations. Comparing the same checks at `3eb12afead` (before branding),
`f97ea55e31` (before marketing removal) and `554ac80538` established:

- Before branding: catalogs and format passed; onboarding had 18 failures and the
  MCP measurement already exceeded its snapshot by 711 bytes.
- After branding: the same onboarding failures persisted; source/catalog drift
  and formatting failed; branding added 54 Claude, 81 Codex and 36 MCP bytes.
- Marketing removal introduced none of these failures. Its obsolete schema
  exporter was removed and knip passed.

Onboarding fixtures now use the current local instance IDs, including their auth
and install operation identities, and derive drivers through the contract helper.
The original behavioral assertions remain. Catalogs are generated from source,
with existing localized messages carried to changed hashes; English articles were
corrected in source rather than by hand-editing the generated English catalog.

The measured snapshot is 7,022 Claude instruction bytes, 8,840 Codex context bytes
and 66,236 MCP tool-list bytes. The earlier 711-byte MCP growth consists of the
runtime-request response tool (675 bytes plus its list separator) and the optional
threadContext schema field (35 bytes). The snapshot was aligned to these existing
production inputs; no model-facing instructions/tools or budget CI policy were
changed in this repair. Any PR increasing the snapshot against its base still
requires the existing agent-context-increase approval label. Model evals were not
run for this fixture/catalog/measurement repair; it provides no new model-behavior
acceptance evidence for those earlier tool changes.

Focused onboarding verification: 27/27 browser tests passed. Web, Mobile and
Desktop catalog checks passed. The repair's check:changed selection passed format,
static checks, knip, GraphQL generation, i18n, six test files and React Compiler.
These checks are supporting evidence, not a full-suite or packaged-App claim.
No product/data version, persisted state, acceptance pass criterion or UI layout
changed; no new product Acceptance Case is required for this repair.

The wider branding comparison also exposed an artifact-test type import that
required an ignored dist/index.js before a clean source checkout could typecheck.
The test now resolves types from the canonical shipped public declarations and
loads the generated artifact by URL at runtime. Source checks passed with dist
physically absent; both UI entries were then built and all 11 artifact tests
passed. Runtime assertions still require the built files. The wider 236-file
Vitest selection reached the ad hoc 180-second batch budget; its outcome is not
a pass. Smaller batches with the same file selection retain diagnostic output.
