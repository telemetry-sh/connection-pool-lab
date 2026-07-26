"use client";

import type { CSSProperties } from "react";
import { useMemo, useState } from "react";
import {
  PRESETS,
  formatMs,
  formatNumber,
  formatPercent,
  simulate,
  type PresetKey,
  type SimulationConfig,
  type StrategyKey,
} from "../lib/simulation";

const STRATEGY_ORDER: StrategyKey[] = [
  "default-pool",
  "bigger-pool",
  "fail-fast",
  "bounded-reclaim",
];

const QUERY = `SELECT
  request_id,
  route,
  pool_wait_ms,
  query_ms,
  pool_connection_id,
  checkout_age_ms,
  outcome
FROM db_request_events
WHERE pool_wait_ms > query_ms * 5
   OR outcome = 'pool_timeout'
ORDER BY pool_wait_ms DESC
LIMIT 25;`;

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = formatNumber,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}) {
  const progress = ((value - min) / (max - min)) * 100;

  return (
    <label className="slider">
      <span className="slider-title">
        <span>{label}</span>
        <strong>{format(value)}</strong>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ "--progress": `${progress}%` } as CSSProperties}
      />
      <span className="slider-range" aria-hidden="true">
        <span>{format(min)}</span>
        <span>{format(max)}</span>
      </span>
    </label>
  );
}

function PoolSchematic({
  slots,
  databaseActive,
  databaseMax,
  queueDepth,
}: {
  slots: ReturnType<typeof simulate>["connectionSlots"];
  databaseActive: number;
  databaseMax: number;
  queueDepth: number;
}) {
  const visibleQueue = Math.min(12, Math.max(2, Math.ceil(queueDepth / 80)));

  return (
    <div className="pool-schematic" aria-label="Application connection pool state">
      <div className="request-queue">
        <span className="schematic-label">waiting requests</span>
        <div className="queue-dots">
          {Array.from({ length: visibleQueue }, (_, index) => (
            <i style={{ "--dot-delay": `${index * 45}ms` } as CSSProperties} key={index} />
          ))}
          {queueDepth > 0 ? <b>+{formatNumber(queueDepth)}</b> : null}
        </div>
      </div>

      <div className="pipe-arrow" aria-hidden="true">
        <span />
        <b>checkout()</b>
      </div>

      <div className="pool-box">
        <div className="pool-box-heading">
          <span>app-01 / pool</span>
          <span>{slots.length} slots</span>
        </div>
        <div className="slot-grid">
          {slots.map((slot) => (
            <span
              className={`connection-slot is-${slot.state}`}
              title={`connection ${slot.id}: ${slot.state}${
                slot.ageSeconds > 0 ? ` · ${slot.ageSeconds}s` : ""
              }`}
              key={slot.id}
            >
              {String(slot.id).padStart(2, "0")}
            </span>
          ))}
        </div>
        <div className="slot-legend">
          <span><i className="busy" /> busy</span>
          <span><i className="idle" /> idle</span>
          <span><i className="leaked" /> retained</span>
        </div>
      </div>

      <div className="pipe-arrow to-database" aria-hidden="true">
        <span />
        <b>query()</b>
      </div>

      <div className="database-node">
        <div className="database-disc" />
        <strong>DB</strong>
        <span>
          {formatNumber(databaseActive)} / {formatNumber(databaseMax)}
        </span>
        <small>active connections</small>
      </div>
    </div>
  );
}

function TimelineChart({
  timeline,
  timeoutMs,
}: {
  timeline: ReturnType<typeof simulate>["strategies"]["default-pool"]["timeline"];
  timeoutMs: number;
}) {
  const maxWait = Math.max(timeoutMs, ...timeline.map((point) => point.acquireP95Ms));
  const maxQueue = Math.max(1, ...timeline.map((point) => point.queueDepth));

  return (
    <div className="timeline-chart" aria-label="Pool utilization and acquire wait over time">
      <div className="chart-y-labels">
        <span>{formatMs(maxWait)}</span>
        <span>{formatMs(maxWait / 2)}</span>
        <span>0</span>
      </div>
      <div className="chart-field">
        <div className="timeout-rule">
          <span>acquire timeout</span>
        </div>
        {timeline.map((point) => {
          const waitBottom = Math.min(96, (point.acquireP95Ms / maxWait) * 100);
          const queueOpacity =
            point.queueDepth === 0 ? 0 : 0.18 + (point.queueDepth / maxQueue) * 0.58;
          return (
            <div className="time-column" key={point.second}>
              <span
                className="utilization-bar"
                style={{
                  "--utilization": `${Math.max(
                    2,
                    point.poolUtilizationPercent,
                  )}%`,
                  "--queue-opacity": queueOpacity,
                } as CSSProperties}
              />
              <i
                className="wait-point"
                style={{ "--wait-bottom": `${waitBottom}%` } as CSSProperties}
              />
              {point.second % 30 === 0 ? <small>{point.second}s</small> : null}
            </div>
          );
        })}
      </div>
      <div className="chart-legend">
        <span><i className="util-key" /> pool utilization</span>
        <span><i className="wait-key" /> acquire p95</span>
        <span>darker = deeper queue</span>
      </div>
    </div>
  );
}

export default function ConnectionPoolLab() {
  const [preset, setPreset] = useState<PresetKey>("connection-leak");
  const [config, setConfig] = useState<SimulationConfig>({
    ...PRESETS["connection-leak"].config,
  });
  const [strategyKey, setStrategyKey] =
    useState<StrategyKey>("default-pool");
  const [runNumber, setRunNumber] = useState(1);

  const result = useMemo(() => simulate(config), [config]);
  const baseline = result.strategies["default-pool"];
  const strategy = result.strategies[strategyKey];
  const latestPoint = baseline.timeline[baseline.timeline.length - 1];
  const traceTotal =
    strategy.acquireP95Ms + strategy.databaseQueryP95Ms + 14;
  const acquireShare = (strategy.acquireP95Ms / Math.max(1, traceTotal)) * 100;
  const queryShare =
    (strategy.databaseQueryP95Ms / Math.max(1, traceTotal)) * 100;
  const appShare = Math.max(2, 100 - acquireShare - queryShare);

  function updateConfig<K extends keyof SimulationConfig>(
    key: K,
    value: SimulationConfig[K],
  ) {
    setConfig((current) => ({ ...current, [key]: value }));
  }

  function choosePreset(key: PresetKey) {
    setPreset(key);
    setConfig({ ...PRESETS[key].config });
  }

  function replay() {
    setConfig((current) => ({ ...current, seed: current.seed + 29 }));
    setRunNumber((current) => current + 1);
    void fetch("/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        lab: "connection-pool",
        preset,
        strategy: strategyKey,
      }),
    }).catch(() => undefined);
  }

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="https://telemetry.sh">
          telemetry<span>.sh</span>
        </a>
        <span className="lab-id">SYS / POOL-01</span>
        <span className="live-status"><i /> deterministic replay</span>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Connection Pool Lab · run {String(runNumber).padStart(2, "0")}</p>
          <h1>
            THE DATABASE
            <br />
            IS FAST.
            <br />
            <em>THE POOL ISN’T.</em>
          </h1>
          <p className="hero-lede">
            Requests spend {formatMs(baseline.acquireP95Ms)} waiting for a{" "}
            {formatMs(baseline.databaseQueryP95Ms)} query. The missing time is
            not in the database—it is parked outside the pool.
          </p>
          <div className="hero-actions">
            <a href="#workbench">Open the valve ↓</a>
            <button type="button" onClick={replay}>Replay workload</button>
          </div>
        </div>

        <div className="hero-schematic">
          <div className="schematic-header">
            <div>
              <span>pool acquire p95</span>
              <strong>{formatMs(baseline.acquireP95Ms)}</strong>
            </div>
            <div>
              <span>database query p95</span>
              <strong>{formatMs(baseline.databaseQueryP95Ms)}</strong>
            </div>
            <div>
              <span>pool errors</span>
              <strong>{formatPercent(baseline.errorRatePercent)}</strong>
            </div>
          </div>
          <PoolSchematic
            slots={result.connectionSlots}
            databaseActive={Math.round(
              Math.min(
                config.databaseMaxConnections,
                config.requestsPerSecond * (config.queryMs / 1000),
              ),
            )}
            databaseMax={config.databaseMaxConnections}
            queueDepth={latestPoint.queueDepth}
          />
          <div className="schematic-footer">
            <span>{formatNumber(baseline.leakedConnections)} retained connections</span>
            <span>database health: nominal</span>
          </div>
        </div>
      </section>

      <section className="signal-strip">
        <span>query_ms is not request_ms</span>
        <i>→</i>
        <span>pool wait is application latency</span>
        <i>→</i>
        <span>every checkout needs an owner</span>
      </section>

      <section className="workbench" id="workbench">
        <aside className="controls">
          <div className="section-mark">01 / workload</div>
          <h2>Starve the pool.</h2>
          <p>
            Tune traffic, lease duration, pool footprint, and the tiny fraction
            of connections that never come home.
          </p>

          <div className="presets">
            {(Object.keys(PRESETS) as PresetKey[]).map((key) => (
              <button
                className={preset === key ? "is-active" : ""}
                type="button"
                onClick={() => choosePreset(key)}
                key={key}
              >
                <span>{PRESETS[key].label}</span>
                <small>{PRESETS[key].eyebrow}</small>
              </button>
            ))}
          </div>

          <div className="slider-stack">
            <Slider
              label="Requests / second"
              value={config.requestsPerSecond}
              min={100}
              max={1400}
              step={10}
              onChange={(value) => updateConfig("requestsPerSecond", value)}
            />
            <Slider
              label="Pool / instance"
              value={config.poolSizePerInstance}
              min={4}
              max={48}
              step={1}
              onChange={(value) => updateConfig("poolSizePerInstance", value)}
            />
            <Slider
              label="App instances"
              value={config.appInstances}
              min={1}
              max={12}
              step={1}
              onChange={(value) => updateConfig("appInstances", value)}
            />
            <Slider
              label="Database max connections"
              value={config.databaseMaxConnections}
              min={20}
              max={240}
              step={5}
              onChange={(value) => updateConfig("databaseMaxConnections", value)}
            />
            <Slider
              label="Query duration"
              value={config.queryMs}
              min={5}
              max={240}
              step={1}
              format={formatMs}
              onChange={(value) => updateConfig("queryMs", value)}
            />
            <Slider
              label="Long transactions"
              value={config.longTransactionPercent}
              min={0}
              max={25}
              step={1}
              format={(value) => `${value}%`}
              onChange={(value) => updateConfig("longTransactionPercent", value)}
            />
            <Slider
              label="Leak rate"
              value={config.leakRatePercent}
              min={0}
              max={0.3}
              step={0.01}
              format={(value) => `${value.toFixed(2)}%`}
              onChange={(value) => updateConfig("leakRatePercent", value)}
            />
            <Slider
              label="Acquire timeout"
              value={config.acquireTimeoutMs}
              min={100}
              max={3000}
              step={50}
              format={formatMs}
              onChange={(value) => updateConfig("acquireTimeoutMs", value)}
            />
          </div>
        </aside>

        <div className="timeline-panel">
          <div className="panel-heading">
            <div>
              <div className="section-mark">02 / pressure over time</div>
              <h2>Capacity leaves one lease at a time.</h2>
            </div>
            <div className="collapse-badge">
              <span>collapse begins</span>
              <strong>
                {baseline.collapseAtSeconds === null
                  ? "not reached"
                  : `T+${baseline.collapseAtSeconds}s`}
              </strong>
            </div>
          </div>

          <TimelineChart
            timeline={baseline.timeline}
            timeoutMs={baseline.acquireTimeoutMs}
          />

          <div className="timeline-stats">
            <div>
              <span>peak pool utilization</span>
              <strong>{formatPercent(baseline.peakPoolUtilizationPercent)}</strong>
            </div>
            <div>
              <span>peak waiter queue</span>
              <strong>{formatNumber(baseline.peakQueueDepth)}</strong>
            </div>
            <div>
              <span>throughput delivered</span>
              <strong>{formatNumber(baseline.throughputRps)} rps</strong>
            </div>
            <div>
              <span>leases never returned</span>
              <strong>{formatNumber(baseline.leakedConnections)}</strong>
            </div>
          </div>
        </div>
      </section>

      <section className="strategies">
        <div className="section-heading">
          <div>
            <div className="section-mark">03 / interventions</div>
            <h2>Four ways to touch the valve.</h2>
          </div>
          <p>
            The request rate and query mix stay fixed. Only connection
            management changes.
          </p>
        </div>

        <div className="strategy-grid">
          {STRATEGY_ORDER.map((key, index) => {
            const item = result.strategies[key];
            const selected = strategyKey === key;
            return (
              <button
                type="button"
                className={`strategy-card ${selected ? "is-selected" : ""}`}
                style={{ "--accent": item.accent } as CSSProperties}
                onClick={() => setStrategyKey(key)}
                aria-pressed={selected}
                key={key}
              >
                <span className="strategy-index">0{index + 1}</span>
                <span className="strategy-eyebrow">{item.eyebrow}</span>
                <strong>{item.label}</strong>
                <span className="strategy-primary">
                  {formatMs(item.requestP95Ms)}
                  <small>request p95</small>
                </span>
                <span className="strategy-metrics">
                  <span>{formatPercent(item.errorRatePercent)} errors</span>
                  <span>{formatNumber(item.totalPoolConnections)} clients</span>
                </span>
              </button>
            );
          })}
        </div>

        <div
          className="strategy-detail"
          style={{ "--accent": strategy.accent } as CSSProperties}
        >
          <div className="strategy-copy">
            <span>selected intervention</span>
            <h3>{strategy.label}</h3>
            <p>{strategy.description}</p>
            <div className="strategy-facts">
              <div><span>pool acquire p95</span><strong>{formatMs(strategy.acquireP95Ms)}</strong></div>
              <div><span>database query p95</span><strong>{formatMs(strategy.databaseQueryP95Ms)}</strong></div>
              <div><span>database footprint</span><strong>{formatPercent(strategy.databaseFootprintPercent)}</strong></div>
              <div><span>leaked at end</span><strong>{formatNumber(strategy.leakedConnections)}</strong></div>
            </div>
          </div>

          <div className="trace-card">
            <div className="trace-heading">
              <span>request latency anatomy</span>
              <strong>{formatMs(traceTotal)}</strong>
            </div>
            <div className="trace-bar">
              <span
                className="trace-acquire"
                style={{ "--segment": `${Math.max(2, acquireShare)}%` } as CSSProperties}
              >
                <b>pool.acquire</b>
              </span>
              <span
                className="trace-query"
                style={{ "--segment": `${Math.max(2, queryShare)}%` } as CSSProperties}
              >
                <b>db.query</b>
              </span>
              <span
                className="trace-app"
                style={{ "--segment": `${appShare}%` } as CSSProperties}
              >
                <b>app</b>
              </span>
            </div>
            <div className="trace-rows">
              <div><span>pool.acquire</span><strong>{formatMs(strategy.acquireP95Ms)}</strong><em>{acquireShare.toFixed(0)}% of request</em></div>
              <div><span>db.query</span><strong>{formatMs(strategy.databaseQueryP95Ms)}</strong><em>{queryShare.toFixed(0)}% of request</em></div>
              <div><span>app work</span><strong>14ms</strong><em>{appShare.toFixed(0)}% of request</em></div>
            </div>
          </div>
        </div>
      </section>

      <section className="evidence">
        <div className="section-heading">
          <div>
            <div className="section-mark">04 / checkout evidence</div>
            <h2>The database dashboard said green.</h2>
          </div>
          <p>
            Request-scoped pool events show the queue, the owner, and the lease
            age the database cannot see.
          </p>
        </div>

        <div className="event-table-wrap">
          <table>
            <thead>
              <tr>
                <th>request_id</th>
                <th>route</th>
                <th>pool_wait_ms</th>
                <th>query_ms</th>
                <th>pool_in_use</th>
                <th>db_active</th>
                <th>checkout_age_ms</th>
                <th>outcome</th>
              </tr>
            </thead>
            <tbody>
              {result.events.map((event) => (
                <tr className={event.outcome === "pool_timeout" ? "is-timeout" : ""} key={event.requestId}>
                  <td>{event.requestId}</td>
                  <td>{event.route}</td>
                  <td>{event.poolWaitMs}</td>
                  <td>{event.queryMs}</td>
                  <td>{event.poolInUse}</td>
                  <td>{event.databaseActive}</td>
                  <td>{event.checkoutAgeMs}</td>
                  <td><span className={`outcome is-${event.outcome}`}>{event.outcome}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="telemetry-section" id="query">
        <div className="telemetry-copy">
          <div className="section-mark">05 / telemetry.sh</div>
          <h2>
            TRACE THE WAIT,
            <br />
            <em>NOT JUST THE WORK.</em>
          </h2>
          <p>
            Emit checkout, acquire, release, and timeout facts beside request
            and query timing. Telemetry.sh keeps the entire path queryable
            without forcing pool state into disconnected dashboards.
          </p>
          <a href="https://telemetry.sh">Investigate with telemetry.sh ↗</a>
        </div>

        <div className="query-console">
          <div className="console-header">
            <span>pool_waiters.sql</span>
            <span>184ms · 25 rows</span>
          </div>
          <pre><code>{QUERY}</code></pre>
          <div className="query-hit">
            <span className="hit-index">01</span>
            <div><span>request</span><strong>{result.culprit.requestId}</strong></div>
            <div><span>pool wait</span><strong>{formatMs(result.culprit.poolWaitMs)}</strong></div>
            <div><span>query</span><strong>{formatMs(result.culprit.queryMs)}</strong></div>
            <div><span>lease age</span><strong>{formatMs(result.culprit.checkoutAgeMs)}</strong></div>
          </div>
        </div>
      </section>

      <footer>
        <div className="footer-icon"><span /><span /><span /></div>
        <p>
          Fast database work does not imply fast database access.
          <br />
          Measure the wait between request and query.
        </p>
        <div>
          <a href="https://telemetry.sh">telemetry.sh</a>
          <span>Connection Pool Lab · 2026</span>
        </div>
      </footer>
    </main>
  );
}
