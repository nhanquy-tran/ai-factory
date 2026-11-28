# Fixture app for the AI factory

A minimal app on the `fixture` branch that calls the factory's reusable workflows at `@v1`, so every release
is proven on GitHub without a private repo or API keys: config loading, core clone, pack CI (migrations,
wiring), the spec gate (open a PR from a `spec/*` branch into `fixture`) and a scheduler dry run.
