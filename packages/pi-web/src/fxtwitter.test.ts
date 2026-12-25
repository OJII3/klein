import assert from "node:assert/strict";
import test from "node:test";

import { toFxTwitterApiUrl } from "./index";

test("rewrites X and Twitter status URLs to the FxTwitter API", () => {
  assert.equal(
    toFxTwitterApiUrl("https://x.com/example/status/1234567890123456789"),
    "https://api.fxtwitter.com/2/status/1234567890123456789",
  );
  assert.equal(
    toFxTwitterApiUrl("https://mobile.twitter.com/example/status/123/photo/2"),
    "https://api.fxtwitter.com/2/status/123",
  );
  assert.equal(
    toFxTwitterApiUrl("https://twitter.com/example/status/123/video/1"),
    "https://api.fxtwitter.com/2/status/123",
  );
});

test("rewrites i/web status URLs and short status IDs", () => {
  assert.equal(
    toFxTwitterApiUrl("https://x.com/i/web/status/1234567890123456789"),
    "https://api.fxtwitter.com/2/status/1234567890123456789",
  );
  assert.equal(
    toFxTwitterApiUrl("https://twitter.com/i/web/status/123"),
    "https://api.fxtwitter.com/2/status/123",
  );
  assert.equal(
    toFxTwitterApiUrl("https://x.com/example/status/1"),
    "https://api.fxtwitter.com/2/status/1",
  );
});

test("rejects status IDs longer than 20 digits", () => {
  assert.equal(toFxTwitterApiUrl("https://x.com/example/status/123456789012345678901"), undefined);
});

test("does not rewrite unrelated URLs", () => {
  assert.equal(toFxTwitterApiUrl("https://x.com/example"), undefined);
  assert.equal(toFxTwitterApiUrl("https://example.com/status/123"), undefined);
  assert.equal(toFxTwitterApiUrl("https://not-x.com/example/status/123"), undefined);
  assert.equal(toFxTwitterApiUrl("https://x.com/a/b/c/status/123"), undefined);
});

test("leaves malformed and non-string values untouched", () => {
  assert.equal(toFxTwitterApiUrl("not a url"), undefined);
  assert.equal(toFxTwitterApiUrl("https://"), undefined);
  assert.equal(toFxTwitterApiUrl("https://x.com/example/status/not-a-number"), undefined);
});
