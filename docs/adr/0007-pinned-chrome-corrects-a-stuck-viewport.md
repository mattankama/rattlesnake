# 0007 — Pinned chrome corrects for a viewport iOS leaves stuck

- **Status:** Accepted
- **Date:** 2026-12-23

## Context

The `Complete Session` bar was repeatedly found partway up the screen, standing over the set
rows, and would not go back. The screenshot shows the rest timer missing as well. That is the
useful clue: both bars were displaced by the same 267px, one into the middle of the screen and
the other off the top of it. Nothing had moved the footer. Everything pinned had moved.

`position: fixed` is laid out against the layout viewport, while the lifter sees the visual one.
When the keyboard opens, iOS slides the second down inside the first to show the focused field,
and pinned elements ride up the screen by `visualViewport.offsetTop`. On a 402×874 phone with
the app installed, that is anywhere from 0 to 370px. With the keyboard up, the session screen
looks exactly like the screenshot, minus the keyboard.

Closing the keyboard is supposed to take the offset back to zero.
[WebKit 297779](https://bugs.webkit.org/show_bug.cgi?id=297779) records iOS 26 failing to. Apple
called it a bug in a system component, and 26.1 fixed it for some people and not for others.
This app is unusually exposed, because every weight and every rep count opens the keyboard.

**What was and was not reproduced.** On the iOS 27.2 simulator the displacement appears whenever
the keyboard is up, but every way of closing it that was tried recovered properly. The offset
sticking is therefore inferred from the screenshot's geometry and the WebKit report, not
observed here. The correction was checked on the simulator against a real offset instead: with
the keyboard up and focus hidden from the page, iOS reports 370px with nothing being edited,
which is the same state, and both bars returned to exactly where they sit on a healthy screen.

## Decision

**When the keyboard is down and an offset remains, push the pinned layer back by that offset.**
`viewport.js` reads `visualViewport.offsetTop` and, only while it is wrong, sets a class and a
distance that one rule in `style.css` applies to everything pinned.

1. **It is inert on a phone that behaves.** With no offset there is no class, no property, and
   no transform. That is what makes it safe to ship against a fault we cannot summon on demand.

2. **Typing is left exactly as it was.** A field with focus and a viewport shortened by a
   keyboard means the offset is legitimate. Both are required: a field can keep focus after its
   keyboard has gone, which locking the phone does, and a viewport can be stuck at its
   keyboard-up height with nothing focused.

3. **It waits a second before engaging.** iOS holds the full offset through the keyboard's closing
   animation and drops it in one step, measured at 240–680ms after the blur. Engaging sooner
   would shove the bars down and snap them back on every ordinary edit. Letting go has no such
   wait: it happens on the next frame.

4. **Overscroll is subtracted.** Holding the page pulled past its bottom reports the stretch as
   an offset too, 213px of it in testing, and held for a second it is indistinguishable from the
   fault by `offsetTop` alone. How far the viewport sits beyond the end of the document says how
   much of the offset is the finger's.

5. **It covers `.pager` too.** Home and Progress are pinned the same way, and a stuck offset has
   been reported to survive navigation, so typing in the routine editor could displace them.

## Alternatives considered

- **Nudge the scroll by a pixel after the keyboard closes.** The usual advice. Rejected on the
  evidence: the scroll indicator is visible in the screenshot, so the page had just been
  scrolled by far more than a pixel and the bar was still displaced.
- **Scroll the exercise list inside its own container and pin nothing.** This removes the
  dependence on the layout viewport altogether, and is where to go if `offsetTop` ever turns out
  to read zero while the bars are displaced. Not taken now because it is a much larger change:
  `reorder.js` scrolls the window, iOS's tap-the-status-bar-to-go-to-the-top works on the page
  scroller, and the document can still be left scrolled by the keyboard.
- **`position: sticky`.** The same viewport and the same bug; the WebKit report describes it with
  a sticky header.
- **Correct while typing as well,** so that the timer stays visible above the keyboard. It works,
  but it is a design change rather than a fix, and iOS reports the offset late enough during a
  scroll that the bars could be seen to lag.

## Consequences

- A new `position: fixed` element has to be added to the `.viewport-stuck` rule, or it will be
  the one thing left behind.
- If the bars are ever displaced again, the first thing to read is `visualViewport.offsetTop`
  while it is happening. Non-zero means this has a gap. Zero means the second alternative.
- It can be deleted, file and rule together, once WebKit's fix is old enough that no phone in
  use predates it.
