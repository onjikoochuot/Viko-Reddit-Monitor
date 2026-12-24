# What the app does, and which test guards it

Run everything: `cd dev` then `npm test` (about 15 minutes; nothing touches real data).

"By hand / live only" means no automatic test covers it. Those lines are honest gaps, not passes.

## Login and roles
| Feature | What it should do | Guarded by |
|---|---|---|
| Pages per role | Admin sees all; a manager has no Settings; a member has no planner, team, clients or settings | `e2e/safety.spec.js` each role |
| Database access (`brand_ok`, `member_task`, `piece_ok`) | Staff change only brands they can open; a member only their own tasks | `sql.test.mjs` who may change work |
| Team page permissions, `team-admin`, `my_perms`, `delete_member`, `purge_expelled` | Admin only | by hand / live only |
| `session_start`, `session_ping`, `session_end` | Work time per person | by hand / live only |

## Brands page
| Feature | What it should do | Guarded by |
|---|---|---|
| List, board, grid; light, dark; desktop, phone | No errors, no sideways scrolling, no duplicate buttons | `e2e/pages.spec.js` |
| "Who does the work" filter | Same rule as the planner and the 07:00 plan (`ACC.whoFits`) | `acc.test.mjs` brands by who |
| Pause, resume | Paused brands are hidden and never planned | `pause.spec.js`, `acc.test.mjs` |
| Subreddit and other filters | The page does not jump; the filter works | `filterjump.spec.js`, `subfilter.spec.js` |
| Archive, Trash, restore, Ctrl+K, peek panel | | page opens in `e2e/pages.spec.js`; actions by hand |

## Brand page
| Feature | What it should do | Guarded by |
|---|---|---|
| Paste link, Done (`submit_link`, `open_submit`) | Only real Reddit links; blocked while "Needs changes" | `sql.test.mjs` |
| Undo (`piece_reset`) | Back to not published; a post gives its waiting comments back | `sql.test.mjs` |
| Posted but deleted (`piece_mark_deleted`, `piece_set_status`) | Counts as deleted without a link, never merged with another | `sql.test.mjs` |
| Post removed | Its comments count as deleted, and come back when the post is live again | `sql.test.mjs`, `reports/rules.test.mjs` |
| Needs changes, Resolve (`piece_flag`, `piece_resolve`, `draft_flag`, `draft_resolve`) | Cannot be published until resolved | `sql.test.mjs` |
| Same link twice | The newest stays, the other is kept in `dup_removed` | `sql.test.mjs` |
| Posts with comments, Add work (double click saves once) | | `smoke.spec.js` |
| Open Reddit links, find duplicates in drafts | | `acc.spec.js` |

## Accountability partner
| Feature | What it should do | Guarded by |
|---|---|---|
| Weekly maths, buffer, catch-up, spacing, accounts, parts | | `acc.test.mjs` |
| Choices: types, brands, people, clients, limits | Exactly the chosen brands; "Me" is the person who saved it | `acc.test.mjs`, `acc.spec.js` |
| Make another plan for today | The rest of the ready work, its own plan, times still to come | `acc.test.mjs`, `acc.spec.js` |
| Drag, move, arrange | Plans never mix; a comment stays after its post | `acc.test.mjs`, `acc.spec.js` |
| Remove, Undo | Every comment stays with its own post | `acc.test.mjs`, `acc.spec.js` |
| Edit, Swap, dismiss, trash, push, snooze | A swapped item stays in its own plan | `acc.spec.js` |
| Planner data, saving a plan, alerts (`acc_data`, `acc_save`, `rm_alert`, `rm_alert_ok`) | Only staff and the server timers | `sql.test.mjs` planner data and alerts |
| First load fails | Says so, Try again, and retries by itself | `acc.spec.js` |
| Hide / Show | Remembered on the device | `acc.spec.js` |
| Report reader | Reads messy reports | `reader.test.mjs` |
| Weekly reports (PDF, Word, Excel, Text) | | `acc.spec.js` |
| Reading posts and making files (true progress, green only when done, PDF with real text, Word, text) | `files.js` | `e2e/files.spec.js` |
| 07:00 plan (`acc-plan`) | Same engine file as the website | `acc.test.mjs` same engine |

## Link checker and reports
| Feature | What it should do | Guarded by |
|---|---|---|
| Live or deleted rule (`truthOf`, 3 copies) | Same in the app, the checker and the reports; a changed link starts fresh | `reports/rules.test.mjs` |
| Report pairing, dates, PDF | | `reports/*.test.mjs`, `reports.spec.js` |
| Real Reddit checks (`hyper-service`, `reddit-api`, `member_check_now`) | Stops after 3 confirmed deletions | live only |

## Everything else
| Feature | What it should do | Guarded by |
|---|---|---|
| Downloads box | Progress, Open, choose the folder, never replaces an older file | `e2e/downloads.spec.js` |
| Back, Forward | One Back button; both directions keep working | `e2e/safety.spec.js` |
| 30-second refresh | Never wipes typing | `e2e/safety.spec.js` |
| Harmful text and links | Shown as plain text | `e2e/safety.spec.js`, `smoke.spec.js` |
| Public work link (`open_brand`) | No history, names or notes | `sql.test.mjs`, `e2e/safety.spec.js` |
| Client links (`client_report`, `client_suggest`) | Nothing from the Trash | `sql.test.mjs` |
| Client page weekly report | | `acc.spec.js` |
| Client chat (`client_portal`, `client_msgs`, `client_msg_send`) | | by hand / live only |
| Importer | | `importer.test.mjs`, `import.spec.js` |
| Assistant | Changes only after Confirm | `agent.spec.js`, `acc.spec.js` |
| Installed app (PWA) | | `pwa.spec.js` |
| Find posts, Write a batch, AI answers | Cost money, so not run in tests | live only |
| Desktop app (Tauri) | | by hand; built on GitHub |
