import assert from "node:assert/strict";
import test from "node:test";
import { PRESETS, simulate } from "../lib/simulation";

test("replays the same deterministic pool evidence", () => {
  const config = PRESETS["connection-leak"].config;
  assert.deepEqual(simulate(config), simulate(config));
});

test("a tiny leak eventually turns connection capacity into acquire wait", () => {
  const result = simulate(PRESETS["connection-leak"].config);
  const baseline = result.strategies["default-pool"];
  assert.ok(baseline.leakedConnections > baseline.totalPoolConnections / 2);
  assert.ok(baseline.acquireP95Ms > baseline.databaseQueryP95Ms * 5);
  assert.notEqual(baseline.collapseAtSeconds, null);
});

test("healthy traffic stays below the pool collapse threshold", () => {
  const result = simulate(PRESETS.healthy.config);
  const baseline = result.strategies["default-pool"];
  assert.equal(baseline.collapseAtSeconds, null);
  assert.ok(baseline.errorRatePercent < 0.01);
  assert.equal(baseline.leakedConnections, 0);
});

test("doubling the pool increases the database client footprint", () => {
  const result = simulate(PRESETS["connection-leak"].config);
  const baseline = result.strategies["default-pool"];
  const bigger = result.strategies["bigger-pool"];
  assert.ok(bigger.totalPoolConnections > baseline.totalPoolConnections);
  assert.ok(bigger.databaseFootprintPercent > 100);
  assert.ok(bigger.databaseQueryP95Ms > baseline.databaseQueryP95Ms);
});

test("a short acquire timeout bounds wait and surfaces failures", () => {
  const result = simulate(PRESETS["connection-leak"].config);
  const fastFail = result.strategies["fail-fast"];
  assert.ok(fastFail.acquireP95Ms <= 150);
  assert.ok(fastFail.errorRatePercent > 0);
});

test("bounded admission and reclamation preserve the pool", () => {
  const result = simulate(PRESETS["connection-leak"].config);
  const baseline = result.strategies["default-pool"];
  const bounded = result.strategies["bounded-reclaim"];
  assert.ok(bounded.leakedConnections < baseline.leakedConnections / 20);
  assert.ok(bounded.requestP95Ms < baseline.requestP95Ms);
  assert.ok(bounded.databaseFootprintPercent <= 72);
});
