/**
 * The pinned chrome, and the offset iOS sometimes forgets to take back.
 *
 * While the keyboard is up, iOS slides the visible part of the page down inside
 * the area `position: fixed` is laid out against, so everything pinned moves up
 * the screen. Closing the keyboard should undo that. When it does not, the
 * Complete Session bar is left standing in the middle of the set rows and the
 * rest timer is off the top of the screen — ADR 0007.
 *
 * Node has no viewport, so `bind` gets a fake one here, along with a clock and
 * a frame queue driven by hand. What these cannot show is what iOS reports, or
 * when; that has to be checked on a phone.
 *
 * Run with: node --test tests/js/
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const { pinShift, bind } = require("../../app/static/js/viewport.js");

// The phone in the bug report: 402x874, with everything pinned 267px too high.
const SCREEN = 874;
const STUCK = 267;
const KEYBOARD = 335;
const PAGE = 2292;

const reading = (over = {}) => ({
    offsetTop: 0,
    height: SCREEN,
    scale: 1,
    pageTop: 700,
    pageHeight: PAGE,
    layoutHeight: SCREEN,
    editing: false,
    ...over,
});

test("pinShift", async (t) => {
    await t.test("is nothing on a healthy viewport", () => {
        assert.equal(pinShift(reading()), 0);
    });

    await t.test("is the whole offset when the keyboard left one behind", () => {
        assert.equal(pinShift(reading({ offsetTop: STUCK })), STUCK);
    });

    await t.test("still corrects when iOS also thinks the keyboard is up", () => {
        // Nothing is focused, so there is no keyboard whatever the height says.
        assert.equal(pinShift(reading({ offsetTop: STUCK, height: SCREEN - KEYBOARD })), STUCK);
    });

    await t.test("leaves the bars alone while someone is typing", () => {
        const typing = reading({ offsetTop: STUCK, height: SCREEN - KEYBOARD, editing: true });
        assert.equal(pinShift(typing), 0);
    });

    await t.test("corrects a field that kept focus after its keyboard went away", () => {
        assert.equal(pinShift(reading({ offsetTop: STUCK, editing: true })), STUCK);
    });

    await t.test("leaves a pinch-zoom alone, where an offset is just panning", () => {
        assert.equal(pinShift(reading({ offsetTop: STUCK, scale: 1.8, height: SCREEN / 1.8 })), 0);
    });

    await t.test("ignores a sub-pixel remainder and a rubber-band overshoot", () => {
        assert.equal(pinShift(reading({ offsetTop: 0.4 })), 0);
        assert.equal(pinShift(reading({ offsetTop: -30 })), 0);
    });

    await t.test("ignores the page being pulled past its own end", () => {
        // A finger holding the overscroll on iOS 27.2: 213px past the bottom,
        // reported as an offset of the same 213px.
        const pageTop = PAGE - SCREEN + 213;
        assert.equal(pinShift(reading({ offsetTop: 213, pageTop })), 0);
    });

    await t.test("corrects only the stuck part when both happen at once", () => {
        const pageTop = PAGE - SCREEN + 100;
        assert.equal(pinShift(reading({ offsetTop: STUCK + 100, pageTop })), STUCK);
    });

    await t.test("holds still while iOS wobbles around one offset", () => {
        // Both reported within one scroll on iOS 27.2, by a page that was not moving.
        assert.equal(pinShift(reading({ offsetTop: 369.984375 })), 370);
        assert.equal(pinShift(reading({ offsetTop: 370.015625 })), 370);
    });
});

/** Something that can be listened to, and told that something happened. */
function emitter(props = {}) {
    const handlers = {};
    return {
        ...props,
        addEventListener: (type, fn) => (handlers[type] ||= []).push(fn),
        emit: (type) => (handlers[type] || []).forEach((fn) => fn()),
        listening: () => Object.keys(handlers).length,
    };
}

/** A window with a viewport, a clock and a frame queue, all worked by hand. */
function makeWindow({ visualViewport } = {}) {
    let now = 0;
    let nextId = 1;
    const timers = new Map();
    let frames = [];

    const classes = new Set();
    const vars = new Map();
    const root = {
        clientHeight: SCREEN,
        scrollHeight: PAGE,
        classList: {
            toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
        },
        style: {
            setProperty: (name, value) => vars.set(name, value),
            removeProperty: (name) => vars.delete(name),
        },
    };
    const vv = visualViewport === null ? undefined : emitter({ offsetTop: 0, pageTop: 700, height: SCREEN, scale: 1 });
    const doc = emitter({ documentElement: root, activeElement: null });

    const win = emitter({
        document: doc,
        visualViewport: vv,
        setTimeout: (fn, ms) => {
            timers.set(nextId, { fn, at: now + ms });
            return nextId++;
        },
        clearTimeout: (id) => timers.delete(id),
        requestAnimationFrame: (fn) => frames.push(fn),
    });

    /** Let `ms` go by, running whatever comes due and painting as it goes. */
    const pass = (ms) => {
        const until = now + ms;
        for (;;) {
            const queued = frames;
            frames = [];
            queued.forEach((fn) => fn());

            const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            timers.delete(due[0]);
            now = due[1].at;
            due[1].fn();
        }
        now = until;
    };
    /** One painted frame, with no time to speak of going by. */
    const frame = () => pass(0);

    return {
        win,
        vv,
        doc,
        pass,
        frame,
        stuck: () => classes.has("viewport-stuck"),
        shift: () => vars.get("--pin-shift"),
    };
}

test("bind", async (t) => {
    /** Type in a field, then close a keyboard that leaves its offset behind. */
    function strand(page) {
        page.doc.activeElement = { tagName: "INPUT", type: "number" };
        page.doc.emit("focusin");
        Object.assign(page.vv, { offsetTop: STUCK, height: SCREEN - KEYBOARD });
        page.vv.emit("resize");
        page.pass(2000);
        assert.equal(page.stuck(), false, "the bars moved while the keyboard was up");

        page.doc.activeElement = null;
        page.doc.emit("focusout");
        page.vv.height = SCREEN;
        page.vv.emit("resize");
    }

    await t.test("changes nothing on a phone that behaves", () => {
        const page = makeWindow();
        bind(page.win);
        page.vv.emit("scroll");
        page.win.emit("pageshow");
        page.pass(5000);
        assert.equal(page.stuck(), false);
        assert.equal(page.shift(), undefined);
    });

    await t.test("puts the bars back once a closed keyboard has left an offset", () => {
        const page = makeWindow();
        bind(page.win);
        strand(page);
        page.pass(2000);
        assert.equal(page.stuck(), true);
        assert.equal(page.shift(), `${STUCK}px`);
    });

    await t.test("waits out an offset that is only the keyboard sliding away", () => {
        const page = makeWindow();
        bind(page.win);

        page.doc.activeElement = { tagName: "INPUT" };
        page.doc.emit("focusin");
        Object.assign(page.vv, { offsetTop: 304, height: SCREEN - 304 });
        page.vv.emit("resize");
        page.pass(2000);

        // Measured on iOS 27.2: nothing is reported while the keyboard slides
        // away, then both numbers go back at once, up to 678ms after the blur.
        page.doc.activeElement = null;
        page.doc.emit("focusout");
        page.pass(678);
        assert.equal(page.stuck(), false, "moved the bars under a closing keyboard");

        Object.assign(page.vv, { offsetTop: 0, height: SCREEN });
        page.vv.emit("resize");
        page.pass(2000);
        assert.equal(page.stuck(), false);
    });

    await t.test("stays out of a finger holding the page past its end", () => {
        const page = makeWindow();
        bind(page.win);
        Object.assign(page.vv, { offsetTop: 191, pageTop: PAGE - SCREEN + 191 });
        page.vv.emit("scroll");
        page.pass(3000);
        assert.equal(page.stuck(), false);
    });

    await t.test("follows a stuck offset on the next frame as it changes", () => {
        const page = makeWindow();
        bind(page.win);
        strand(page);
        page.pass(2000);

        page.vv.offsetTop = 180;
        page.vv.emit("scroll");
        page.frame();
        assert.equal(page.shift(), "180px");
    });

    await t.test("lets go on the next frame once iOS puts itself right", () => {
        const page = makeWindow();
        bind(page.win);
        strand(page);
        page.pass(2000);

        page.vv.offsetTop = 0;
        page.vv.emit("scroll");
        page.frame();
        assert.equal(page.stuck(), false);
        assert.equal(page.shift(), undefined);
    });

    await t.test("lets go when the keyboard comes back up", () => {
        const page = makeWindow();
        bind(page.win);
        strand(page);
        page.pass(2000);

        page.doc.activeElement = { tagName: "INPUT", type: "number" };
        page.vv.height = SCREEN - KEYBOARD;
        page.doc.emit("focusin");
        page.frame();
        assert.equal(page.stuck(), false);
    });

    await t.test("notices an offset that was already there when the page opened", () => {
        const page = makeWindow();
        page.vv.offsetTop = STUCK;
        bind(page.win);
        page.pass(2000);
        assert.equal(page.shift(), `${STUCK}px`);
    });

    await t.test("notices one left behind by a spell in the background", () => {
        const page = makeWindow();
        bind(page.win);
        page.pass(2000);
        page.vv.offsetTop = STUCK;
        page.doc.emit("visibilitychange");
        page.pass(2000);
        assert.equal(page.shift(), `${STUCK}px`);
    });

    await t.test("does nothing at all where there is no visualViewport", () => {
        const page = makeWindow({ visualViewport: null });
        assert.doesNotThrow(() => bind(page.win));
        assert.equal(page.win.listening() + page.doc.listening(), 0);
    });
});
