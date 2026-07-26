export type StrategyKey =
  | "default-pool"
  | "bigger-pool"
  | "fail-fast"
  | "bounded-reclaim";

export type PresetKey =
  | "healthy"
  | "connection-leak"
  | "slow-query"
  | "pool-storm";

export interface SimulationConfig {
  requestsPerSecond: number;
  poolSizePerInstance: number;
  appInstances: number;
  databaseMaxConnections: number;
  queryMs: number;
  longTransactionPercent: number;
  longTransactionMs: number;
  leakRatePercent: number;
  acquireTimeoutMs: number;
  runSeconds: number;
  seed: number;
}

export interface TimelinePoint {
  second: number;
  poolUtilizationPercent: number;
  acquireP95Ms: number;
  queueDepth: number;
  leakedConnections: number;
  cumulativeErrorPercent: number;
  databaseQueryP95Ms: number;
}

export interface StrategyResult {
  key: StrategyKey;
  label: string;
  eyebrow: string;
  description: string;
  accent: string;
  poolSizePerInstance: number;
  totalPoolConnections: number;
  databaseFootprintPercent: number;
  acquireTimeoutMs: number;
  acquireP95Ms: number;
  requestP95Ms: number;
  databaseQueryP95Ms: number;
  errorRatePercent: number;
  throughputRps: number;
  peakQueueDepth: number;
  leakedConnections: number;
  peakPoolUtilizationPercent: number;
  collapseAtSeconds: number | null;
  timeline: TimelinePoint[];
}

export interface ConnectionSlot {
  id: number;
  state: "busy" | "idle" | "leaked";
  ageSeconds: number;
}

export interface EventRow {
  requestId: string;
  route: string;
  poolWaitMs: number;
  queryMs: number;
  poolInUse: number;
  databaseActive: number;
  checkoutAgeMs: number;
  outcome: "ok" | "pool_timeout";
}

export interface SimulationResult {
  config: SimulationConfig;
  strategies: Record<StrategyKey, StrategyResult>;
  connectionSlots: ConnectionSlot[];
  events: EventRow[];
  culprit: {
    requestId: string;
    poolWaitMs: number;
    queryMs: number;
    checkoutAgeMs: number;
    leakedConnectionId: string;
    route: string;
  };
}

export const PRESETS: Record<
  PresetKey,
  { label: string; eyebrow: string; config: SimulationConfig }
> = {
  healthy: {
    label: "Healthy",
    eyebrow: "No retained leases",
    config: {
      requestsPerSecond: 340,
      poolSizePerInstance: 16,
      appInstances: 4,
      databaseMaxConnections: 100,
      queryMs: 22,
      longTransactionPercent: 2,
      longTransactionMs: 280,
      leakRatePercent: 0,
      acquireTimeoutMs: 1000,
      runSeconds: 180,
      seed: 71,
    },
  },
  "connection-leak": {
    label: "Connection leak",
    eyebrow: "0.08% never return",
    config: {
      requestsPerSecond: 620,
      poolSizePerInstance: 16,
      appInstances: 4,
      databaseMaxConnections: 80,
      queryMs: 24,
      longTransactionPercent: 6,
      longTransactionMs: 780,
      leakRatePercent: 0.08,
      acquireTimeoutMs: 1000,
      runSeconds: 180,
      seed: 131,
    },
  },
  "slow-query": {
    label: "Slow query",
    eyebrow: "180ms database work",
    config: {
      requestsPerSecond: 520,
      poolSizePerInstance: 18,
      appInstances: 4,
      databaseMaxConnections: 90,
      queryMs: 180,
      longTransactionPercent: 7,
      longTransactionMs: 1400,
      leakRatePercent: 0,
      acquireTimeoutMs: 1200,
      runSeconds: 180,
      seed: 241,
    },
  },
  "pool-storm": {
    label: "Pool storm",
    eyebrow: "216 clients / 120 DB max",
    config: {
      requestsPerSecond: 960,
      poolSizePerInstance: 36,
      appInstances: 6,
      databaseMaxConnections: 120,
      queryMs: 28,
      longTransactionPercent: 5,
      longTransactionMs: 720,
      leakRatePercent: 0.03,
      acquireTimeoutMs: 800,
      runSeconds: 180,
      seed: 353,
    },
  },
};

const STRATEGY_META: Record<
  StrategyKey,
  Pick<StrategyResult, "label" | "eyebrow" | "description" | "accent">
> = {
  "default-pool": {
    label: "Ship the default",
    eyebrow: "Wait behind every lease",
    description:
      "The application accepts every request and waits up to the configured timeout. Leaked leases quietly turn pool capacity into queue time.",
    accent: "#ff5b35",
  },
  "bigger-pool": {
    label: "Double the pool",
    eyebrow: "Move pressure downstream",
    description:
      "More client connections delay pool exhaustion, but the database pays for the larger footprint with slower queries and more scheduling overhead.",
    accent: "#a48cff",
  },
  "fail-fast": {
    label: "Short acquire timeout",
    eyebrow: "Protect latency, raise errors",
    description:
      "A 150ms acquire timeout bounds request latency. It does not restore capacity, so waiting requests become visible failures instead.",
    accent: "#ffcf48",
  },
  "bounded-reclaim": {
    label: "Bound + reclaim",
    eyebrow: "Size, shed, trace leases",
    description:
      "Reserve database headroom, cap admission, and reclaim abandoned leases. Rich checkout events reveal who held the connection and for how long.",
    accent: "#57e389",
  },
};

interface RuntimePolicy {
  poolMultiplier: number;
  timeoutMs: number;
  leakFactor: number;
  admissionFactor: number | null;
  databaseHeadroom: number | null;
}

const POLICIES: Record<StrategyKey, RuntimePolicy> = {
  "default-pool": {
    poolMultiplier: 1,
    timeoutMs: 0,
    leakFactor: 1,
    admissionFactor: null,
    databaseHeadroom: null,
  },
  "bigger-pool": {
    poolMultiplier: 2,
    timeoutMs: 0,
    leakFactor: 1,
    admissionFactor: null,
    databaseHeadroom: null,
  },
  "fail-fast": {
    poolMultiplier: 1,
    timeoutMs: 150,
    leakFactor: 1,
    admissionFactor: null,
    databaseHeadroom: null,
  },
  "bounded-reclaim": {
    poolMultiplier: 1,
    timeoutMs: 120,
    leakFactor: 0.025,
    admissionFactor: 0.88,
    databaseHeadroom: 0.72,
  },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function percentile(values: number[], percentileValue: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(percentileValue * sorted.length) - 1),
  );
  return sorted[index];
}

function simulateStrategy(
  key: StrategyKey,
  config: SimulationConfig,
): StrategyResult {
  const policy = POLICIES[key];
  const requestedPoolPerInstance = Math.max(
    1,
    Math.round(config.poolSizePerInstance * policy.poolMultiplier),
  );
  const boundedPoolPerInstance =
    policy.databaseHeadroom === null
      ? requestedPoolPerInstance
      : Math.max(
          1,
          Math.min(
            requestedPoolPerInstance,
            Math.floor(
              (config.databaseMaxConnections * policy.databaseHeadroom) /
                config.appInstances,
            ),
          ),
        );
  const totalPoolConnections =
    boundedPoolPerInstance * config.appInstances;
  const databaseFootprint =
    totalPoolConnections / Math.max(1, config.databaseMaxConnections);
  const footprintExcess = Math.max(0, databaseFootprint - 0.85);
  const databaseLatencyFactor =
    1 + Math.pow(footprintExcess, 1.7) * (key === "bigger-pool" ? 1.15 : 0.72);
  const databaseQueryP95Ms =
    config.queryMs * 1.45 * databaseLatencyFactor;
  const adjustedQueryMs = config.queryMs * databaseLatencyFactor;
  const longFraction = config.longTransactionPercent / 100;
  const meanHoldMs =
    adjustedQueryMs * (1 - longFraction) +
    config.longTransactionMs * longFraction;
  const timeoutMs =
    policy.timeoutMs > 0
      ? Math.min(config.acquireTimeoutMs, policy.timeoutMs)
      : config.acquireTimeoutMs;

  let leakedConnections = 0;
  let queueDepth = 0;
  let totalErrors = 0;
  let totalServed = 0;
  let peakQueueDepth = 0;
  let peakPoolUtilizationPercent = 0;
  let collapseAtSeconds: number | null = null;
  const acquireWaitSamples: number[] = [];
  const timeline: TimelinePoint[] = [];

  for (let second = 0; second <= config.runSeconds; second += 1) {
    const arrivals = config.requestsPerSecond;
    const usableConnections = Math.max(
      1,
      totalPoolConnections - leakedConnections,
    );
    const capacityRps = (usableConnections * 1000) / meanHoldMs;
    const admissionCeiling =
      policy.admissionFactor === null
        ? arrivals
        : capacityRps * policy.admissionFactor;
    const admitted = Math.min(arrivals, admissionCeiling);
    const shed = Math.max(0, arrivals - admitted);
    const demand = admitted + queueDepth;
    const served = Math.min(demand, capacityRps);
    queueDepth = Math.max(0, demand - served);

    const maximumQueueBeforeTimeout = capacityRps * (timeoutMs / 1000);
    const expired = Math.max(0, queueDepth - maximumQueueBeforeTimeout);
    queueDepth -= expired;

    const utilization = clamp(
      (served * meanHoldMs) / 1000 / usableConnections,
      0,
      1,
    );
    const queueWaitMs =
      capacityRps <= 0 ? timeoutMs : (queueDepth / capacityRps) * 1000;
    const acquireP95Ms = Math.min(
      timeoutMs,
      queueWaitMs * 2.35 +
        Math.pow(utilization, 5) * meanHoldMs * 1.45,
    );

    totalErrors += shed + expired;
    totalServed += served;
    peakQueueDepth = Math.max(peakQueueDepth, queueDepth);
    peakPoolUtilizationPercent = Math.max(
      peakPoolUtilizationPercent,
      utilization * 100,
    );
    acquireWaitSamples.push(acquireP95Ms);

    if (
      collapseAtSeconds === null &&
      (queueDepth > arrivals * 0.15 || acquireP95Ms > timeoutMs * 0.7)
    ) {
      collapseAtSeconds = second;
    }

    const leakIncrement =
      served * (config.leakRatePercent / 100) * policy.leakFactor;
    leakedConnections = Math.min(
      totalPoolConnections * 0.88,
      leakedConnections + leakIncrement,
    );

    if (second % 6 === 0 || second === config.runSeconds) {
      timeline.push({
        second,
        poolUtilizationPercent: utilization * 100,
        acquireP95Ms,
        queueDepth,
        leakedConnections,
        cumulativeErrorPercent:
          second === 0
            ? 0
            : (totalErrors /
                (config.requestsPerSecond * Math.max(1, second))) *
              100,
        databaseQueryP95Ms,
      });
    }
  }

  const denominator =
    config.requestsPerSecond * Math.max(1, config.runSeconds + 1);
  const acquireP95Ms = percentile(acquireWaitSamples, 0.95);

  return {
    key,
    ...STRATEGY_META[key],
    poolSizePerInstance: boundedPoolPerInstance,
    totalPoolConnections,
    databaseFootprintPercent: databaseFootprint * 100,
    acquireTimeoutMs: timeoutMs,
    acquireP95Ms,
    requestP95Ms: acquireP95Ms + databaseQueryP95Ms + 14,
    databaseQueryP95Ms,
    errorRatePercent: (totalErrors / denominator) * 100,
    throughputRps: totalServed / Math.max(1, config.runSeconds + 1),
    peakQueueDepth,
    leakedConnections,
    peakPoolUtilizationPercent,
    collapseAtSeconds,
    timeline,
  };
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function createEvents(
  config: SimulationConfig,
  baseline: StrategyResult,
): EventRow[] {
  const random = createRandom(config.seed);
  const routes = [
    "/v1/reports",
    "/v1/checkout",
    "/v1/projects/:id",
    "/v1/search",
    "/v1/webhooks",
  ];
  const rows: EventRow[] = [];

  for (let index = 0; index < 9; index += 1) {
    const timeout = index === 2 || index === 7;
    const poolWaitMs = timeout
      ? Math.round(config.acquireTimeoutMs)
      : Math.round(
          8 + random() * Math.max(20, baseline.acquireP95Ms * 0.82),
        );
    rows.push({
      requestId: `req_${(config.seed + index * 7919)
        .toString(16)
        .padStart(8, "0")}`,
      route: timeout ? "/v1/reports" : routes[Math.floor(random() * routes.length)],
      poolWaitMs,
      queryMs: timeout ? 0 : Math.round(config.queryMs * (0.8 + random() * 0.6)),
      poolInUse: Math.max(
        1,
        Math.round(
          baseline.totalPoolConnections *
            (0.72 + Math.min(0.27, random() * 0.32)),
        ),
      ),
      databaseActive: Math.max(
        1,
        Math.round(
          Math.min(
            config.databaseMaxConnections,
            config.requestsPerSecond *
              ((config.queryMs * (0.8 + random() * 0.5)) / 1000),
          ),
        ),
      ),
      checkoutAgeMs: timeout
        ? Math.round(config.longTransactionMs * (4.4 + random() * 1.8))
        : Math.round(config.queryMs * (0.9 + random() * 1.5)),
      outcome: timeout ? "pool_timeout" : "ok",
    });
  }

  return rows;
}

function createSlots(
  config: SimulationConfig,
  baseline: StrategyResult,
): ConnectionSlot[] {
  const random = createRandom(config.seed + 991);
  const leakedPerInstance = Math.min(
    config.poolSizePerInstance,
    Math.round(baseline.leakedConnections / config.appInstances),
  );
  const busyCount = Math.max(
    0,
    Math.min(
      config.poolSizePerInstance - leakedPerInstance,
      Math.round(
        (baseline.peakPoolUtilizationPercent / 100) *
          config.poolSizePerInstance,
      ),
    ),
  );

  return Array.from({ length: config.poolSizePerInstance }, (_, index) => {
    if (index < leakedPerInstance) {
      return {
        id: index + 1,
        state: "leaked" as const,
        ageSeconds: Math.round(38 + random() * config.runSeconds),
      };
    }
    if (index < leakedPerInstance + busyCount) {
      return {
        id: index + 1,
        state: "busy" as const,
        ageSeconds: Math.round(1 + random() * 9),
      };
    }
    return {
      id: index + 1,
      state: "idle" as const,
      ageSeconds: 0,
    };
  });
}

export function simulate(config: SimulationConfig): SimulationResult {
  const strategies = Object.fromEntries(
    (
      [
        "default-pool",
        "bigger-pool",
        "fail-fast",
        "bounded-reclaim",
      ] as StrategyKey[]
    ).map((key) => [key, simulateStrategy(key, config)]),
  ) as Record<StrategyKey, StrategyResult>;
  const baseline = strategies["default-pool"];
  const events = createEvents(config, baseline);
  const timeoutEvent = events.find((event) => event.outcome === "pool_timeout")!;

  return {
    config,
    strategies,
    connectionSlots: createSlots(config, baseline),
    events,
    culprit: {
      requestId: timeoutEvent.requestId,
      poolWaitMs: timeoutEvent.poolWaitMs,
      queryMs: config.queryMs,
      checkoutAgeMs: timeoutEvent.checkoutAgeMs,
      leakedConnectionId: `conn-${String(
        Math.max(1, Math.round(baseline.leakedConnections)),
      ).padStart(3, "0")}`,
      route: timeoutEvent.route,
    },
  };
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1_000_000)
    return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1000)
    return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}K`;
  if (Math.abs(value) >= 100) return `${Math.round(value)}`;
  if (Math.abs(value) >= 10) return `${value.toFixed(0)}`;
  return `${value.toFixed(1)}`;
}

export function formatMs(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  if (value >= 100) return `${Math.round(value)}ms`;
  if (value >= 10) return `${value.toFixed(0)}ms`;
  return `${value.toFixed(1)}ms`;
}

export function formatPercent(value: number): string {
  if (value >= 100) return `${Math.round(value)}%`;
  if (value >= 10) return `${value.toFixed(0)}%`;
  if (value >= 1) return `${value.toFixed(1)}%`;
  return `${value.toFixed(2)}%`;
}
