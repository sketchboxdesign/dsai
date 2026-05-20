import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DSAIConfigSchema } from '../types/manifest.ts'
import type { DSAIManifest, ComponentEntry, TokenEntry } from '../types/manifest.ts'
import { ingestComponents } from './npm.ts'
import { ingestCSS } from './css.ts'
import { ingestFigma } from './figma.ts'

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Run all configured ingesters and write manifest.json to output.dir.
 * Returns the manifest for use in the same process (e.g. chained commands).
 */
export async function runIngest(configPath?: string): Promise<DSAIManifest> {
  const cfgPath = configPath ?? join(process.cwd(), 'dsai.config.json')

  if (!existsSync(cfgPath)) {
    throw new Error(
      `Config file not found at ${cfgPath}\nRun "dsai init" to create one.`,
    )
  }

  const raw = JSON.parse(readFileSync(cfgPath, 'utf-8')) as unknown
  const config = DSAIConfigSchema.parse(raw)

  console.log(`[ingest] Starting ingestion for "${config.name}"`)

  // Run all ingesters in parallel
  const [componentResults, cssTokens, figmaResult] = await Promise.all([
    config.sources.components ? ingestComponents(config.sources.components) : Promise.resolve([]),
    config.sources.css ? ingestCSS(config.sources.css.paths) : Promise.resolve([]),
    config.sources.figma ? ingestFigma(config.sources.figma) : Promise.resolve({ components: [], tokens: [] }),
  ])

  // Merge results
  const components = mergeComponents([
    ...componentResults,
    ...(figmaResult.components ?? []),
  ])

  const tokens = mergeTokens([
    ...cssTokens,
    ...(figmaResult.tokens ?? []),
  ])

  const manifest: DSAIManifest = {
    generatedAt: new Date().toISOString(),
    version: config.version,
    components,
    tokens,
  }

  // Write to output dir
  const outputDir = resolve(process.cwd(), config.output.dir)
  mkdirSync(outputDir, { recursive: true })
  const manifestPath = join(outputDir, 'manifest.json')
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')

  console.log(
    `[ingest] Done — ${components.length} components, ${tokens.length} tokens → ${manifestPath}`,
  )

  return manifest
}

/**
 * Load an existing manifest.json. Throws if not found.
 */
export function loadManifest(manifestPath?: string): DSAIManifest {
  const mp = manifestPath ?? join(process.cwd(), 'manifest.json')
  if (!existsSync(mp)) {
    throw new Error(
      `manifest.json not found at ${mp}\nRun "dsai ingest" first.`,
    )
  }
  return JSON.parse(readFileSync(mp, 'utf-8')) as DSAIManifest
}

// ─── Merge helpers ────────────────────────────────────────────────────────────

/** Deduplicate components by name. Later entries (Figma) lose to earlier ones (components). */
function mergeComponents(components: ComponentEntry[]): ComponentEntry[] {
  const seen = new Map<string, ComponentEntry>()
  for (const c of components) {
    if (!seen.has(c.name)) seen.set(c.name, c)
  }
  return [...seen.values()]
}

/** Deduplicate tokens by CSS variable name. */
function mergeTokens(tokens: TokenEntry[]): TokenEntry[] {
  const seen = new Map<string, TokenEntry>()
  for (const t of tokens) {
    if (!seen.has(t.name)) seen.set(t.name, t)
  }
  return [...seen.values()]
}
