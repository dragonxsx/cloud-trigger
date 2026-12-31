# UI/UX audit

Status: **findings** · Date: 2026-12-31.

Operator console review of the seeded demo, signed in as `demo`. Desktop 1440×1000 and mobile 390×844, light and dark. Source: live walkthrough plus UI code.

The console is usable for daily operations. Sign-in, job control, failed-run triage, and approval gates all complete. Six high-priority gaps get in the way of debugging and approvals.

| Severity | Count |
| -------- | ----- |
| High     | 6     |
| Medium   | 19    |
| Low      | 11    |
| Total    | 36    |

## What already works

- The shell is consistent: skip link, labeled icon buttons, visible focus, and a mobile drawer that closes after navigation.
- Dashboard KPIs are scannable, success rate has an explanation, and charts include a text summary.
- Failed-run Replay and Dismiss dialogs say what happens next.
- Run detail shows each attempt, the response, and copy controls.
- Job create previews upcoming fire times and turns cron errors into plain language.
- Empty, missing, and access-denied states tell the operator what to do.
- Dark mode and the theme menu persist.

## Findings

| ID  | Severity | Area       | Finding                                                          | Where                                 |
| --- | -------- | ---------- | ---------------------------------------------------------------- | ------------------------------------- |
| H1  | High     | Jobs       | Recent runs can appear empty after opening a job                 | `/jobs/show/:id`                      |
| H2  | High     | Workflows  | Workflow graphs clip the first and last steps                    | Workflow show, run, and editor        |
| H3  | High     | Workflows  | Approve has no confirmation                                      | `/workflows/runs/:id`                 |
| H4  | High     | Workflows  | A run waiting on a person still says Running                     | Workflow show recent runs, run header |
| H5  | High     | Mobile     | Tapping a workflow step on a phone does not reveal the inspector | `/workflows/edit/:id` at 390px        |
| H6  | High     | Forms      | Corrected job URL stays marked invalid                           | `/jobs/create`                        |
| M1  | Medium   | Dashboard  | Late is a dead-end KPI                                           | `/`                                   |
| M2  | Medium   | Dashboard  | Failure counts disagree across Dashboard and the Failed tab      | `/` and `/runs?view=failed`           |
| M3  | Medium   | Dashboard  | Most frequent errors collapse to the same code                   | `/`                                   |
| M4  | Medium   | Dashboard  | Median/p95 KPI and the p95 chart can disagree on first paint     | `/`                                   |
| M5  | Medium   | Dashboard  | 30-day chart axis is hard to read                                | `/`                                   |
| M6  | Medium   | Jobs       | Upcoming times can read as already past                          | Dashboard Next up, job Explain        |
| M7  | Medium   | Runs       | Replay confirmation is inconsistent                              | Failed inbox vs run detail            |
| M8  | Medium   | Runs       | Failed inbox does not scale                                      | `/runs?view=failed`                   |
| M9  | Medium   | Runs       | Copy can put the placeholder “(empty)” on the clipboard          | `/runs/show/:id`                      |
| M10 | Medium   | Forms      | Browser Back can drop unsaved edits                              | Job and workflow editors              |
| M11 | Medium   | Forms      | Save sits far from the work on long forms                        | Job create/edit, connection create    |
| M12 | Medium   | Forms      | Empty connection save reports only the key                       | `/connections/create`                 |
| M13 | Medium   | Workflows  | Shortcut popover ignores Escape                                  | Workflow editor                       |
| M14 | Medium   | Workflows  | Reject dialog uses the step key as a noun                        | `/workflows/runs/:id`                 |
| M15 | Medium   | Access     | Some controls take two Tab stops                                 | Jobs list, login                      |
| M16 | Medium   | Mobile     | Tables hide the columns operators need                           | Jobs, runs, users, audit log at 390px |
| M17 | Medium   | Jobs       | Jobs list cannot filter by health, group, or tag                 | `/jobs`                               |
| M18 | Medium   | Navigation | Failed inbox is buried under Runs                                | Sidebar                               |
| M19 | Medium   | Forms      | Job create is a long expert form with no guided path             | `/jobs/create`                        |
| L1  | Low      | Access     | Login error lingers after switching to API key                   | `/login`                              |
| L2  | Low      | Jobs       | Breadcrumbs say Show instead of the record name                  | Most detail pages                     |
| L3  | Low      | Jobs       | Scheduler decisions sit below a long runs table                  | `/jobs/show/:id`                      |
| L4  | Low      | Jobs       | Schedule column still leaks raw recurrence text                  | `/jobs`                               |
| L5  | Low      | Navigation | Sidebar collapse is forgotten on reload                          | Shell                                 |
| L6  | Low      | Navigation | Live indicator disappears on some pages                          | Header                                |
| L7  | Low      | Navigation | 404 leads with Jobs, not Dashboard                               | Unknown routes                        |
| L8  | Low      | Settings   | Environment placeholder reads as jargon                          | Job, group, and workflow forms        |
| L9  | Low      | Forms      | Helper text is small and grey                                    | Forms across the app                  |
| L10 | Low      | Workflows  | Dark-mode graph nodes get heavy light borders                    | Workflow run graph                    |
| L11 | Low      | Jobs       | Connection test reports the host root                            | `/connections/show/:key`              |

## High

### H1. Recent runs can appear empty after opening a job

- **Where:** `/jobs/show/:id`
- **Impact:** On a first client-side visit, Recent runs showed no rows and a “Show 9 new runs” banner. The job an operator opens to debug looked like it had no history until the banner was clicked.
- **Fix:** Do not freeze the runs table while the first page is still loading or empty. Hold live inserts only after rows are on screen.

### H2. Workflow graphs clip the first and last steps

- **Where:** Workflow show, run, and editor
- **Impact:** At 1440px the `build` and `rollback` nodes were cut off. Fit View recovered the graph but shrank labels to about 6px. The read-only graph sets `fitView` with `minZoom` 0.8, so a wide DAG cannot shrink enough to fit.
- **Fix:** Lower `minZoom` for fit, or start fitted below 0.8 and keep labels readable with a larger canvas.

### H3. Approve has no confirmation

- **Where:** `/workflows/runs/:id`
- **Impact:** Reject and Cancel run open a confirm dialog. Approve posts immediately. A stray click can release a gate that publishes prices or other side effects.
- **Fix:** Confirm Approve with the gate name, what runs next, and a clear confirm label.

### H4. A run waiting on a person still says Running

- **Where:** Workflow show recent runs, run header
- **Impact:** The run badge uses the workflow-run status, which stays Running while a gate waits. The Waiting for approval banner exists only on the run page, so lists hide work that needs a human.
- **Fix:** Show Awaiting approval on the run badge and in recent-run lists whenever a gate is waiting.

### H5. Tapping a workflow step on a phone does not reveal the inspector

- **Where:** `/workflows/edit/:id` at 390px
- **Impact:** The canvas takes the top of the screen and the inspector sits about 1,200px down. After tapping approve, the page stayed at the top, so the tap looked like it did nothing.
- **Fix:** Scroll the inspector into view on selection, or open it as a sheet on small screens.

### H6. Corrected job URL stays marked invalid

- **Where:** `/jobs/create`
- **Impact:** After a bad URL was rejected and then corrected, the field stayed red even though Save succeeded. A valid value looked wrong.
- **Fix:** Clear server field errors as soon as the value changes.

## Medium

### M1. Late is a dead-end KPI

- **Where:** `/`
- **Impact:** Failed or timed out links to the inbox. Late is a large number with no link, even though Runs has a Late only filter.
- **Fix:** Link Late to `/runs` with the late filter, matching the failures link.

### M2. Failure counts disagree across Dashboard and the Failed tab

- **Where:** `/` and `/runs?view=failed`
- **Impact:** The KPI counted finished failures in the selected window. The Failed tab counted unacknowledged failed and timed-out runs, and that number kept climbing. Nothing explained the gap.
- **Fix:** Label each count with its rule, and keep the inbox badge scoped to unhandled runs.

### M3. Most frequent errors collapse to the same code

- **Where:** `/`
- **Impact:** Two different jobs both showed `http_assertion`. The operator cannot tell assertion failures apart without opening each row.
- **Fix:** Show the assertion or message under the code, as the run table already does.

### M4. Median/p95 KPI and the p95 chart can disagree on first paint

- **Where:** `/`
- **Impact:** The 24h KPI read p95 1s while the chart summary said highest 5s. Live data can drift between two reads, and the two widgets do not say they are different measures.
- **Fix:** Use one window for both, and label the chart as highest bucket p95 versus period p95.

### M5. 30-day chart axis is hard to read

- **Where:** `/`
- **Impact:** The 30-day view showed day-of-month ticks with no month. A short demo history left most of the 24h axis empty.
- **Fix:** Include month on multi-week axes, and keep empty ranges visually quiet.

### M6. Upcoming times can read as already past

- **Where:** Dashboard Next up, job Explain
- **Impact:** Next up sometimes showed “a few seconds ago”. Explain said the next run was due at a UTC time that had already passed. Absolute times are UTC even when the job is scheduled in another zone.
- **Fix:** Refresh relative times on a short tick, and show the job timezone beside UTC.

### M7. Replay confirmation is inconsistent

- **Where:** Failed inbox vs run detail
- **Impact:** Bulk Replay asks for confirmation and explains that the endpoint will be called again. Replay on the run page fires immediately.
- **Fix:** Use the same confirm copy on the run page, then open the new run.

### M8. Failed inbox does not scale

- **Where:** `/runs?view=failed`
- **Impact:** Dozens of near-identical rows, no grouping by job or error, and the count grows every minute. Selecting rows wraps the help text and shifts the table. Dismiss lists job names, not which runs.
- **Fix:** Group by job and error, keep the toolbar height stable, and name the selected runs in the confirm dialog.

### M9. Copy can put the placeholder “(empty)” on the clipboard

- **Where:** `/runs/show/:id`
- **Impact:** A truncated body tab contained “(empty)”, and Copy copied that placeholder instead of an empty string or a disabled control.
- **Fix:** Disable copy when there is no body, and keep the truncated label only when content exists.

### M10. Browser Back can drop unsaved edits

- **Where:** Job and workflow editors
- **Impact:** Sidebar links and the in-app Back control warned about unsaved changes. Browser Back left the job editor with no prompt.
- **Fix:** Block history pops while the form is dirty, using the same warning as in-app navigation.

### M11. Save sits far from the work on long forms

- **Where:** Job create/edit, connection create
- **Impact:** The job form is about 2,800px tall. Save is in the header and at the bottom, but not sticky. Connection create has no header Save; the button sat well below a 1,000px viewport.
- **Fix:** Use one sticky save bar on long create and edit pages.

### M12. Empty connection save reports only the key

- **Where:** `/connections/create`
- **Impact:** Only Key said Required. Base URL is prefilled with `https://`, so the client check passes and the server later rejects it with a toast.
- **Fix:** Treat `https://` as empty, and show every missing field on the first save.

### M13. Shortcut popover ignores Escape

- **Where:** Workflow editor
- **Impact:** Escape left the shortcuts popover open. The list also says Ctrl even on a Mac keyboard.
- **Fix:** Close on Escape, and show Cmd on Apple platforms.

### M14. Reject dialog uses the step key as a noun

- **Where:** `/workflows/runs/:id`
- **Impact:** The title read “Reject approve?”, which is the node key, not the gate label.
- **Fix:** Use the step label, for example “Reject Finance approval?”.

### M15. Some controls take two Tab stops

- **Where:** Jobs list, login
- **Impact:** Create is both a link and a button. Each row eye icon is a link wrapping a button. The password reveal control is focusable and `aria-hidden`.
- **Fix:** One focusable element per action, with a visible name.

### M16. Tables hide the columns operators need

- **Where:** Jobs, runs, users, audit log at 390px
- **Impact:** Jobs showed Name and State. Failures in a row and last success were off-screen, with no hint that the table scrolls sideways. Four toolbar buttons consumed most of the width above the jobs table.
- **Fix:** Switch to stacked rows on small screens, or pin Name and show a scroll cue.

### M17. Jobs list cannot filter by health, group, or tag

- **Where:** `/jobs`
- **Impact:** Search is name-only. A job failing 28 times in a row still shows Scheduled. Workflow-step jobs sit in the same list. Operators cannot ask “what is failing?” from the catalog.
- **Fix:** Add filters for state, group, tag, and failing jobs, and mark consecutive failures on the state badge.

### M18. Failed inbox is buried under Runs

- **Where:** Sidebar
- **Impact:** Triage is a primary operator job, but the sidebar has no Failed item and no count. The only persistent path is Dashboard → tiny failures link → Failed tab.
- **Fix:** Put Failed runs in the sidebar with the unhandled count.

### M19. Job create is a long expert form with no guided path

- **Where:** `/jobs/create`
- **Impact:** Basics, schedule, payload, target, notifications, and reliability appear at once. Defaults help, but a first job still asks for provider schemas, connections, and policy vocabulary.
- **Fix:** Offer a short path: name, schedule, connection or URL, then advanced sections collapsed.

## Low

### L1. Login error lingers after switching to API key

- **Where:** `/login`
- **Impact:** A wrong password left “Wrong username or password” on screen after opening API key sign-in. After a failed submit, focus stayed on Sign in.
- **Fix:** Clear the banner when the method changes, and move focus to the alert.

### L2. Breadcrumbs say Show instead of the record name

- **Where:** Most detail pages
- **Impact:** Job, connection, and workflow pages show “Jobs / Show”. Run detail is better and uses the job name and time, but the title is still a long timestamp.
- **Fix:** Put the record name in the breadcrumb.

### L3. Scheduler decisions sit below a long runs table

- **Where:** `/jobs/show/:id`
- **Impact:** Explain is the tool for “why didn’t it run?”, but it is collapsed under recent runs, upcoming times, and the chart.
- **Fix:** Move Explain next to the job state, especially when the job is failing or paused.

### L4. Schedule column still leaks raw recurrence text

- **Where:** `/jobs`
- **Impact:** Month-end close showed Custom recurrence with an RRULE fragment. Cron jobs hide the expression behind a tooltip, which is better, but recurrence jobs do not get a plain-language summary.
- **Fix:** Describe RRULE in the same plain language as cron.

### L5. Sidebar collapse is forgotten on reload

- **Where:** Shell
- **Impact:** Collapsing the rail helps dense tables, but a reload expands it again. A small scrollbar nub appears on the collapsed rail.
- **Fix:** Persist the collapsed preference, and hide overflow on the rail.

### L6. Live indicator disappears on some pages

- **Where:** Header
- **Impact:** The Live badge is hidden until a page needs the stream, so create-connection looked disconnected. It also flashed Reconnecting once while switching theme.
- **Fix:** Keep a stable live status in the header, including paused and reconnecting.

### L7. 404 leads with Jobs, not Dashboard

- **Where:** Unknown routes
- **Impact:** The page is clear, but the primary button is Go to jobs. Dashboard is the third, quieter action.
- **Fix:** Make Dashboard the primary recovery action.

### L8. Environment placeholder reads as jargon

- **Where:** Job, group, and workflow forms
- **Impact:** The empty environment field says “Base connection configs” instead of “No environment” or “Use the base connection”.
- **Fix:** Use operator language in the placeholder.

### L9. Helper text is small and grey

- **Where:** Forms across the app
- **Impact:** Hints under fields are about 10–12px and dimmed, which is hard to read on a dense form.
- **Fix:** Raise hint size and contrast to the body text scale.

### L10. Dark-mode graph nodes get heavy light borders

- **Where:** Workflow run graph
- **Impact:** Succeeded nodes kept a bright border in dark mode, which fights the status color.
- **Fix:** Use theme tokens for node borders in both schemes.

### L11. Connection test reports the host root

- **Where:** `/connections/show/:key`
- **Impact:** Test connection said the host answered HTTP 200, not the configured `/v1` address. The heading and button also repeat “Test connection”.
- **Fix:** Test the configured base URL, and use one label.

## Area notes

### Dashboard

The first screen answers “is the fleet healthy?” with runs, success rate, latency, and late counts. Failures are one click away. Late, SLA language, and error grouping still make the operator do extra work to start triage.

### Jobs and runs

The jobs table is dense and useful once you know the columns. Health is split across State, last success, and a red failure count, so a failing job can still look Scheduled. Run detail is the strongest debugging surface in the product.

### Workflows

The graph, legend, and approval banner are the right model. Clipped nodes, a Running label on a waiting run, and an unconfirmed Approve undercut that model at the moment a person has to act.

### Forms and settings

Validation, upcoming-run preview, and confirm dialogs are careful. Long forms, save placement, and connection defaults still assume the operator already knows the product. Settings pages are consistent with the rest of the shell.

### Mobile and keyboard

Pages themselves do not overflow, and the hamburger nav works. Wide tables hide the operational columns. Keyboard access is mostly present, with a few duplicate tab stops and a skip-link target that removes the main outline.

## Suggested order

| Order | Change                                                     | Why first                            |
| ----- | ---------------------------------------------------------- | ------------------------------------ |
| 1     | Stop freezing an empty recent-runs table                   | Debug pages must show history        |
| 2     | Fit workflow graphs and label waiting runs                 | Approvals are time-sensitive         |
| 3     | Confirm Approve and run-page Replay                        | These actions call real endpoints    |
| 4     | Reveal the mobile inspector and table columns              | Phone use is currently a hunt        |
| 5     | Clear stale field errors and tighten connection validation | Forms should tell the truth          |
| 6     | Add job health filters and a Failed nav item               | Triage should start from the catalog |

## Walkthrough notes

Demo data was left running. Destructive actions were cancelled during the walkthrough, except one Run now, one pause/resume, and one replay. A temporary job named `UX audit temp` was created and deleted.
