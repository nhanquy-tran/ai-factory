#!/usr/bin/env node
import { run } from "../scripts/cli.mjs";

process.exit(await run(process.argv.slice(2), process.cwd()));
