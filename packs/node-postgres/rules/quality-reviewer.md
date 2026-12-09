# node-postgres: reviewing database scenarios

The PR's CI runs the tests against Postgres (the `check` job with a Postgres service). Before you call a database scenario unproven or untested, read that evidence: `gh pr checks <pr>` for the result, then `gh run view <run-id> --log` (or `--log-failed`) for the test lines. A scenario whose test passed there is proven; say so and do not raise it. Raise it only when no test covers it, or the CI run did not run it or failed it.
