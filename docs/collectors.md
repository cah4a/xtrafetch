# Stats Collectors — Design

Generic numeric aggregators usable for any time-series metric. They are independent of the middleware system and do not assume any particular event vocabulary; callers feed them samples and read aggregates.

## Scope

- Collectors are **content-agnostic.** They receive numbers; the caller decides whether those numbers mean "error rate" (0/1 samples), "latency in ms", "throughput count", etc.
- All collectors share one interface; consumers can swap implementations without changing surrounding code.
- Time is injectable for testability.

## Interface

```ts
interface Collector {
  record(value: number): void;
  get(): number;
}
```

- `record(v)` — push one sample.
- `get()` — read the current aggregate; `0` when no samples have been recorded.

Collectors are not thread-safe (irrelevant on a single-threaded JS runtime); concurrent calls within the same microtask are safe in practice.

## `ewma(halfLifeMs, getNow?)`

Exponentially Weighted Moving Average.

- The first `record()` initializes the average to that sample.
- Each subsequent `record(sample)` blends `sample` into the running average with a weight derived from the elapsed time and `halfLifeMs`. After `halfLifeMs`, an old value contributes ~50% to the average; after `2 * halfLifeMs`, ~25%; etc.
- `get()` applies an additional decay for the time elapsed since the most recent `record()`, so reading "later" yields a smaller value when no new samples arrive.
- Constant memory; no sample history kept.

Useful when recent behavior should dominate the metric and older behavior should fade smoothly without sharp window boundaries.

## `sliding(windowMs, aggregate?, getNow?)`

Exact sliding-window aggregator.

- Each `record(v)` is stamped with `getNow()`.
- On every `record()` and `get()`, samples older than `windowMs` are dropped.
- `get()` returns `aggregate(values)` over the remaining samples; default `aggregate` is **average**.
- `aggregate` is user-supplied; it receives the raw value array.

Memory scales with the number of samples currently in the window.

### `slidingSum(windowMs, getNow?)`

`sliding` specialized with `aggregate = sum`. Suited for "total over the last N ms" metrics.

### `slidingCount(windowMs, getNow?)`

`sliding` specialized with `aggregate = (values) => values.length`. Suited for "events per window" / throughput metrics.

## Time injection

Each constructor accepts an optional `getNow: () => number` (defaulting to `Date.now`). Tests pass a controllable clock to deterministically advance time without `setTimeout`.

## Choosing a collector

- **Decaying metric, no hard window:** `ewma`.
- **Exact average / percentile / custom reduction over a window:** `sliding(windowMs, customFn)`.
- **Throughput count:** `slidingCount`.
- **Total / sum:** `slidingSum`.

## Out of scope

- **Percentile sketches** (HDR histograms, t-digest). The current sliding implementation enables exact percentiles for moderate sample volumes via a custom `aggregate`, but no built-in percentile is provided.
- **Multi-dimensional / labeled metrics** (Prometheus-style). Each collector is one scalar series; combining several scalars into a tagged metric is the caller's responsibility.
- **Persistence.** Collectors hold state in memory; nothing is checkpointed across process restarts.
