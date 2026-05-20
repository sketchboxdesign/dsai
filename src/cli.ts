#!/usr/bin/env node
import { writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Command } from 'commander'
import chalk from 'chalk'
import { runIngest } from './ingest/index.ts'
import { generate } from './generate.ts'
import { validate } from './validate.ts'

const program = new Command()

program
  .name('dsai')
  .description('Design System AI — generate constrained React UI from your design system')
  .version('0.1.0')

// ─── init ─────────────────────────────────────────────────────────────────────

program
  .command('init')
  .description('Create a dsai.config.json in the current directory')
  .option('-f, --force', 'Overwrite existing config', false)
  .action((opts: { force: boolean }) => {
    const configPath = join(process.cwd(), 'dsai.config.json')

    if (existsSync(configPath) && !opts.force) {
      console.error(chalk.red(`dsai.config.json already exists. Use --force to overwrite.`))
      process.exit(1)
    }

    const config = buildConfigTemplate()
    writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', 'utf-8')
    console.log(chalk.green(`✓ Created dsai.config.json`))
    console.log()
    console.log('Next steps:')
    console.log('  1. Edit dsai.config.json to point at your design system')
    console.log('  2. Run ' + chalk.cyan('dsai ingest') + ' to build the manifest')
    console.log('  3. Run ' + chalk.cyan('dsai generate "a login form"') + ' to generate UI')
  })

// ─── ingest ───────────────────────────────────────────────────────────────────

program
  .command('ingest')
  .description('Build the design system manifest from all configured sources')
  .option('-c, --config <path>', 'Path to dsai.config.json', 'dsai.config.json')
  .action(async (opts: { config: string }) => {
    try {
      const configPath = join(process.cwd(), opts.config)
      await runIngest(configPath)
    } catch (err) {
      console.error(chalk.red('[ingest] Error:'), err instanceof Error ? err.message : String(err))
      process.exit(1)
    }
  })

// ─── generate ─────────────────────────────────────────────────────────────────

program
  .command('generate <prompt>')
  .description('Generate a React/TSX component from a natural language prompt')
  .requiredOption('-o, --output <file>', 'Output file path (e.g. LoginForm.tsx)')
  .option('-m, --manifest <path>', 'Path to manifest.json', 'manifest.json')
  .option('--explain', 'Include an explanation of design system decisions after the code', false)
  .option('--max-tokens <number>', 'Maximum tokens for generation', '4096')
  .action(async (prompt: string, opts: { output: string; manifest: string; explain: boolean; maxTokens: string }) => {
    try {
      if (!process.env.ANTHROPIC_API_KEY) {
        console.error(chalk.red('ANTHROPIC_API_KEY environment variable is not set'))
        process.exit(1)
      }

      await generate({
        prompt,
        outputFile: opts.output,
        manifestPath: join(process.cwd(), opts.manifest),
        explain: opts.explain,
        maxTokens: parseInt(opts.maxTokens, 10),
      })

      console.log(chalk.green(`✓ Generated ${opts.output}`))
    } catch (err) {
      console.error(chalk.red('[generate] Error:'), err instanceof Error ? err.message : String(err))
      process.exit(1)
    }
  })

// ─── validate ─────────────────────────────────────────────────────────────────

program
  .command('validate <file>')
  .description('Validate a generated TSX file against the manifest')
  .option('-m, --manifest <path>', 'Path to manifest.json', 'manifest.json')
  .action((file: string, opts: { manifest: string }) => {
    try {
      const result = validate({
        file,
        manifestPath: join(process.cwd(), opts.manifest),
      })
      process.exit(result.exitCode)
    } catch (err) {
      console.error(chalk.red('[validate] Error:'), err instanceof Error ? err.message : String(err))
      process.exit(2)
    }
  })

program.parse()

// ─── Config template ──────────────────────────────────────────────────────────

function buildConfigTemplate() {
  return {
    name: 'my-design-system',
    version: '0.1.0',
    sources: {
      components: {
        // Use "package" for an installed npm package (e.g. "@acme/ui"),
        // or "path" for a local source directory (e.g. "./packages/ui/src").
        path: './src',
        // Glob(s) relative to the source root that match component files.
        // Omit to scan all .ts/.tsx/.d.ts files in the root.
        include: 'components/**',
        // usageDocs: {
        //   glob: 'docs/components/**/*.md',
        //   namingConvention: 'stem'   // 'stem' | 'stem.usage' | 'stem.docs'
        // },
      },

      // CSS/SCSS design tokens (glob patterns)
      css: {
        paths: [
          'src/tokens/**/*.css',
          'src/styles/variables.scss',
        ],
      },

      // Figma (requires Pro/Org account — stub for now)
      // figma: {
      //   fileKey: 'your-figma-file-key',
      //   // token: 'figd_...'  // or set FIGMA_TOKEN env var
      // }
    },
    output: {
      // Directory where manifest.json will be written
      dir: '.',
    },
  }
}
