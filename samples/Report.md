# Cache rollout report

An agent wrote this report after the cache rollout. It has every part an exported page keeps: a table, code, a
diagram, math, an alert, a footnote[^source], and a picture.

> [!NOTE]
> The numbers below are from the staging cluster, measured over one week.

## Results

| Service | Before (ms) | After (ms) | Change |
| --- | ---: | ---: | --- |
| search | 182 | 74 | **−59%** |
| profile | 96 | 41 | −57% |
| billing | 310 | 298 | −4% |

The hit rate $h$ sets the expected latency: $E[t] = h \cdot t_{hit} + (1 - h) \cdot t_{miss}$.

$$
\sigma = \sqrt{\frac{1}{n} \sum_{i=1}^{n} (x_i - \mu)^2}
$$

## How a request flows

```mermaid
flowchart LR
  A[Client] --> B{In cache?}
  B -->|yes| C[Return cached]
  B -->|no| D[Read database]
  D --> E[Store in cache]
  E --> C
```

## The change

```ts
export async function cached<T>(key: string, read: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit !== undefined) return hit as T; // fast path
  const value = await read();
  cache.set(key, value, { ttl: 60 });
  return value;
}
```

1. Deploy to staging.
2. Watch the hit rate for a day.
   * Roll back if it stays under 40%.
3. Deploy everywhere.

- [x] Measure before
- [ ] Measure after a month

<details>
<summary>What was <kbd>not</kbd> measured</summary>

Cold starts, and requests during a deploy.

</details>

<p align="center"><img src="assets/sidelit.png" alt="The Sidelit icon, small" width="96"> <a href="https://example.com/">Example</a></p>

![The Sidelit icon](assets/sidelit.png)

![A chart on the web](https://example.com/chart.png)

---

Read more at [the dashboard](https://example.com/dashboard), [the plan](plan.md), or ask in <mark>#cache</mark>.

[^source]: Numbers come from the load balancer's logs.
