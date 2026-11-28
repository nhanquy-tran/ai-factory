#!/usr/bin/env node
import { main } from "../scripts/cli.mjs";

try {
  process.exit(main(process.argv.slice(2), process.cwd()));
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(2);
}
