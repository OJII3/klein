import assert from "node:assert/strict";
import test from "node:test";

import type { DailyToolUsagePoint, ToolUsageStat } from "@klein/webui-api";
import { buildSeries, niceCeil, pickLabelIndices } from "./tool-usage-chart-data";

const daily: DailyToolUsagePoint[] = [
  {
    calls: 5,
    date: "2026-06-01",
    errors: 1,
    tools: { read_file: { calls: 3, errors: 1 }, search: { calls: 2, errors: 0 } },
  },
  {
    calls: 4,
    date: "2026-06-02",
    errors: 0,
    tools: { read_file: { calls: 4, errors: 0 } },
  },
];

const tools: ToolUsageStat[] = [
  {
    calls: 7,
    errors: 1,
    lastCalledAt: "2026-06-02T00:00:00.000Z",
    name: "read_file",
  },
  {
    calls: 2,
    errors: 0,
    lastCalledAt: "2026-06-01T00:00:00.000Z",
    name: "search",
  },
];

test("buildSeries uses totals in overview mode", () => {
  const series = buildSeries(daily, tools, "overview", null);

  assert.deepEqual(
    series.map((line) => ({ id: line.id, values: line.values })),
    [
      { id: "total-calls", values: [5, 4] },
      { id: "total-errors", values: [1, 0] },
    ],
  );
});

test("buildSeries uses top tools in tools mode", () => {
  const series = buildSeries(daily, tools, "tools", null);

  assert.deepEqual(
    series.map((line) => ({ id: line.id, values: line.values })),
    [
      { id: "read_file", values: [3, 4] },
      { id: "search", values: [2, 0] },
    ],
  );
});

test("buildSeries narrows to calls and errors for a selected tool", () => {
  const series = buildSeries(daily, tools, "overview", "read_file");

  assert.deepEqual(
    series.map((line) => ({ label: line.label, values: line.values })),
    [
      { label: "Calls", values: [3, 4] },
      { label: "Errors", values: [1, 0] },
    ],
  );
});

test("niceCeil rounds values up to chart-friendly ticks", () => {
  assert.equal(niceCeil(0), 4);
  assert.equal(niceCeil(3), 5);
  assert.equal(niceCeil(12), 20);
  assert.equal(niceCeil(42), 50);
  assert.equal(niceCeil(75), 100);
});

test("pickLabelIndices spreads labels and keeps both ends", () => {
  assert.deepEqual(pickLabelIndices(0, 8), []);
  assert.deepEqual(pickLabelIndices(3, 8), [0, 1, 2]);

  const indices = pickLabelIndices(30, 8);
  assert.equal(indices[0], 0);
  assert.equal(indices.at(-1), 29);
  assert.ok(indices.length <= 9);
  assert.equal(new Set(indices).size, indices.length);
});
