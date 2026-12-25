import assert from "node:assert/strict";
import test from "node:test";

import { pickDefined, whenEnabled } from "./feature-wiring";

test("whenEnabled builds a feature only when its resolved config is enabled", () => {
  let calls = 0;
  const create = () => {
    calls += 1;
    return "built";
  };

  assert.equal(whenEnabled(undefined, create), undefined);
  assert.equal(whenEnabled({ enabled: false }, create), undefined);
  assert.equal(calls, 0);
  assert.equal(whenEnabled({ enabled: true }, create), "built");
  assert.equal(calls, 1);
});

test("whenEnabled passes the enabled config to the builder", () => {
  const built = whenEnabled({ enabled: true, value: 42 }, (config) => config.value);

  assert.equal(built, 42);
});

test("pickDefined omits undefined fields and keeps defined falsy fields", () => {
  assert.deepEqual(pickDefined({ present: 1, missing: undefined, disabled: false, empty: "" }), {
    present: 1,
    disabled: false,
    empty: "",
  });
});
