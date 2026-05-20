import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, basename, extname } from 'node:path'
import { glob } from 'glob'
import { parseJSDoc } from '../parsers/jsdoc.ts'
import { parseMarkdownUsage } from '../parsers/markdown.ts'
import type {
  ComponentEntry,
  ComponentUsage,
  ComponentsSourceConfig,
} from '../types/manifest.ts'

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Ingest a local source directory or npm package and extract component entries.
 * Combines props from TypeScript declarations with usage guidelines from
 * .md files (priority 1) or JSDoc @usage-* tags (priority 2).
 */
export async function ingestComponents(config: ComponentsSourceConfig): Promise<ComponentEntry[]> {
  const rootDir = resolveSourceRoot(config)
  if (!rootDir) {
    console.warn('[components] Could not resolve source root — skipping component ingestion')
    return []
  }

  const importPath = config.package ?? config.path ?? rootDir
  console.log(`[components] Scanning ${rootDir}`)

  // Collect all .ts / .tsx / .d.ts source files
  const sourceFiles = await collectSourceFiles(rootDir, config.include)
  if (sourceFiles.length === 0) {
    console.warn(`[components] No TypeScript source files found in ${rootDir}`)
    return []
  }

  // Build a usage-docs lookup map if a glob is configured
  const usageDocMap = await buildUsageDocMap(config, rootDir)

  const allComponents: Map<string, ComponentEntry> = new Map()

  for (const file of sourceFiles) {
    let entries: ComponentEntry[] = []
    try {
      entries = parseJSDoc(file, importPath)
    } catch {
      // ts-morph can throw on malformed files — skip silently
      continue
    }

    for (const entry of entries) {
      // Usage priority resolution:
      // 1. External .md file (via glob or adjacent discovery)
      // 2. JSDoc @usage-* tags (already in entry.usage from parseJSDoc)
      // 3. Empty scaffold + warning
      const mdUsage = resolveMarkdownUsage(entry.name, file, usageDocMap)

      const finalUsage: ComponentUsage | undefined = mdUsage
        ? mergeUsage(mdUsage, entry.usage)
        : entry.usage ?? scaffoldUsage(entry.name)

      allComponents.set(entry.name, { ...entry, usage: finalUsage })
    }
  }

  const components = [...allComponents.values()]
  console.log(`[components] Found ${components.length} components in ${rootDir}`)
  return components
}

// ─── Source root resolution ───────────────────────────────────────────────────

function resolveSourceRoot(config: ComponentsSourceConfig): string | null {
  // Local path wins if provided
  if (config.path) {
    const resolved = join(process.cwd(), config.path)
    if (!existsSync(resolved)) {
      console.warn(`[components] path "${config.path}" does not exist`)
      return null
    }
    return resolved
  }

  // Resolve package via node_modules
  if (config.package) {
    try {
      const require = createRequire(import.meta.url)
      const pkgJsonPath = require.resolve(`${config.package}/package.json`)
      const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf-8')) as Record<string, unknown>
      const pkgDir = dirname(pkgJsonPath)

      // Prefer src/ > types entry > main entry
      const srcDir = join(pkgDir, 'src')
      if (existsSync(srcDir)) return srcDir

      const typesEntry = pkgJson['types'] ?? pkgJson['typings']
      if (typeof typesEntry === 'string') return dirname(join(pkgDir, typesEntry))

      const mainEntry = pkgJson['main']
      if (typeof mainEntry === 'string') return dirname(join(pkgDir, mainEntry))

      return pkgDir
    } catch {
      console.warn(`[components] Cannot resolve package "${config.package}" — is it installed?`)
      return null
    }
  }

  return null
}

// ─── File collection ──────────────────────────────────────────────────────────

async function collectSourceFiles(
  rootDir: string,
  include?: string | string[],
): Promise<string[]> {
  const patterns = include
    ? (Array.isArray(include) ? include : [include])
    : ['**/*.tsx', '**/*.ts', '**/*.d.ts']
  const ignore = [
    '**/*.test.ts',
    '**/*.test.tsx',
    '**/*.spec.ts',
    '**/*.spec.tsx',
    '**/*.stories.ts',
    '**/*.stories.tsx',
    '**/node_modules/**',
    '**/dist/**',
  ]

  const files = await glob(patterns, { cwd: rootDir, absolute: true, ignore })
  return files
}

// ─── Usage doc map ────────────────────────────────────────────────────────────

/**
 * Build a Map<ComponentName, markdownContent> from configured glob patterns.
 * Falls back to empty map (adjacent discovery happens per-component).
 */
async function buildUsageDocMap(
  config: ComponentsSourceConfig,
  rootDir: string,
): Promise<Map<string, string>> {
  const map = new Map<string, string>()

  if (!config.usageDocs?.glob) return map

  const patterns = Array.isArray(config.usageDocs.glob)
    ? config.usageDocs.glob
    : [config.usageDocs.glob]

  const convention = config.usageDocs.namingConvention ?? 'stem'

  const files = await glob(patterns, { cwd: process.cwd(), absolute: true })

  for (const file of files) {
    const componentName = stemToComponentName(file, convention)
    if (componentName) {
      try {
        map.set(componentName, readFileSync(file, 'utf-8'))
      } catch {
        // skip unreadable files
      }
    }
  }

  return map
}

/**
 * Derive a PascalCase component name from a markdown file path.
 *
 * stem         → Button.md      → Button
 * stem.usage   → button.usage.md → Button
 * stem.docs    → button.docs.md  → Button
 */
function stemToComponentName(
  filePath: string,
  convention: 'stem' | 'stem.usage' | 'stem.docs',
): string | null {
  const base = basename(filePath)

  let stem: string
  if (convention === 'stem.usage') {
    stem = base.replace(/\.usage\.md$/i, '')
  } else if (convention === 'stem.docs') {
    stem = base.replace(/\.docs\.md$/i, '')
  } else {
    // 'stem' — strip .md
    stem = base.replace(/\.md$/i, '')
  }

  if (!stem || stem === base) return null

  // PascalCase the stem
  return toPascalCase(stem)
}

function toPascalCase(str: string): string {
  return str
    .replace(/[-_](.)/g, (_, char: string) => (char as string).toUpperCase())
    .replace(/^(.)/, (_, char: string) => (char as string).toUpperCase())
}

// ─── Usage resolution ─────────────────────────────────────────────────────────

function resolveMarkdownUsage(
  componentName: string,
  sourceFile: string,
  usageDocMap: Map<string, string>,
): ComponentUsage | null {
  // Priority 1: external glob-based map
  const fromMap = usageDocMap.get(componentName)
  if (fromMap) return parseMarkdownUsage(fromMap)

  // Priority 2: adjacent file discovery
  const dir = dirname(sourceFile)
  const adjacent = findAdjacentUsageMd(dir, componentName)
  if (adjacent) return parseMarkdownUsage(readFileSync(adjacent, 'utf-8'))

  return null
}

function findAdjacentUsageMd(dir: string, componentName: string): string | null {
  const candidates = [
    `${componentName}.usage.md`,
    `${componentName}.md`,
    `${componentName.toLowerCase()}.usage.md`,
    `${componentName.toLowerCase()}.md`,
  ]

  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return null
  }

  for (const candidate of candidates) {
    if (entries.includes(candidate)) {
      return join(dir, candidate)
    }
  }

  return null
}

/**
 * Markdown usage wins on conflict, but we merge non-overlapping fields
 * from JSDoc usage (e.g. md has intent but no examples — use JSDoc examples).
 */
function mergeUsage(
  primary: ComponentUsage,
  secondary: ComponentUsage | undefined,
): ComponentUsage {
  if (!secondary) return primary
  return {
    intent: primary.intent ?? secondary.intent,
    rules: primary.rules?.length ? primary.rules : secondary.rules,
    compositions: primary.compositions ?? secondary.compositions,
    tokens: primary.tokens?.length ? primary.tokens : secondary.tokens,
    examples: primary.examples?.length ? primary.examples : secondary.examples,
  }
}

function scaffoldUsage(componentName: string): ComponentUsage {
  console.warn(`[components] No usage guidelines found for ${componentName}`)
  return {}
}

// Re-export for use in validate
export { toPascalCase }
