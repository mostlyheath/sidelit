A is stock. B uses the patch except in the identical run, where both are stock. Paired Δ is the median of B − A within each pair. Change compares the two medians.

| Measurement | Input | A ms | B ms | Change | Paired Δ ms | B faster |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Vitest mean | issue7891_bc0 | 1.220 | 0.485 | -60.2% | -0.764 | 4/4 |
| render | scan | 175.150 | 152.850 | -12.7% | -26.900 | 9/12 |
| render | gray | 52.000 | 58.100 | 11.7% | 6.150 | 5/12 |
| render | masked | 137.450 | 144.700 | 5.3% | 10.250 | 5/12 |
| render | rgb | 45.100 | 53.500 | 18.6% | 3.300 | 3/12 |
| render | paper | 184.800 | 181.350 | -1.9% | -0.700 | 6/12 |
| repeat | gray | 58.950 | 54.900 | -6.9% | -7.550 | 13/16 |
| repeat | masked | 125.850 | 147.150 | 16.9% | 14.000 | 3/16 |
| repeat | rgb | 49.000 | 48.400 | -1.2% | -1.850 | 10/16 |
| masked | masked | 132.000 | 136.750 | 3.6% | 1.200 | 16/32 |
| profile | scan | 110.950 | 79.850 | -28.0% | -35.750 | 7/8 |
| profile | gray | 7.950 | 8.050 | 1.3% | -0.050 | 4/8 |
| profile | masked | 23.550 | 32.500 | 38.0% | 6.950 | 2/8 |
| profile | paper | 10.400 | 11.100 | 6.7% | -1.400 | 5/8 |
| identical | masked | 129.100 | 125.500 | -2.8% | 13.100 | 5/16 |
| firefox | masked | 131.000 | 129.500 | -1.1% | 2.000 | 5/12 |
| firefox | scan | 211.500 | 205.500 | -2.8% | -10.000 | 6/12 |
| firefox-profile | masked | 17.000 | 17.000 | 0.0% | -1.500 | 5/8 |
| firefox-profile | scan | 154.500 | 136.000 | -12.0% | -21.000 | 7/8 |
