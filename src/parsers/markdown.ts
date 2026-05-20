import type { ComponentUsage, ComponentCompositions } from '../types/manifest.ts'

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Parse a ComponentName.usage.md file into a ComponentUsage object.
 *
 * Expected heading structure (all sections optional):
 *
 * ## Intent
 * Free-form paragraph describing the component's purpose.
 *
 * ## Rules
 * - Only one primary variant per form
 * - Always pair destructive actions with a confirmation pattern
 *
 * ## Compositions
 * ### Required
 * - ModalHeader
 * ### Recommended
 * - Tooltip
 * ### Optional
 * - Divider
 * ### Avoid
 * - Badge
 *
 * ## Tokens
 * - --color-brand-*
 * - --space-*
 *
 * ## Examples
 * ```tsx
 * <Button variant="primary">Save</Button>
 * ```
 */
export function parseMarkdownUsage(content: string): ComponentUsage {
  const usage: ComponentUsage = {}

  // Normalise line endings
  const text = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

  // Split into top-level H2 sections
  const sections = splitIntoH2Sections(text)

  for (const [heading, body] of sections) {
    const h = heading.toLowerCase().trim()

    if (h === 'intent' || h === 'overview' || h === 'description') {
      usage.intent = extractParagraph(body)
    } else if (h === 'rules' || h === 'guidelines') {
      usage.rules = extractBulletList(body)
    } else if (h === 'compositions' || h === 'composition') {
      usage.compositions = extractCompositions(body)
    } else if (h === 'tokens' || h === 'design tokens') {
      usage.tokens = extractBulletList(body)
    } else if (h === 'examples' || h === 'example' || h === 'usage') {
      usage.examples = extractCodeBlocks(body)
    }
  }

  return usage
}

// ─── Section splitting ────────────────────────────────────────────────────────

/** Split markdown into [headingText, bodyContent] pairs for each ## heading. */
function splitIntoH2Sections(text: string): [string, string][] {
  const sections: [string, string][] = []
  // Match ## headings (not ###)
  const h2Pattern = /^## (.+)$/gm
  const matches = [...text.matchAll(h2Pattern)]

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i]
    const heading = match[1]
    const start = (match.index ?? 0) + match[0].length
    const end = matches[i + 1]?.index ?? text.length
    const body = text.slice(start, end).trim()
    sections.push([heading, body])
  }

  return sections
}

/** Split a section body into [headingText, bodyContent] pairs for ### headings. */
function splitIntoH3Sections(text: string): [string, string][] {
  const sections: [string, string][] = []
  const h3Pattern = /^### (.+)$/gm
  const matches = [...text.matchAll(h3Pattern)]

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i]
    const heading = match[1]
    const start = (match.index ?? 0) + match[0].length
    const end = matches[i + 1]?.index ?? text.length
    const body = text.slice(start, end).trim()
    sections.push([heading, body])
  }

  return sections
}

// ─── Content extractors ───────────────────────────────────────────────────────

/** Extract the first paragraph from a section body. */
function extractParagraph(body: string): string {
  const lines = body.split('\n')
  const paragraphLines: string[] = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed === '') {
      if (paragraphLines.length > 0) break // end of first paragraph
    } else if (!trimmed.startsWith('#') && !trimmed.startsWith('-') && !trimmed.startsWith('*')) {
      paragraphLines.push(trimmed)
    }
  }

  return paragraphLines.join(' ').trim()
}

/** Extract a bullet list (- item or * item) from a section body. */
function extractBulletList(body: string): string[] {
  const items: string[] = []
  for (const line of body.split('\n')) {
    const match = line.match(/^[-*]\s+(.+)$/)
    if (match) {
      items.push(match[1].trim())
    }
  }
  return items
}

/** Extract all fenced code blocks from a section body. */
function extractCodeBlocks(body: string): string[] {
  const blocks: string[] = []
  // Match ```lang\n...\n``` or ~~~lang\n...\n~~~
  const fenced = /^```[^\n]*\n([\s\S]*?)^```/gm
  let match: RegExpExecArray | null
  while ((match = fenced.exec(body)) !== null) {
    const code = match[1].trim()
    if (code) blocks.push(code)
  }
  // Also capture inline single-line JSX examples that aren't in fences
  if (blocks.length === 0) {
    for (const line of body.split('\n')) {
      const trimmed = line.trim()
      if (trimmed.startsWith('<') && trimmed.includes('>')) {
        blocks.push(trimmed)
      }
    }
  }
  return blocks
}

/** Parse a Compositions section that may have ### Required / Recommended / etc sub-sections. */
function extractCompositions(body: string): ComponentCompositions {
  const compositions: ComponentCompositions = {}
  const subSections = splitIntoH3Sections(body)

  if (subSections.length === 0) {
    // Flat bullet list — treat all as "recommended"
    const items = extractBulletList(body)
    if (items.length > 0) compositions.recommended = items
    return compositions
  }

  for (const [heading, subBody] of subSections) {
    const h = heading.toLowerCase().trim()
    const items = extractBulletList(subBody)
    if (items.length === 0) continue

    if (h === 'required') {
      compositions.required = items
    } else if (h === 'recommended') {
      compositions.recommended = items
    } else if (h === 'optional') {
      compositions.optional = items
    } else if (h === 'avoid' || h === 'do not use') {
      compositions.avoid = items
    }
  }

  return compositions
}
