# dsh-octagon-alerts

A DeepSeek Harness client plugin that plays a short synthesized chime when a
Session changes what it needs from you:

- **needs an answer** (question / plan review) — two rising bell notes
- **needs approval** (permission for a tool call) — three even knocks
- **finished its turn** — a softer descending pair. By default it only plays
  when you are not looking at that Session (window in the background or another
  Session selected); Settings → Sound alerts → When completion chimes can
  switch it to every turn

Each moment picks its own chime: Settings → Sound alerts has one picker per alert
kind, offering eight synthesized presets (Knock, Bell, Soft descent, Arpeggio,
Drop, Deep, Marimba, Pulse) with a **Preview** button and a **Volume** slider per
row (0–200%, where 100% is the default and 200% doubles it). The same preset can
be shared across the three moments or all three can differ, and each moment can
be quieter or louder than the others.

A speaker toggle sits in the Session header utilities, beside the other header
actions. It mutes every Session at once; unmuting plays one confirmation note.
Everything else lives on its own settings page (Settings → Sound alerts): the
mute switch, the three chime rows (preset, volume, preview), the completion
timing, and the on-screen cards.

## On-screen cards

When a Session that is **not** the one you are reading asks for something, a
card appears in the top-right corner of the window, next to the chime:

- it names the Session and why it is waiting (approval, choice, or finished);
- it carries the request itself: the question text for a choice, the reason (or
  the tool, when there is none) for an approval;
- a **Jump to session** button (and the `↗` on a shrunken pill) opens that
  Session and retires the card;
- an approval card can also be answered in place with **Allow once** or
  **Reject**: the card calls the same pending request object the conversation
  uses, so the decision reaches the Host exactly once. A request that is already
  settled, or one that offers no decision path, shows no buttons. Persistent
  grants ("always allow") stay in the conversation, where their scope is chosen;
- a finished-turn card stays whole for four seconds, then shrinks to a small
  pill so it does not cover the conversation you moved on to. During those four
  seconds a green ring drains along the card's own border, so the countdown is
  the border rather than a bar tucked inside it;
- a question that carries a deadline shows the time the framework is already
  counting: `12s left` next to its kind, and a ring that drains with the
  remaining time (amber over the last ten seconds). The clock freezes while you
  type in that Session and reads `Paused`; when it runs out the request settles
  itself and the card leaves;
- a request that carries no deadline (every blocking question and every
  approval) still shows how long it has been waiting — `Waiting 42s` beside its
  kind — so you can tell a fresh request from one you left sitting;
- one card per Session: if that Session asks again before you answer, the newer
  alert takes over the same card instead of stacking a second one;
- opening that Session by any route (a card, the session tree, a shortcut)
  retires its card, and the Session you are currently reading never gets one;
- while the Session panel is on screen no corner card appears at all: the panel
  already lists every waiting Session, and closing the panel brings the cards
  straight back.

Card detail is configurable — *minimal* (title, kind and the actions), *medium* (plus one
line naming what is being asked) or *detailed* (plus an expander with the
read-only request text). The expander names the question and the tool, never the
answer options: those belong to the conversation. With several Sessions waiting you can show one card per
Session (up to three), merge them into one, or keep only the newest. The cards
mount on `document.body` so they stay clickable over the window chrome (an
in-frame overlay sits under a drag row on macOS). The expanded text is read-only
on purpose: the interactive question form belongs to the core question UI, so the
card only points at it instead of re-implementing the answer flow.

## Session panel section

The Session panel (the toggle at the right of the Session header) shows a
**Session alerts** section above the subagents section whenever some Session is
waiting for you. It is the same alert list as the corner cards, in panel form:

- one row per waiting Session: a kind dot, the Session title, and the reason or
  question in one line;
- **Jump** retires that row and opens the Session (it also closes the panel
  overlay when the panel is floating);
- an approval row answers in place with **Allow once** or **Reject**, exactly
  like the card;
- five rows show at once, the rest fold into a `More waiting: N` line;
- when nothing waits the section renders nothing and the panel drops its title,
  so the panel never shows an empty heading. The section ignores the card
  switch: it is a panel view of who needs you, not an overlay;
- a visible panel replaces the corner cards (the panel unmounts its sections
  when it hides, which is exactly the signal the cards listen to), so the same
  alert never shows twice.

The cards and the chimes are separate modules: turning cards off never changes a
chime, muting never hides a card, and a failing card cannot stop the sound. The
preferences are stored in `localStorage` under `dsh:sound-alerts:settings:v1`
and survive reloads. Subagent Sessions stay silent (no chime, no card), and at
most one chime plays per status change (approval > question > completion).

## Requirements

DSH `^0.3.0-rc.1` (`engines.dsh`) — 0.3.0-rc.1 and later 0.3.x from this line.
The Session status table is the Client service `uiSession.sessionStatus`; the
client half reads it with `ctx.get`, so it does not depend on that service being
declared in `inject`. The three `dsh.client.inject` entries are the packages
that provide the slots this plugin draws into (`ui-session`, `ui-conversation`,
`ui-session-status`).

## Install

Install from npm (fastest, served by the registry CDN):

```
dsh plugin add @octagon-teams/dsh-octagon-alerts
```

Or straight from the repository, no registry involved:

```
dsh plugin add github:hexa-center/dsh-octagon-alerts
```

or, from the prebuilt archive attached to the latest release (faster, no source
download):

```
dsh plugin add https://github.com/hexa-center/dsh-octagon-alerts/releases/latest/download/dsh-octagon-alerts.tgz
```

Once the catalog entry is live, Plugin Manager → Plugin Market lists it as
`dsh-octagon-alerts` under Notifications. Installing from a local checkout also
works (`dsh plugin add /path/to/dsh-octagon-alerts`).

### Slow or blocked GitHub

A profile dependency that points at a remote `.tgz` URL is re-resolved with an
HTTP `HEAD` on every install, and DSH runs that install while it boots. Where
`release-assets.githubusercontent.com` is resettable (mainland China, for one),
that `HEAD` turns into a 10s + 60s retry cycle and a slow or failed start.

Install the same archive from a local file instead — it pins the tarball by
path, so startup never touches the network:

```
curl -LO https://github.com/hexa-center/dsh-octagon-alerts/releases/latest/download/dsh-octagon-alerts.tgz
dsh plugin add ./dsh-octagon-alerts.tgz
```

Swap the file and reinstall to update. Keep the file where you put it: the
profile references that exact path.

## How it works

`client.js` subscribes to the Browser-side Session status snapshot
(`running`, `pendingInteraction`, `completionUnread`) — a Client service since
DSH 0.2.3, read with `ctx.get` — and
diffs consecutive snapshots. Audio is synthesized with the Web Audio API,
so no asset files or network requests are involved. A base gain of 3 is applied
to every envelope, so the default 100% is already 1.5× the original level and
200% is another doubling on top of that. The audio graph is primed on
the first click or keystroke, because browsers block audio until the page has
been interacted with.

## Layout

```
package.json                bundle manifest (host row + client half)
cordis.patch.yml            inserts the host row
index.js                    host half (no Host behaviour)
client.js                   browser half: status diff, chime synth, header toggle
locale/{en,zh}.json         plugin card title / description / detail
docs/                       one-image detail page (DETAIL.md, DETAIL.zh.md),
                            preview illustration, release checklist
test/                       Node tests for the diff, voices and toggle semantics
```

## Tests

```
node --test test/client.test.mjs
```

The test stubs React, `AudioContext` and the Cordis context, then drives
`uiSession.sessionStatus` through the real transitions (question, approval,
watched vs. away completions, per-Session guard, mute, subagents, teardown) and
asserts the chime pickers (per-kind preset resolution, unknown-id fallback,
preview), the per-kind volume (envelope scaling, clamping, inaudible at 0%), the
toggle's switch semantics and locale strings.

## License

MIT
