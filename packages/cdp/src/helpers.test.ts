import assert from "node:assert/strict";
import test from "node:test";

import {
  createClickEvents,
  FOCUSED_EDITABLE_CHECK_EXPRESSION,
  parseClip,
  parseDevToolsActivePort,
  parseKinds,
  parseScale,
  parseSerializedResult,
  selectTarget,
  SERIALIZED_RESULT_KEY,
  SERIALIZE_RESULT_FUNCTION,
  UNPRINTABLE_RESULT_HINT,
  UNPRINTABLE_RESULT_KEY,
  type CdpTarget,
} from "./helpers";

const targets: readonly CdpTarget[] = [
  {
    id: "page-1",
    type: "page",
    title: "Dashboard",
    url: "https://example.test/dashboard",
    webSocketDebuggerUrl: "ws://127.0.0.1/page-1",
  },
  {
    id: "iframe-1",
    type: "iframe",
    title: "Payments",
    url: "https://checkout.example.test/frame",
    webSocketDebuggerUrl: "ws://127.0.0.1/iframe-1",
  },
];

test("reads the port and browser path from DevToolsActivePort", () => {
  assert.deepEqual(parseDevToolsActivePort("9222\n/devtools/browser/abc\n"), {
    port: 9222,
    browserPath: "/devtools/browser/abc",
  });
  assert.deepEqual(parseDevToolsActivePort("9223"), { port: 9223 });
});

test("rejects malformed DevToolsActivePort contents", () => {
  assert.equal(parseDevToolsActivePort(""), undefined);
  assert.equal(parseDevToolsActivePort("not-a-port\n"), undefined);
  assert.equal(parseDevToolsActivePort("0\n"), undefined);
  assert.equal(parseDevToolsActivePort("70000\n"), undefined);
});

test("selects the first target matching type and URL filter", () => {
  assert.equal(selectTarget(targets, { kinds: ["page"] })?.id, "page-1");
  assert.equal(
    selectTarget(targets, { kinds: ["page", "iframe"], filter: "checkout" })?.id,
    "iframe-1",
  );
  assert.equal(selectTarget(targets, { kinds: ["iframe"] })?.id, "iframe-1");
  assert.equal(selectTarget(targets, { kinds: ["page"], filter: "missing" }), undefined);
});

test("parses target kinds and defaults to pages", () => {
  assert.deepEqual(parseKinds(undefined), ["page"]);
  assert.deepEqual(parseKinds("page, iframe"), ["page", "iframe"]);
  assert.deepEqual(parseKinds(""), ["page"]);
});

test("parses screenshot clips and scales", () => {
  assert.deepEqual(parseClip("10,20,300,400"), { x: 10, y: 20, width: 300, height: 400 });
  assert.equal(parseScale(undefined), undefined);
  assert.equal(parseScale("2"), 2);
  assert.throws(() => parseClip("10,20,0,400"), /Width and height must be positive/u);
  assert.throws(() => parseClip("10,20,300"), /Invalid clip/u);
  assert.throws(() => parseScale("0"), /Invalid scale/u);
});

test("parses serialized evaluation results and rejects unserialisable ones", () => {
  assert.deepEqual(parseSerializedResult({ [SERIALIZED_RESULT_KEY]: "hello" }), {
    value: "hello",
  });
  assert.deepEqual(parseSerializedResult({ [UNPRINTABLE_RESULT_KEY]: "a DOM node" }), {
    reason: `${UNPRINTABLE_RESULT_HINT} The result was a DOM node.`,
  });
  assert.deepEqual(parseSerializedResult({}), { reason: UNPRINTABLE_RESULT_HINT });
  assert.match(SERIALIZE_RESULT_FUNCTION, /instanceof Node/u);
  assert.match(SERIALIZE_RESULT_FUNCTION, /a circular reference/u);
});

test("checks that typing targets an editable focused element", () => {
  assert.match(FOCUSED_EDITABLE_CHECK_EXPRESSION, /document\.activeElement/u);
  assert.match(FOCUSED_EDITABLE_CHECK_EXPRESSION, /isContentEditable/u);
  assert.match(FOCUSED_EDITABLE_CHECK_EXPRESSION, /readOnly/u);
  assert.match(FOCUSED_EDITABLE_CHECK_EXPRESSION, /disabled/u);
});

test("builds move, press, and release events for a coordinate click", () => {
  assert.deepEqual(createClickEvents(420, 310), [
    { type: "mouseMoved", x: 420, y: 310, button: "none", buttons: 0 },
    { type: "mousePressed", x: 420, y: 310, button: "left", buttons: 1, clickCount: 1 },
    { type: "mouseReleased", x: 420, y: 310, button: "left", buttons: 0, clickCount: 1 },
  ]);
});
