import assert from "node:assert/strict";

import { test } from "bun:test";

import { isValidDiscordUserId, isValidDiscordUsername, normalizeDiscordUsername } from "./user";

test("normalizes Discord usernames", () => {
  assert.equal(normalizeDiscordUsername("  Alice  "), "alice");
  assert.equal(normalizeDiscordUsername("  @Alice  "), "alice");
  assert.equal(normalizeDiscordUsername("@@Alice"), "alice");
  assert.equal(normalizeDiscordUsername("@ Alice"), "alice");
  assert.equal(normalizeDiscordUsername("a@b"), "a@b");
  assert.equal(normalizeDiscordUsername("@@"), "");
});

test("validates Discord usernames", () => {
  assert.equal(isValidDiscordUsername("alice"), true);
  assert.equal(isValidDiscordUsername("a".repeat(100)), true);
  assert.equal(isValidDiscordUsername("Alice_123"), true);
  assert.equal(isValidDiscordUsername(""), false);
  assert.equal(isValidDiscordUsername("a".repeat(101)), false);
  assert.equal(isValidDiscordUsername("has space"), false);
  assert.equal(isValidDiscordUsername("has/slash"), false);
  assert.equal(isValidDiscordUsername("has\\backslash"), false);
});

test("validates Discord user ids", () => {
  assert.equal(isValidDiscordUserId("0"), true);
  assert.equal(isValidDiscordUserId("123456789012345678"), true);
  assert.equal(isValidDiscordUserId(""), false);
  assert.equal(isValidDiscordUserId("a123"), false);
  assert.equal(isValidDiscordUserId("123a"), false);
  assert.equal(isValidDiscordUserId("12-3"), false);
});
