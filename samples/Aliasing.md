# Two waves, one recording

A sensor takes eight readings a second. You get a column of numbers that repeats the same four values over and over. How fast was the sensor vibrating?

`0, 1, 0, −1, 0, 1, 0, −1, …`

Two cycles per second would explain it. So would **ten**.[^clock]

![Two signals sampled at 8 Hz](assets/aliasing.svg "The dots are the only measurements the sensor kept.")

Follow the faster wave from one dot to the next. There’s time for an entire extra cycle between readings. By the time the sensor looks again, both waves are at the same point in their cycles.

## Where the extra cycles went

Write the height of a wave with frequency $f$ at time $t$ as $x(t) = \sin(2\pi f t)$. The sensor looks at times $t_n = n/8$. For the faster of the two waves, the phase at each reading is

$$
2\pi \cdot 10 \cdot \frac{n}{8}
= 2\pi \cdot 2 \cdot \frac{n}{8} + 2\pi n.
$$

That last term is exactly $n$ full turns. Adding $2\pi n$ to an angle leaves its sine unchanged. **Every sample agrees**, even if you let the sensor run all night.[^clock]

The first half second makes the pattern easy to check. The two phase columns count complete and fractional turns since the recording began.

| Reading | Time (ms) | Phase at 2 Hz (turns) | Phase at 10 Hz (turns) | Extra turns | Recorded height |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 0 | 0.00 | 0.00 | 0 | 0 |
| 1 | 125 | 0.25 | 1.25 | 1 | 1 |
| 2 | 250 | 0.50 | 2.50 | 2 | 0 |
| 3 | 375 | 0.75 | 3.75 | 3 | −1 |
| 4 | 500 | 1.00 | 5.00 | 4 | 0 |

## One more measurement

You can settle the question with a single extra reading, provided you get to choose *when* to take it.

Try halfway between the first two dots. At $t=1/16$ of a second, the slow wave is an eighth of a turn into its first cycle. The fast wave is five eighths of a turn in. The heights have opposite signs.

$$
x_{2}(1/16) = \frac{\sqrt{2}}{2}
\qquad
x_{10}(1/16) = -\frac{\sqrt{2}}{2}
$$

That extra measurement distinguishes these two candidates. It still leaves infinitely many other possibilities. Go back to [the phase calculation](#where-the-extra-cycles-went) and try substituting 18 Hz. Which readings would it share with the 2 Hz wave?

[^clock]: Both waves start at zero and rise. The sample clock ticks every $1/8$ of a second, starting at $t=0$. Each reading captures the instantaneous height.

    A sensor that averages the signal over an interval would measure something different.
