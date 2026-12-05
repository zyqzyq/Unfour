# Flow Canvas authoring

> Archived 2026-12-05. Completed investigation. Current reference: [Flow regression baseline](../../testing/integration/flow.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/flow-canvas.md).

Updated 2026-09-21. The former opt-in PoC is now the default authoring surface.

## UI and compatibility contract

- Canvas is the main editor. Start configures typed inputs and End explains path
  termination. Selecting a step keeps the Inspector on its current tab.
  Validation links and step insertion open Configuration, including when the
  invalid step is already selected. The Inspector can be
  collapsed. Run inputs use a dialog and History uses a header popover; see
  [Run and history experience](flow-run-experience.md).
- API URL/body and key/value header/query rows, DB parameters, SSH task inputs,
  and predicate operands use structured controls. Advanced JSON remains available
  for existing/custom values. Switching nodes retains incomplete editor drafts.
- Variable Picker offers declared inputs, outputs guaranteed on every path to
  the current step, and probe results in predicates. Search shows the step and
  nested field path. View source and Back navigate between the canvas node and
  the invoking field. See [variable authoring](flow-control-authoring.md).
  The picker preserves JSON Pointer escaping and distinguishes legacy Poll
  output from Wait Until result wrappers.
- Start/End remain virtual. Array order and forward-only connections remain the
  execution contract. Visual positions never change step order or dirty a Flow.
  Manually placed cards retain their coordinates per workspace and Flow.
  Automatic layout keeps nested branches together when a successor is shared.
  See the [shared-successor preview](../../testing/artifacts/flow-shared-successor.png).
- View connections highlights each incoming and outgoing edge and the nodes at
  their ends. Click the toggle again or press Escape in the canvas to exit.
  Selection and viewport stay in place. In a recorded-run view, highlighting
  requires a clean draft at the run's revision. The inspector can still show
  the recorded details of a node removed from the canvas.
  The [recorded branch example](../../testing/artifacts/desktop-interactions/flow-relations.png)
  shows a failed probe leading to a shared successor.
- Click the lightweight + on a connection and choose API / DB / SSH / Condition /
  Wait Until / Wait. Start-to-first-step supports insertion too. Condition ports
  have separate controls near their source, including when both target End.
  There is no toolbar Add step; the connection selector plus step type remain in
  Advanced as a fallback. Only that output is redirected through
  the inserted node. All other ports retain their old destinations, including
  implicit fallthrough. A new Condition sends both branches to the original
  destination until configured otherwise.
- Deletion shows affected incoming paths. Incoming paths become End; deleting
  the first step promotes the next entry. Deletion is blocked while another step
  references its outputs, including nested $ref and text interpolation references.
  At least one step is retained. Graph edits enforce the engine's 100-step limit.
- Graph round trips preserve definition metadata, explicit/implicit/absent next,
  Condition's unused next, legacy Poll shape and opaque extension data. Loading
  and saving does not convert old steps to new kinds or add layout fields.
- Matching saved-run revisions project the existing RunView step statuses onto
  nodes in read-only run viewing mode. Dirty or mismatched revisions hide
  statuses. RunView supplies selected-node details in the same right Inspector;
  cancellation and Back to editor remain visible above the Canvas.
- In the editor, Refresh latest run reloads the saved Flow's run list and shows
  the selected step from the newest record. A skipped step is identified in
  that record. Refreshing keeps incomplete configuration drafts available.
- Manual secret names live in Advanced and are checked against resolved runtime
  inputs (including defaults). Only manual names are sent by the frontend; Rust
  validates them separately and merges schema secrets before persistence, including
  rejected runs. If runtime input validation fails, raw inputs are omitted entirely:
  an unknown manual name cannot establish which innocuously named value is secret.
  Optional absent schema secrets are not treated as manual errors.
- API multipart preflight uses multipart-form-data; Rust uses MULTIPART_BODY_KIND.
  No models, command contracts, migrations, dependencies or scheduling semantics
  were added.

- New failure conditions start with an unconfigured operand and cannot be saved
  or run until completed (or removed). The in operator accepts a literal JSON
  array or a configured `$ref` (the engine resolves the ref, then requires an
  array). Empty `$ref` values and non-array literals stay invalid in structured
  and Advanced editors. Page-level errors link to invalid editors even while
  their Inspector is hidden.
- Chinese Condition ports read 满足 / 不满足; Inspector branches read 满足时 /
  不满足时. Selected failed nodes retain a selection outline and failure border.

## Verification

Commands run from the repository root unless noted. Direct local Node entry points
were used because this machine's pnpm launcher attempted an inaccessible store DB.

- PASS: Flow/i18n Vitest suite (73 tests at this checkpoint).
- PASS: Chromium flow-canvas smoke: inputs, Inspector, refs, Condition insertion,
  save, deletion impact, referenced-node deletion refusal/cancel, drag isolation,
  and independent ordinary / True / False edge insertion (2 browser tests).
- PASS: desktop TypeScript check and Vite production build.
- PASS: changed frontend ESLint, with FlowPage size/complexity warnings.
- PASS: unfour-command-bus Flow tests (18), including real local HTTP/SQLite tests,
  canonical multipart rejection and manual-secret/runtime-name validation.
- PASS: Flow Engine tests (2).
- PASS: Cargo formatting, git diff whitespace check and large-file gate.
- Browser screenshots inspected at test-results/flow-canvas-inspector.png and
  test-results/flow-canvas-branches.png (generated,
  not committed). Native desktop authoring and live SSH were not verified here.

## Remaining UX limits

Large graphs can still require zooming and panning to follow longer connections.
Search can suggest nested field names from a recorded response. For an unseen
field, enter its dot-separated path or use Advanced JSON for literal dots and
complex values. Renaming an input requires updating its references manually.
Undo and redo remain unavailable.
