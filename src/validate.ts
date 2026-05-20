import { readFileSync } from 'node:fs'
import { Project, SyntaxKind } from 'ts-morph'
import { loadManifest } from './ingest/index.ts'
import type { DSAIManifest, ComponentEntry } from './types/manifest.ts'

// ─── Types ────────────────────────────────────────────────────────────────────

type Severity = 'error' | 'warn'

interface Violation {
  severity: Severity
  component?: string
  token?: string
  message: string
  suggestion?: string
}

export interface ValidateOptions {
  file: string
  manifestPath?: string
}

export interface ValidateResult {
  violations: Violation[]
  /** 0 = clean, 1 = warnings only, 2 = errors present */
  exitCode: 0 | 1 | 2
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function validate(options: ValidateOptions): ValidateResult {
  const manifest = loadManifest(options.manifestPath)
  const source = readFileSync(options.file, 'utf-8')

  const violations: Violation[] = []

  violations.push(...checkComponents(source, manifest))
  violations.push(...checkTokens(source, manifest))
  violations.push(...checkCompositions(source, manifest))

  const hasErrors = violations.some((v) => v.severity === 'error')
  const hasWarnings = violations.some((v) => v.severity === 'warn')

  printReport(options.file, violations)

  const exitCode: 0 | 1 | 2 = hasErrors ? 2 : hasWarnings ? 1 : 0
  return { violations, exitCode }
}

// ─── Component checks ─────────────────────────────────────────────────────────

function checkComponents(source: string, manifest: DSAIManifest): Violation[] {
  const violations: Violation[] = []
  const knownComponents = new Set(manifest.components.map((c) => c.name))
  const usedComponents = extractJSXElements(source)

  for (const used of usedComponents) {
    if (!knownComponents.has(used)) {
      const suggestion = closestMatch(used, [...knownComponents])
      violations.push({
        severity: 'warn',
        component: used,
        message: `<${used}> is not in the design system manifest`,
        ...(suggestion && { suggestion: `Did you mean <${suggestion}>?` }),
      })
    }
  }

  return violations
}

// ─── Token checks ─────────────────────────────────────────────────────────────

function checkTokens(source: string, manifest: DSAIManifest): Violation[] {
  const violations: Violation[] = []
  const knownTokens = new Set(manifest.tokens.map((t) => t.name))
  const usedTokens = extractCSSVarReferences(source)

  for (const used of usedTokens) {
    if (!knownTokens.has(used)) {
      const suggestion = closestMatch(used, [...knownTokens])
      violations.push({
        severity: 'warn',
        token: used,
        message: `Token "${used}" is not in the design system manifest`,
        ...(suggestion && { suggestion: `Closest match: ${suggestion}` }),
      })
    }
  }

  // Check for hardcoded color/spacing values that bypass the token system
  const hardcoded = extractHardcodedValues(source)
  for (const value of hardcoded) {
    violations.push({
      severity: 'warn',
      message: `Hardcoded value "${value}" found — use a design token instead`,
    })
  }

  return violations
}

// ─── Composition checks ───────────────────────────────────────────────────────

function checkCompositions(source: string, manifest: DSAIManifest): Violation[] {
  const violations: Violation[] = []
  const usedComponents = extractJSXElements(source)
  const usedSet = new Set(usedComponents)

  for (const component of manifest.components) {
    if (!usedSet.has(component.name)) continue
    violations.push(...checkRequiredCompositions(component, usedSet))
    violations.push(...checkAvoidedCompositions(component, usedSet))
  }

  return violations
}

function checkRequiredCompositions(
  component: ComponentEntry,
  usedSet: Set<string>,
): Violation[] {
  const required = component.usage?.compositions?.required ?? []
  return required
    .filter((req) => !usedSet.has(req))
    .map((req) => ({
      severity: 'error' as Severity,
      component: component.name,
      message: `<${component.name}> requires <${req}> to be present (compositions.required)`,
      suggestion: `Add <${req}> to the component tree`,
    }))
}

function checkAvoidedCompositions(
  component: ComponentEntry,
  usedSet: Set<string>,
): Violation[] {
  const avoid = component.usage?.compositions?.avoid ?? []
  return avoid
    .filter((av) => usedSet.has(av))
    .map((av) => ({
      severity: 'error' as Severity,
      component: component.name,
      message: `<${component.name}> should NOT be used with <${av}> (compositions.avoid)`,
    }))
}

// ─── AST / regex extraction ───────────────────────────────────────────────────

function extractJSXElements(source: string): string[] {
  const elements = new Set<string>()

  // Try ts-morph AST first for accuracy
  try {
    const project = new Project({ skipAddingFilesFromTsConfig: true })
    const sf = project.createSourceFile('__validate__.tsx', source, { overwrite: true })
    sf.getDescendantsOfKind(SyntaxKind.JsxOpeningElement).forEach((node) => {
      const tagName = node.getTagNameNode().getText()
      if (/^[A-Z]/.test(tagName)) elements.add(tagName)
    })
    sf.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement).forEach((node) => {
      const tagName = node.getTagNameNode().getText()
      if (/^[A-Z]/.test(tagName)) elements.add(tagName)
    })
  } catch {
    // Fallback: regex-based extraction
    const matches = source.matchAll(/<([A-Z][A-Za-z0-9]*)[^>]*(?:\/?>|\s)/g)
    for (const match of matches) {
      elements.add(match[1])
    }
  }

  return [...elements]
}

function extractCSSVarReferences(source: string): string[] {
  const tokens = new Set<string>()
  const matches = source.matchAll(/var\((--[a-z][a-z0-9-]*)\)/g)
  for (const match of matches) {
    tokens.add(match[1])
  }
  // Also catch string literals that look like token names
  const stringMatches = source.matchAll(/["'](--[a-z][a-z0-9-]*)["']/g)
  for (const match of stringMatches) {
    tokens.add(match[1])
  }
  return [...tokens]
}

function extractHardcodedValues(source: string): string[] {
  const values = new Set<string>()

  // Hex colors in style props: #fff, #000000, #123abc
  const hexMatches = source.matchAll(/["']#([0-9a-fA-F]{3,8})["']/g)
  for (const match of hexMatches) {
    values.add(`#${match[1]}`)
  }

  // rgb/rgba values
  const rgbMatches = source.matchAll(/rgba?\([^)]+\)/g)
  for (const match of rgbMatches) {
    values.add(match[0])
  }

  return [...values]
}

// ─── Fuzzy matching ───────────────────────────────────────────────────────────

/** Levenshtein distance for closest-match suggestions. */
function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  const dp = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1])
    }
  }
  return dp[m][n]
}

function closestMatch(target: string, candidates: string[]): string | null {
  if (candidates.length === 0) return null
  let best = candidates[0]
  let bestDist = levenshtein(target.toLowerCase(), best.toLowerCase())
  for (const c of candidates.slice(1)) {
    const d = levenshtein(target.toLowerCase(), c.toLowerCase())
    if (d < bestDist) {
      bestDist = d
      best = c
    }
  }
  // Only suggest if reasonably close (within 40% edit distance of target length)
  return bestDist <= Math.ceil(target.length * 0.4) ? best : null
}

// ─── Report printer ───────────────────────────────────────────────────────────

function printReport(file: string, violations: Violation[]): void {
  const errors = violations.filter((v) => v.severity === 'error')
  const warnings = violations.filter((v) => v.severity === 'warn')

  if (violations.length === 0) {
    console.log(`✓ ${file} — no violations found`)
    return
  }

  console.log(`\nValidation report: ${file}`)
  console.log('─'.repeat(60))

  const printViolations = (list: Violation[], label: string, icon: string) => {
    if (list.length === 0) return
    console.log(`\n${icon} ${label} (${list.length})`)
    for (const v of list) {
      const subject = v.component ? `<${v.component}>` : v.token ? v.token : ''
      console.log(`  ${subject ? subject + ': ' : ''}${v.message}`)
      if (v.suggestion) console.log(`    → ${v.suggestion}`)
    }
  }

  printViolations(errors, 'Errors', '✗')
  printViolations(warnings, 'Warnings', '⚠')

  console.log('\n' + '─'.repeat(60))
  console.log(
    `${errors.length} error(s), ${warnings.length} warning(s)\n`,
  )
}
