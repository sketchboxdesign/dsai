import { readFileSync } from 'node:fs'
import { glob } from 'glob'
import postcss from 'postcss'
import postcssScss from 'postcss-scss'
import type { TokenEntry, TokenCategory } from '../types/manifest.ts'

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Ingest CSS/SCSS files and extract all CSS custom properties (design tokens).
 * Accepts glob patterns relative to the current working directory.
 */
export async function ingestCSS(patterns: string[]): Promise<TokenEntry[]> {
  const tokens: TokenEntry[] = []
  const seen = new Set<string>()

  const files = await resolveGlobs(patterns)
  if (files.length === 0) {
    console.warn(`[css] No files matched patterns: ${patterns.join(', ')}`)
    return []
  }

  for (const file of files) {
    const fileTokens = parseFile(file)
    for (const token of fileTokens) {
      if (!seen.has(token.name)) {
        seen.add(token.name)
        tokens.push(token)
      }
    }
  }

  return tokens
}

// ─── File parsing ─────────────────────────────────────────────────────────────

function parseFile(filePath: string): TokenEntry[] {
  const tokens: TokenEntry[] = []
  const source = readFileSync(filePath, 'utf-8')

  const isSCSS = filePath.endsWith('.scss') || filePath.endsWith('.sass')

  let root: postcss.Root
  try {
    root = isSCSS
      ? postcssScss.parse(source)
      : postcss.parse(source)
  } catch (err) {
    console.warn(`[css] Failed to parse ${filePath}: ${String(err)}`)
    return []
  }

  root.walkDecls((decl) => {
    // CSS custom properties: --token-name: value
    if (!decl.prop.startsWith('--')) return

    const name = decl.prop.trim()
    const value = resolveValue(decl.value.trim())
    const category = categorize(name)

    tokens.push({
      name,
      value,
      category,
      sourceFile: filePath,
    })
  })

  return tokens
}

// ─── Value resolution ─────────────────────────────────────────────────────────

/**
 * Attempt basic value resolution. CSS variables that reference other variables
 * (e.g. `var(--color-blue-500)`) are left as-is for now.
 * SCSS variables used as values ($color-blue) are preserved.
 */
function resolveValue(value: string): string {
  return value.trim()
}

// ─── Categorization ───────────────────────────────────────────────────────────

const CATEGORY_PREFIXES: Array<[string[], TokenCategory]> = [
  [['--color-', '--clr-', '--palette-', '--brand-'], 'color'],
  [['--space-', '--spacing-', '--gap-', '--margin-', '--padding-', '--inset-', '--size-'], 'spacing'],
  [['--font-', '--text-', '--type-', '--typography-', '--leading-', '--tracking-', '--weight-'], 'typography'],
  [['--radius-', '--border-radius-', '--rounded-'], 'radius'],
  [['--shadow-', '--elevation-', '--drop-shadow-'], 'shadow'],
]

function categorize(name: string): TokenCategory {
  for (const [prefixes, category] of CATEGORY_PREFIXES) {
    if (prefixes.some((p) => name.startsWith(p))) return category
  }
  return 'other'
}

// ─── Glob resolution ─────────────────────────────────────────────────────────

async function resolveGlobs(patterns: string[]): Promise<string[]> {
  const allFiles: string[] = []
  for (const pattern of patterns) {
    const files = await glob(pattern, { cwd: process.cwd(), absolute: true })
    allFiles.push(...files)
  }
  // Deduplicate
  return [...new Set(allFiles)]
}
