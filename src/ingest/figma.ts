import type { DSAIManifest, FigmaSourceConfig } from '../types/manifest.ts'

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Figma REST API ingestion.
 *
 * TODO: Implement full ingestion — requires Figma Pro/Org account.
 *
 * When implemented, this would call:
 *   GET /v1/files/:fileKey/variables/local
 *     → extract design tokens (colors, spacing, typography, etc.)
 *   GET /v1/files/:fileKey
 *     → extract component metadata from the document tree
 *
 * Auth: set FIGMA_TOKEN env var (personal access token or OAuth).
 * File key: from the Figma URL — figma.com/design/<fileKey>/...
 *
 * Relevant Figma API docs:
 *   https://www.figma.com/developers/api#variables
 *   https://www.figma.com/developers/api#files
 */
export async function ingestFigma(
  config: FigmaSourceConfig | undefined,
): Promise<Partial<DSAIManifest>> {
  if (!config) return emptyResult()

  const token = config.token ?? process.env.FIGMA_TOKEN
  if (!token) {
    console.warn('[figma] FIGMA_TOKEN not set — skipping Figma ingestion')
    return emptyResult()
  }

  console.warn(
    '[figma] Figma ingestion is not yet implemented.\n' +
    '        To implement: requires Figma Pro/Org account with Variables API access.\n' +
    '        Set FIGMA_TOKEN env var and fileKey in dsai.config.json sources.figma.',
  )

  return emptyResult()
}

function emptyResult(): Partial<DSAIManifest> {
  return { components: [], tokens: [] }
}
