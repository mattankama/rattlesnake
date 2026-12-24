/**
 * Rattlesnake — keep the pinned chrome pinned when iOS loses track of it.
 *
 * Namespaced for the same reason store.js is: every file ships as a plain
 * <script> into one shared scope. See tests/js/script-scope.test.js.
 *
 * `position: fixed` is laid out against the *layout* viewport, and what the
 * lifter sees is the *visual* one. They are the same rectangle until the
 * keyboard opens: iOS then slides the visual viewport down inside the layout
 * viewport to show the focused field, and everything pinned rides up the screen
 * by `visualViewport.offsetTop`. Closing the keyboard should take that back to
 * zero. Sometimes it does not (WebKit 297779), and the Complete Session bar is
 * left standing in the middle of the set rows with the rest timer off the top
 * of the screen, wherever the page is scrolled to.
 *
 * So: when the keyboard is down and an offset is still there, push the pinned
 * layer back by exactly that much. On a phone that behaves, the offset is zero
 * and nothing here ever touches the page. See ADR 0007.
 */
(function (root, factory) {
    const exported = factory();
    if (typeof module !== "undefined" && module.exports) module.exports = exported;
    else root.RattlesnakeViewport = exported;
})(typeof self !== "undefined" ? self : globalThis, function () {
"use strict";

/**
 * How long an offset has to outlive the last sign of movement to count as stuck.
 *
 * The keyboard's own offset is not taken back gradually: iOS holds it at full
 * height through the whole closing animation and drops it in one step at the
 * end, measured at up to 680ms after the field loses focus. Anything shorter
 * than that would push the bars down under a keyboard that is still leaving,
 * then snap them back.
 */
const SETTLE_MS = 1000;

/** Shorter than any iPhone keyboard, taller than any toolbar coming or going. */
const KEYBOARD_MIN = 120;

// ---------------------------------------------------------------------------
// The arithmetic — pure
// ---------------------------------------------------------------------------

/** How far down the pinned layer has to be pushed to sit where it belongs. */
function pinShift({ offsetTop, height, scale, pageTop, pageHeight, layoutHeight, editing }) {
    // Zoomed in, an offset is only where the lifter has panned to.
    if (scale > 1.01) return 0;

    // Focus alone is not enough to say the keyboard is up, because a field can
    // outlive its keyboard. Nor is height alone: a viewport stuck at its
    // keyboard-up size is one of the ways this goes wrong.
    if (editing && layoutHeight - height > KEYBOARD_MIN) return 0;

    // Pulled past its own end, the page reports the stretch as an offset. It is
    // the finger's, and it goes when the finger does. The same pull at the top
    // reads below zero.
    const pastEnd = Math.max(0, pageTop + height - pageHeight);

    // Whole pixels, because a steady offset is reported wobbling either side of
    // itself through a scroll.
    return Math.max(0, Math.round(offsetTop - pastEnd));
}

/** Whether this element is one that brings the keyboard up. */
function takesTyping(el) {
    return Boolean(el) && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
}

// ---------------------------------------------------------------------------
// The wiring
// ---------------------------------------------------------------------------

/**
 * Watch the viewport and hold the pinned layer in place.
 *
 * Engaging waits for SETTLE_MS of quiet. Once engaged it follows on the next
 * frame, and lets go on the next frame too, since a correction that outlives
 * the fault would be the same bug pointing the other way.
 */
function bind(win) {
    const vv = win.visualViewport;
    if (!vv) return;

    const doc = win.document;
    const root = doc.documentElement;
    let engaged = false;
    let settling = null;
    let framed = false;

    function paint() {
        const shift = pinShift({
            offsetTop: vv.offsetTop,
            height: vv.height,
            scale: vv.scale,
            pageTop: vv.pageTop,
            pageHeight: root.scrollHeight,
            layoutHeight: root.clientHeight,
            editing: takesTyping(doc.activeElement),
        });
        if (!shift && !engaged) return;

        engaged = shift > 0;
        root.classList.toggle("viewport-stuck", engaged);
        if (engaged) root.style.setProperty("--pin-shift", `${shift}px`);
        else root.style.removeProperty("--pin-shift");
    }

    function check() {
        win.clearTimeout(settling);
        settling = win.setTimeout(paint, SETTLE_MS);

        if (!engaged || framed) return;
        framed = true;
        win.requestAnimationFrame(() => {
            framed = false;
            paint();
        });
    }

    vv.addEventListener("resize", check);
    vv.addEventListener("scroll", check);
    doc.addEventListener("focusin", check);
    doc.addEventListener("focusout", check);
    // Two ways back into the app, either of which can find an offset that was
    // left behind while nothing was running to notice.
    doc.addEventListener("visibilitychange", check);
    win.addEventListener("pageshow", check);
    check();
}

return { pinShift, bind };
});

// Outside the wrapper so that requiring the file in Node binds nothing.
if (typeof window !== "undefined" && window.RattlesnakeViewport) {
    window.RattlesnakeViewport.bind(window);
}
