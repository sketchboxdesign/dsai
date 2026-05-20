import { writeFileSync } from 'node:fs'
import Anthropic from '@anthropic-ai/sdk'
import { loadManifest } from './ingest/index.ts'
import type { DSAIManifest, ComponentEntry, TokenEntry } from './types/manifest.ts'

// ─── Public API ───────────────────────────────────────────────────────────────

export interface GenerateOptions {
  prompt: string
  outputFile: string
  manifestPath?: string
  explain?: boolean
  maxTokens?: number
}

export async function generate(options: GenerateOptions): Promise<void> {
  const manifest = loadManifest(options.manifestPath)
  const client = new Anthropic()

  const systemPrompt = buildSystemPrompt(manifest, options.explain ?? false)
  const manifestPrompt = buildManifestPrompt(manifest)
  const userPrompt = buildUserPrompt(options.prompt)

  console.log(`[generate] Sending request to claude-sonnet-4-6...`)
  process.stdout.write('[generate] ')

  let fullContent = ''

  // Streaming generation with prompt caching on the manifest block
  const stream = client.messages.stream({
    model: 'claude-sonnet-4-6',
    max_tokens: options.maxTokens ?? 4096,
    system: systemPrompt,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: manifestPrompt,
            // Cache the manifest — it's static per session and expensive to re-send
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            cache_control: { type: 'ephemeral' } as any,
          },
          {
            type: 'text',
            text: userPrompt,
          },
        ],
      },
    ],
  })

  stream.on('text', (text) => {
    process.stdout.write('.')
    fullContent += text
  })

  const finalMessage = await stream.finalMessage()
  process.stdout.write('\n')

  // Extract only the code block if --explain is not set
  const output = options.explain ? fullContent : extractCodeBlock(fullContent)

  writeFileSync(options.outputFile, output, 'utf-8')

  const usage = finalMessage.usage
  const cacheInfo = getCacheInfo(usage)
  console.log(`[generate] Written to ${options.outputFile}`)
  console.log(
    `[generate] Tokens — input: ${usage.input_tokens}, output: ${usage.output_tokens}${cacheInfo}`,
  )
}

// ─── Prompt builders ──────────────────────────────────────────────────────────

function buildSystemPrompt(manifest: DSAIManifest, includeExplanation: boolean): string {
  const componentNames = manifest.components.map((c) => c.name).join(', ')
  const tokenCount = manifest.tokens.length

  return `You are a design system–constrained React code generator.

You have been given a design system manifest containing ${manifest.components.length} components (${componentNames}) and ${tokenCount} design tokens.

## Core rules

1. ONLY use components listed in the manifest. Never invent or import components not in the manifest.
2. Import all components from their exact importPath specified in the manifest.
3. ONLY use CSS custom property tokens listed in the manifest for colors, spacing, typography, border-radius, and shadows. Never use hardcoded hex, rgb, or arbitrary pixel values.
4. Do not use the style prop on components.  Style props are only for container, wrapper elements such as "div" or "section".
5. Follow every usage.rules constraint listed for each component you use.
6. Respect composition rules: include all usage.compositions.required components, avoid usage.compositions.avoid components.
7. Output only valid TypeScript/TSX. No pseudocode, no placeholders.
${includeExplanation ? '8. After the code block, briefly explain the key design system decisions you made.' : '8. Output ONLY the TSX code. No explanations, no commentary, no markdown — just the code.'}

## Output format

Wrap the component in a single exported function component. Use named exports.
${includeExplanation ? 'Provide the code in a ```tsx code block, followed by your explanation.' : 'Output raw TSX only — no code fences, no markdown.'}
`
}

function buildManifestPrompt(manifest: DSAIManifest): string {
  const components = manifest.components.map(formatComponentForPrompt).join('\n\n')
  const tokens = formatTokensForPrompt(manifest.tokens)

  return `## Design System Manifest

### Components

${components}

### Design Tokens

${tokens}

---

The above manifest is your complete, authoritative design system reference. Do not use anything outside of it.`
}

function buildUserPrompt(userRequest: string): string {
  return `Generate a React/TSX component for the following requirement:

${userRequest}

Remember: use ONLY components and tokens from the manifest above.`
}

// ─── Manifest formatters ──────────────────────────────────────────────────────

function formatComponentForPrompt(component: ComponentEntry): string {
  const lines: string[] = []
  lines.push(`#### ${component.name}`)
  lines.push(`Import: \`${component.importPath}\``)

  if (component.usage?.intent) {
    lines.push(`Intent: ${component.usage.intent}`)
  }

  if (component.props && Object.keys(component.props).length > 0) {
    lines.push('Props:')
    for (const [propName, def] of Object.entries(component.props)) {
      const enumStr = def.enum ? ` (${def.enum.map((v) => `"${v}"`).join(' | ')})` : ''
      const reqStr = def.required ? ' [required]' : ''
      const defStr = def.default ? ` default="${def.default}"` : ''
      const descStr = def.description ? ` — ${def.description}` : ''
      lines.push(`  - ${propName}: ${def.type}${enumStr}${reqStr}${defStr}${descStr}`)
    }
  }

  if (component.usage?.rules?.length) {
    lines.push('Rules:')
    for (const rule of component.usage.rules) {
      lines.push(`  - ${rule}`)
    }
  }

  if (component.usage?.compositions) {
    const c = component.usage.compositions
    if (c.required?.length) lines.push(`Required with: ${c.required.join(', ')}`)
    if (c.recommended?.length) lines.push(`Recommended with: ${c.recommended.join(', ')}`)
    if (c.avoid?.length) lines.push(`Avoid pairing with: ${c.avoid.join(', ')}`)
  }

  if (component.usage?.tokens?.length) {
    lines.push(`Token namespaces: ${component.usage.tokens.join(', ')}`)
  }

  if (component.usage?.examples?.length) {
    lines.push('Examples:')
    for (const ex of component.usage.examples) {
      lines.push(`  ${ex}`)
    }
  }

  return lines.join('\n')
}

function formatTokensForPrompt(tokens: TokenEntry[]): string {
  if (tokens.length === 0) return '(no tokens — use inline styles sparingly if needed)'

  // Group by category
  const byCategory = new Map<string, TokenEntry[]>()
  for (const token of tokens) {
    const list = byCategory.get(token.category) ?? []
    list.push(token)
    byCategory.set(token.category, list)
  }

  const lines: string[] = []
  for (const [category, categoryTokens] of byCategory) {
    lines.push(`**${category}**`)
    for (const token of categoryTokens) {
      lines.push(`  ${token.name}: ${token.value}`)
    }
  }

  return lines.join('\n')
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Extract the contents of the first ```tsx or ```ts code block.
 * If the model didn't wrap in fences (obeying the system prompt), return as-is.
 */
function extractCodeBlock(content: string): string {
  const fenced = content.match(/```(?:tsx?|jsx?)?\n([\s\S]*?)```/)
  if (fenced) return fenced[1].trim() + '\n'
  return content.trim() + '\n'
}

function getCacheInfo(usage: Anthropic.Usage): string {
  // Prompt caching fields are present when cache was used
  const u = usage as unknown as Record<string, unknown>
  const cacheRead = u['cache_read_input_tokens']
  const cacheCreation = u['cache_creation_input_tokens']
  if (cacheRead || cacheCreation) {
    return `, cache_read: ${cacheRead ?? 0}, cache_creation: ${cacheCreation ?? 0}`
  }
  return ''
}
