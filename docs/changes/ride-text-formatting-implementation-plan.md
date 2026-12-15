# Implementation Plan: Rich Formatting In Ride Text Fields

## Overview

Implement the approved rich-formatting specification as additive, test-driven slices. Existing plain fields remain authoritative; optional application-generated Rich HTML siblings preserve presentation.

## Architecture Decisions

- Normalize regular Telegram messages and Rich Messages into the same `{ text, html }` application DTO.
- Store only validated application-generated HTML, never Telegram entity arrays, Rich Message trees, Markdown, or user-authored HTML.
- Preserve all existing plain parser and service contracts; extend them with optional formatted values.
- Clear stale HTML whenever its plain field is replaced without formatting.
- Use the current Rich HTML announcement path and make truncation markup-aware.

## Task List

### Phase 1: Input foundation

- [x] Task 1: Normalize regular Telegram text and entities
  - Acceptance: supported UTF-16 entity ranges produce escaped, balanced Rich HTML; malformed input degrades to escaped plain text.
  - Verify: focused utility tests, including emoji, nesting, links, dates, and invalid overlaps.
  - Files: one utility and one unit-test file.

- [x] Task 2: Normalize Rich Message blocks
  - Acceptance: supported inline and block nodes produce the same DTO; unsupported or active blocks degrade to text.
  - Verify: focused utility tests for paragraphs, quotes, pre, lists, nesting limits, and unsafe attributes.
  - Files: the normalization utility and its unit tests.

### Checkpoint: Input foundation

- [x] All normalizer tests pass.
- [x] No Telegram framework object crosses into services.

### Phase 2: Command and persistence slice

- [x] Task 3: Preserve formatting in multiline command parameters
  - Acceptance: `/newride`, `/updateride`, and `/dupride` map formatting only from `organizer`, `meet`, and `info` value spans while keeping existing parser behavior.
  - Verify: parser and command-handler tests.
  - Files: parameter helper, base/command handlers, focused tests.

- [x] Task 4: Persist optional HTML siblings and enforce update semantics
  - Acceptance: memory and Mongo mappings round-trip HTML siblings; create/update/duplicate preserve, replace, and clear them correctly; legacy rides remain unchanged.
  - Verify: storage and service tests.
  - Files: storage contract/implementations, service, focused tests.

### Checkpoint: Commands and persistence

- [x] Command, service, and storage tests pass.
- [x] Plain command behavior remains unchanged.

### Phase 3: Wizard slice

- [x] Task 5: Accept formatted regular and Rich Message wizard input
  - Acceptance: create/update/duplicate wizard states preserve paired fields through keep/back and clear both on replacement/skip; Rich Message commands reach existing handlers.
  - Verify: wizard, bot wiring, and scenario tests.
  - Files: bot wiring, wizard/config, prefill handlers, harness/tests.

### Checkpoint: Entry points

- [x] All create, update, and duplicate entry points have automated coverage.
- [x] Old text-only flows still pass.

### Phase 4: Output slice

- [x] Task 6: Render formatted fields in previews and announcements
  - Acceptance: inline fields remain inline, additional-info blocks remain structurally valid, and every synchronized edit preserves formatting.
  - Verify: formatter and ride-message service tests.
  - Files: formatter, ride-message service if transport changes, tests.

- [x] Task 7: Replace unsafe raw HTML truncation
  - Acceptance: output limits preserve Unicode, balanced tags, truncation marker, and ride identifier.
  - Verify: boundary and regression tests.
  - Files: formatting/length utility, formatter, tests.

### Checkpoint: Complete

- [x] Focused suites pass through `scripts/devcontainer-exec.sh`.
- [x] `./run-tests.sh --mode basic` passes.
- [x] `git diff --check` passes.
- [x] Final review covers correctness, simplicity, architecture, security, and performance.
- [ ] Manual live Telegram/client-matrix testing is explicitly reported as performed or still pending.

## Risks And Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| UTF-16 ranges corrupt emoji or nesting | High | Boundary-focused tests and fail-closed plain fallback |
| Rich blocks create invalid nested HTML | High | Separate inline and block serializers with allowlists |
| Plain updates leave stale formatting | High | Central paired-field update helper and service tests |
| Rich commands bypass existing routing | Medium | Thin normalization/dispatch adapter into existing handlers |
| Long output breaks tags or ride lookup | High | Markup-aware truncation that reserves the footer |
| Stored HTML becomes an injection path | High | Application-only generation plus validation before rendering |
| Scope expands to arbitrary Rich Messages | Medium | Explicit unsupported-node degradation and no media/interactions |

## Open Questions

None. Product choices are recorded in the approved specification.
