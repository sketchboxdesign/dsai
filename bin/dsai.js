#!/usr/bin/env node
import('../src/cli.ts').catch((err) => {
  console.error(err)
  process.exit(1)
})
