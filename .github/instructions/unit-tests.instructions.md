---
applyTo: "tests/**/*.test.js"
description: "Vitest unit-test conventions — no wall-clock assertions, how to guard against slow or quadratic code, timeouts."
---

# Unit tests (Vitest)

- **No wall-clock assertions** — never `expect(Date.now() - t).toBeLessThan(ms)`: it passes alone and fails on a loaded CI machine. Guard "must be quick" behaviour with a short explicit per-test timeout (`it(name, fn, 5000)`: a scan or allocation that does not finish fails it), and guard growth with a scaling ratio (time for n and 4n rows, best of 3 each; linear is about 4 and up to 8 on a loaded machine, quadratic about 16; limit 12), not an absolute time.
- **Timeouts** — the global `testTimeout` and `hookTimeout` are 60 s (`vitest.config.js`) so a slow scenario survives a busy runner; a test that needs longer is split (`it.each` per template / per case), not given a bigger number, and no test or file sets a timeout shorter than that except a deliberate "must be quick" guard.
