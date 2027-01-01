---
paths:
  - 'apps/web/**'
---

# Web (`apps/web`)

- The UI is Refine core 5 with `@refinedev/mantine` (Mantine 5 + Emotion), on React 18 and React Router 7.
- All data goes through the typed oRPC client in `src/lib/api.ts`.
  - A new resource gets a `ResourceAdapter` entry in `src/providers/data-provider.ts`. Parse writes with the core or contract zod schemas.
  - Map `INVALID_CONFIG` issues to Refine field `errors`.
- Live updates use `src/providers/live-provider.ts` over the SSE route. One stream is shared by all subscribers, and oRPC's `ClientRetryPlugin` reconnects it (`retry: Infinity`).
- Forms use `useForm` from `@mantine/form` (Refine's `useForm` for resource CRUD), not one `useState` per field. Put rules in `validate`, render `<form noValidate>` and submit through `form.onSubmit(…, () => focusFirstInvalidField())`; read errors with `fieldError(form.errors, path)`.
- Provider configs are rendered by RJSF 6 with the custom Mantine 5 theme in `src/components/rjsf-theme.tsx`. `@rjsf/mantine` needs Mantine 8, so don't use it.
  - Validation uses Ajv 2020.
  - Use `experimental_defaultFormStateBehavior={{ emptyObjectFields: 'populateRequiredDefaults' }}`.
- Charts use ECharts 6 through `echarts/core` with only the needed charts and components registered, rendered by `echarts-for-react/esm/core`. The CommonJS `lib/` entry breaks under Vite.
- Workflow graphs are laid out by dagre (`src/lib/graph-layout.ts`, left to right), and edges follow dagre's bend points through the `routed` edge type. An edge with a dragged end falls back to a bezier path. Keep `nodeHeight` in step with what `StepNodeView` renders (`components/workflow-canvas/StepNode.tsx`, shared by the read-only `WorkflowGraph` and the editable `WorkflowCanvas`). `EdgeRoute` is a `type`, not an `interface`, because React Flow edge data needs an index signature. React Flow 13 ships its CSS inside `@layer xyflow`, so Mantine 5's unlayered global `svg:not(:root) { overflow: hidden }` wins and clips edges to the first edge's box; `src/styles.css` restores `overflow: visible` on the edge and connection-line SVGs.
  - The editor's graph changes go through the pure functions in `src/lib/workflow-edit.ts` and `useWorkflowEditor`, which records undo history (`src/lib/graph-history.ts`). The canvas never edits form values directly.
  - `/workflows/create?fromJob=<id>` expands a job. `ExpandJob` loads it once and mounts the form with its values, because setting them later would leave the blank graph in the undo history. `&chain=1` leaves out the blank second step.
  - Canvas selection is local state, seeded once from `?node=` or `?edge=`. Don't write it back to the URL: Refine puts query params into the record query, so every change would refetch the record and reset the form.
  - The side-by-side breakpoint for graph and inspector (1600px) is defined once, in `components/workflow-canvas/use-stacked.ts`. `<Controls>` ignores the canvas's `fitViewOptions`, so pass the same options to both.
  - React Flow's `onNodeClick` and `onEdgeClick` also fire for controls inside a node or edge label, including portalled menus and toolbars. Check `isInsideControl` (`src/lib/reveal.ts`) before reacting, and don't scroll on selection changes: starting a drag selects a node too.
  - React Flow deselects a focused node on Escape before document-level hotkeys run. Canvas menus and popovers therefore close through `useEscapeToClose`, a capture-phase window listener that also returns focus.
  - What an approval starts next is worked out in `src/lib/workflow-run.ts`, which mirrors `edgeSatisfied` in core. Keep them in step.
  - The canvas `mod+S` hotkey blurs the focused element and saves on the next tick, so inputs that commit on blur (the step key) land before the submit. It repeats while held and runs before React re-renders, so the edit page locks saving with a ref. Failed saves bump an `invalidAttempt` counter that reselects the first invalid step.
  - React Flow's keyboard selection doesn't fire `onNodeClick`, so the read-only `WorkflowGraph` makes clickable nodes focusable and handles Enter/Space itself.
- Run statuses use the reserved palette `RUN_STATUS_STYLE` from core (wrapped by `src/lib/status.tsx`, and shared with the badges and the charts), and those colours are never reused for categories. Group colours come from `GROUP_SWATCHES`.
- Job and workflow targets, event-source triggers and notification rules are edited with `ConnectedProviderPicker` (`kind` is `target`, `trigger` or `notifier`), which adds the connection and endpoint pickers. With an endpoint picked, it renders the target schema without `required` and `default` (`patchSchema`), so the form only produces overrides.
- Pages are lazy-loaded through `lazyNamed` in `App.tsx`. Keep the initial bundle under 1 MB, and keep `chunkSizeWarningLimit` at 600 kB (the ECharts chunk is the largest). React, React Router and TanStack Query go to a fixed `react-vendor` chunk (`codeSplitting.groups` in `vite.config.ts`); without it, rolldown's automatic chunking folds them into `index` whenever a new lazy page changes the import graph.
- When a CommonJS-only dependency lacks named ESM exports, Vitest and Node can disagree (Vitest uses the `module` field). Check new dependencies by importing the built `dist` in plain Node, as the server does; `rrule.ts` shows the interop pattern.
- Styling: theme tokens live in `src/theme.ts`, and CSS variables `--ct-*` live in `src/styles.css`, with dark mode under `[data-theme='dark']`. The fonts are Hanken Grotesk and JetBrains Mono.
- Before declaring a UI change done, run the dev servers (web on 5173 by default, API on 8080) and screenshot the page in headless Chrome, for example `chrome --headless=new --screenshot=out.png --window-size=1440,1000 http://localhost:5173/`. Put machine-specific ports and the Chrome binary path in your `CLAUDE.local.md`.

## Forms

- Edit pages use `useEditForm` (`components/useEditForm.ts`), never Refine's `useForm` directly. It turns the record query off after the first fetch that completes after mount, because Refine reloads the form, and drops the edits, on every refetch: a rejected save and every live event invalidate the record. Don't latch on cached data, which can hold an old version and cause false conflicts. Refine's `RefreshButton` only invalidates, so it does nothing here: use `ReloadButton`. Pass `key={revision}` to the form fields, so their local state restarts after a reload.
- A version conflict keeps the edits and shows its own notice. The API sends the same 409 for a taken name, so `isVersionConflict` (`lib/edit-record.ts`) checks the message, and its test uses core's `versionConflict`.
- Edit pages add `version: 0` to `initialValues`: Refine's `useForm` only loads fields present there, and the update contracts require `expectedVersion`.
- Stale errors: Mantine's `setFieldValue` clears only the error at that exact path, and most of our setters write to a parent path. Every form with nested values calls `useClearStaleErrors(form)` (`lib/stale-errors.ts`). It imports `@rjsf/utils`, so import it only from lazy pages.
- Required fields: form validators are functions of the provider list (`jobValidator`, `connectionValidator`, `groupValidator`, `workflowValidator`) and use `lib/missing-config.ts`. It reports only missing values (a bare `https://` counts) and must never be stricter than the server. Format checks stay on the server.
- Job form: only Name, When it runs and Where it goes are always visible. The other sections and their error paths are in `pages/jobs/job-values.ts` (`PANEL_PATHS`). Add a new field's path there and give its input an `error` prop.
- Collapsible sections use `useLatchedOpen(invalidIds, form)`: they open on errors and stay open when the errors clear. Don't latch during render, because after a row is removed the old errors point at its neighbour for one render. Use `transitionDuration={0}` so focus lands on the final layout; closed panels are unmounted.
- Save bar: job, connection and group pages spread `stickySaveBar` from `components/page-chrome.tsx`. Don't add a second Save to the header.
- Unsaved changes: `components/UnsavedChangesGuard.tsx` replaces Refine's `UnsavedChangesNotifier`; don't add both. It never blocks replace navigations or `/login`, because sign-out and session expiry go there. Refine disarms the warning on every submit, so create and edit pages call `useWarnAfterRejectedSave(form)`.
- `focusFirstInvalidField` waits up to 20 frames, because server errors render after the mutation callback runs.
- Secrets: use `components/SecretInput.tsx`, not `PasswordInput`, which puts `aria-invalid` on a wrapper div and ignores Enter on its toggle. Secrets read back as `***`, so live validation drops issues on them (`lib/kept-secrets.ts`).
- Hint, error and placeholder styles live in `theme.ts`. MultiSelect styles its own inner input and needs its own override. Write form hints as `size="sm"`.

## Navigation and layout

- `App.tsx` uses a React Router data router with a pathless root route. Don't use a `path: '*'` root: its `*` param ends up in Refine's `meta`, and so in record query keys. `lazyNamed` accepts only components without props.
- Use `components/nav-buttons.tsx`, never Refine's Create, Edit, Show, List or Clone buttons, which nest a button inside a link. Refine's `List`, `Show` and `Edit` inject theirs unless `headerButtons` is passed, so always pass it.
- Tables: wrap in `<TableScroll label="…">` and put `ct-pin` on the `th` and `td` of the identifying column (`ct-pin-name` for long names). Its background is `--ct-table-bg`, the Card colour, which becomes `--ct-surface` inside `.ct-panel`. To keep a nested table as wide as the visible area, give the outer wrapper `containerType: 'inline-size'` and the inner box `position: sticky; left: 0; width: 100cqw`.
- Detail pages use `RecordBreadcrumb` with the record name. List, create, edit and settings pages keep `pageBreadcrumb`.
- Use `providers/router-provider.ts`, not Refine's own router provider, which decodes `to` twice and throws on a literal `%`.
- `/login?to=` goes through `returnPath`, which accepts only paths inside the app. Login trusts the identity only after a successful refetch, because React Query keeps old data after a failed one.
- Mantine 5 turns a hex `color` prop into the primary colour. Use a theme key, `sx` or `DotBadge` (`StepNode.tsx`).
- `treeshake.moduleSideEffects` in `vite.config.ts` drops react-markdown and remark-gfm, which `@refinedev/mantine` imports for its unused MarkdownField. Remove it before using that component.

## Live data and time

- Relative times come from the shared clock (`lib/clock.ts`): `NextFire` or `JobNextFire` for upcoming times, `TimeAgo` for past ones, otherwise `useNow()` with `fromNow(iso, now)`. `timeAgo` treats a time slightly ahead as now, so never use it for an upcoming time.
- Live tables hold their rows while the pointer or focus is inside (`components/useHold.ts`, `lib/held-rows.ts`). A hold must never keep an empty or fully stale list; Refine keeps previous data, so `loading` doesn't reveal a key change. Use one hold per page area: a `RunsTable` nested in a held list gets `live={false}`.
- Live status: "Reconnecting" is published only after `RECONNECT_GRACE_MS`. `shouldRetry` must check `signal.aborted`, because oRPC's retry plugin calls `onRetry` even after a deliberate abort. Vite's proxy doesn't close an SSE response when the API dies, so test stream drops against the server's own build.
- `/runs` and `/runs/failed` render the same `RunList`. `failed-runs` is its own Refine resource, because the menu selects by pathname. `useFailedRunCount` is mounted on every page and must refetch only its own query (`useThrottledRunEvents`), never Refine's `runs` resource. Dismissing publishes no run event, so other tabs rely on its 60 s poll.
- Failed-runs inbox: rows are keyed by job id and `failureKey`. A group counts as news only when its latest run finished after the held page was read; dismissing runs or paging changes `latest` too. Group actions send `finishedTo` from the `asOf` that `GET /runs/failures` returns, never the browser clock. Don't suggest repeating a partial replay: it would replay the same runs again.
- `RunsTable` on a filtered list needs a `key` made from the filters and page, and `live={!tableQuery.isPlaceholderData}`, or it holds rows from the previous query.
- URL filters are text. Parse them in `data-provider.ts` with `UrlBoolean` and `UrlDate` (`lib/url-filters.ts`) and `.catch(undefined)`. Turn a filter off with `undefined`, never `false`, which `getDefaultFilter` turns into `[]`. `filters.permanent` must be a module constant, because an inline array causes a render loop.
- Dashboard links use `lib/run-links.ts` and the `from` returned with the data, never a fresh `windowFor(range)`. Don't promise equal totals: runs are pruned per job, metrics are not.
- ECharts widens a time axis by half a band for bars, which is many hours with one data point, so `containShape` is on only with two or more.
- Recurrence rules are described by `lib/rrule-text.ts` for an allow-list of shapes only, because rrule's `toText()` silently drops parts of many rules. The server's description of an `rrule` trigger is that text, so pages use `triggerSummary` instead (the job form preview still shows it). Import `job-summary.ts` only from lazy pages, to keep `rrule` out of the initial chunk.
