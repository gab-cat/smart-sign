# Smart Sign: notes for agents

README.md says how everything works. This page is about not waiting. Between 17 December 2026 and 1 January 2027, agents here spent 8.4 hours inside tool calls. 13% of the calls took 84% of that time, and nearly half of it was launching the app.

## Use these

| To | Run | Takes |
| --- | --- | --- |
| Build the app for testing | `source/dev.sh` | 0.1 s unchanged, 1 s for the interface, 2 to 4 s for Swift |
| Check the app still works | `bun source/apptest/run.ts` | 20 to 35 s, 17 cases |
| Try something in the app | `bun source/apptest/run.ts my-case.js` | 3 s and your script |
| Take screenshots | `shot()` and `shots()` in that script | under 1 s each |
| Test Smart Fill's rules | `bun run test` in `web/` | 1 s |
| Check Smart Fill on real forms | `bun run calibrate irs-` in `web/`, then all of them before you finish | 7 to 16 s for all |

`source/build.sh` makes the app people download, for two processors. Don't use it for testing.

## Rules

- **Never sleep to wait for something.** Wait for the thing itself: `until()` in app tests, `wait` for a process, the notification for a background task. Fixed sleeps in commands cost about 37 minutes, the app's own another 25, and they still fail on a busy Mac.
- **Launch once, not once per screenshot.** The slowest calls were loops that started the app 20 to 48 times to change the theme or the window size.
- **Run independent work side by side.** Cases, screenshots and downloads don't depend on each other. For many pages use `xargs -P 4`, not a loop of `curl`. Check `uptime` first, and keep builds one at a time when the load is above 10.
- **One slow step per call.** Ten calls hit their time limit and lost 27 minutes, mostly an edit, a build and a set of tests chained together. Edit in one call and test in the next.
- **Give anything that could hang its own limit**, such as `timeout 60`. Three hung commands sat in the background for 30 minutes each.
- **Don't watch CI in the foreground.** Start `gh run watch` in the background and carry on.
- **Keep test scripts in `source/apptest/cases`, not in a temporary folder.** The first set of cases was lost when its folder was cleared.
- **Tests never touch the person's Mac.** Use the dev copy, made-up names and documents, and never the real clipboard, `/Applications` or `~/Library/Application Support/Smart Sign`.
