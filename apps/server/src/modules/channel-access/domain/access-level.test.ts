import assert from "node:assert/strict";
import test from "node:test";

import { isAccessAllowed } from "./access-level";

test("access levels allow everyone or owner sessions only", () => {
  assert.equal(isAccessAllowed("allow", false), true);
  assert.equal(isAccessAllowed("allow", true), true);
  assert.equal(isAccessAllowed("owner", false), false);
  assert.equal(isAccessAllowed("owner", true), true);
  assert.equal(isAccessAllowed("deny", false), false);
  assert.equal(isAccessAllowed("deny", true), false);
});
