# Why tokens travel

Imagine a model with 256 experts scattered across a room full of GPUs. For each token, a router chooses eight of them. How does one token reach all eight?

You leave the experts where they are. You move the *token*.

```mermaid
flowchart LR
    T([Token]) --> A[Expert 1]
    T --> B[Expert 2]
    T --> C[Expert 3]
    A --> D([Weighted sum])
    B --> D
    C --> D
```

The drawing shows three routes to keep the paths legible. What actually travels is the token’s *hidden state*, a vector of numbers. Each selected expert receives the same vector and applies its own transformation. This outward trip is called **dispatch**.

## The return trip

On the return trip, the answers are different. The router assigns a weight to each answer. The layer brings the results back together and adds them up using those weights. This operation is called **combine**.

To see why the distinction matters, write the routed part of the layer’s output as a weighted sum.

$$
y = \sum_{i \in S} w_i\,E_i(x)
$$

Here $x$ is the hidden state, $S$ is the set of chosen experts and $w_i$ is the weight given to expert $i$.[^weights]

If you simply reversed the dispatch, you would end up with eight separate vectors. You still have to reduce those vectors to one. That last addition is part of the computation.

## Counting the bytes

Suppose a hidden state has 7,168 numbers. Send each number out in one byte and bring each result back in two. How large is one token’s round trip?

| Stage | Calculation | Payload |
| --- | ---: | ---: |
| Dispatch | 8 × 7,168 × 1 B | 56 KiB |
| Combine | 8 × 7,168 × 2 B | 112 KiB |
| **Round trip** | | **168 KiB** |

At 128 tokens, the batch accounts for **21 MiB** of logical payload in a single layer. You can reproduce the calculation in three lines.

```python
dispatch = 8 * 7168
combine  = 8 * 7168 * 2
batch    = 128 * (dispatch + combine)
```

This simple ledger leaves out headers, padding and the cost of telling each recipient which token it received. It also leaves out something more interesting.

## What crosses the wire?

Eight expert visits needn’t mean eight trips across the network.

Suppose two of your experts are on different GPUs in the same remote machine. A copy of the hidden state can cross the slower link to that machine once. Inside the machine, the faster local fabric can carry it on to the second GPU.

That distinction explains why a bandwidth number is hard to interpret on its own. Before comparing it with the speed of a network card, ask which bytes the benchmark counted.

## Further reading

Return to [the calculation](#counting-the-bytes) or follow the [DeepEP project](https://github.com/deepseek-ai/DeepEP) for implementation details.

[^weights]: This example counts only routed experts. A shared expert would contribute separately to the layer’s output.
