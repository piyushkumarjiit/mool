type: internal

GitHub Actions jobs now have explicit `timeout-minutes` limits (device tests raised to 90), and a new push to a pull request cancels that PR's still-running CI and device-test runs.
