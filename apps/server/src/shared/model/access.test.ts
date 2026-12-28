import assert from "node:assert/strict";
import test from "node:test";

import {
  accessScopeUserId,
  isAccessAllowed,
  isOwnerAccessScope,
  isOwnerScopeWithoutFeatures,
  ownerAccessScope,
  parseAccessScope,
  PUBLIC_ACCESS_SCOPE,
  resolveAccessScopeUserId,
  resolveConversationPrincipal,
  userAccessScope,
} from "./access";

test("access levels allow everyone or owner sessions only", () => {
  assert.equal(isAccessAllowed("allow", false), true);
  assert.equal(isAccessAllowed("allow", true), true);
  assert.equal(isAccessAllowed("owner", false), false);
  assert.equal(isAccessAllowed("owner", true), true);
  assert.equal(isAccessAllowed("deny", false), false);
  assert.equal(isAccessAllowed("deny", true), false);
});

test("access scopes distinguish public, an owner, and a linked user", () => {
  assert.equal(ownerAccessScope("123"), "owner:123");
  assert.equal(userAccessScope("456"), "user:456");
  assert.equal(parseAccessScope("public"), PUBLIC_ACCESS_SCOPE);
  assert.equal(parseAccessScope("owner:123"), "owner:123");
  assert.equal(parseAccessScope("user:456"), "user:456");
  assert.equal(parseAccessScope("owner:"), undefined);
  assert.equal(parseAccessScope("user:"), undefined);
  assert.equal(parseAccessScope("invalid"), undefined);
  assert.equal(parseAccessScope(123), undefined);
  assert.equal(isOwnerAccessScope("owner:123", "123"), true);
  assert.equal(isOwnerAccessScope("owner:123", "456"), false);
  assert.equal(isOwnerAccessScope("user:123", "123"), false);
  assert.equal(isOwnerAccessScope(PUBLIC_ACCESS_SCOPE, "123"), false);
  assert.equal(isOwnerAccessScope(undefined, "123"), false);
  assert.equal(isOwnerAccessScope("owner:123", undefined), false);
});

test("access scopes expose the user that owns the private session", () => {
  assert.equal(accessScopeUserId("owner:123"), "123");
  assert.equal(accessScopeUserId("user:456"), "456");
  assert.equal(accessScopeUserId(PUBLIC_ACCESS_SCOPE), undefined);
  assert.equal(accessScopeUserId(undefined), undefined);
});

test("owner scopes without owner features never grant owner capabilities", () => {
  assert.equal(isOwnerScopeWithoutFeatures("owner:123", false), true);
  assert.equal(isOwnerScopeWithoutFeatures("owner:123", true), false);
  assert.equal(isOwnerScopeWithoutFeatures("user:123", false), false);
  assert.equal(isOwnerScopeWithoutFeatures(PUBLIC_ACCESS_SCOPE, false), false);
  assert.equal(isOwnerScopeWithoutFeatures(undefined, false), false);
  assert.equal(resolveAccessScopeUserId("owner:123", true), "123");
  assert.equal(resolveAccessScopeUserId("owner:123", false), undefined);
  assert.equal(resolveAccessScopeUserId("user:456", false), "456");
  assert.equal(resolveAccessScopeUserId(PUBLIC_ACCESS_SCOPE, true), undefined);
  assert.equal(resolveAccessScopeUserId(undefined, true), undefined);
});

test("resolves conversation capabilities from scope, owner id, and admission", () => {
  assert.deepEqual(
    resolveConversationPrincipal({
      accessScope: ownerAccessScope("123"),
      ownerUserId: "123",
      ownerFeaturesAllowed: true,
    }),
    {
      accessScope: "owner:123",
      ownerFeaturesAllowed: true,
      ownerUserId: "123",
      ownerScopeWithoutFeatures: false,
      hasPrivateScope: true,
    },
  );

  assert.deepEqual(
    resolveConversationPrincipal({
      accessScope: ownerAccessScope("123"),
      ownerUserId: undefined,
      ownerFeaturesAllowed: true,
    }),
    {
      accessScope: "owner:123",
      ownerFeaturesAllowed: false,
      ownerUserId: undefined,
      ownerScopeWithoutFeatures: true,
      hasPrivateScope: true,
    },
  );

  assert.deepEqual(
    resolveConversationPrincipal({
      accessScope: ownerAccessScope("123"),
      ownerUserId: "123",
      ownerFeaturesAllowed: false,
    }),
    {
      accessScope: "owner:123",
      ownerFeaturesAllowed: false,
      ownerUserId: undefined,
      ownerScopeWithoutFeatures: true,
      hasPrivateScope: true,
    },
  );

  assert.deepEqual(
    resolveConversationPrincipal({
      accessScope: userAccessScope("456"),
      ownerUserId: "123",
      ownerFeaturesAllowed: false,
    }),
    {
      accessScope: "user:456",
      ownerFeaturesAllowed: false,
      ownerUserId: undefined,
      ownerScopeWithoutFeatures: false,
      hasPrivateScope: true,
    },
  );

  assert.deepEqual(
    resolveConversationPrincipal({
      accessScope: PUBLIC_ACCESS_SCOPE,
      ownerUserId: "123",
      ownerFeaturesAllowed: true,
    }),
    {
      accessScope: "public",
      ownerFeaturesAllowed: true,
      ownerUserId: "123",
      ownerScopeWithoutFeatures: false,
      hasPrivateScope: false,
    },
  );

  assert.deepEqual(
    resolveConversationPrincipal({
      ownerUserId: "123",
      ownerFeaturesAllowed: false,
    }),
    {
      accessScope: undefined,
      ownerFeaturesAllowed: false,
      ownerUserId: undefined,
      ownerScopeWithoutFeatures: false,
      hasPrivateScope: false,
    },
  );
});
