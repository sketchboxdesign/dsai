import { z } from 'zod'

// ─── Config ──────────────────────────────────────────────────────────────────

export const UsageDocsConfigSchema = z.object({
  /** Glob pattern(s) to find .md usage files when not adjacent to components.
   *  Files are matched to components by filename stem:
   *    Button.md          → Button  (stem)
   *    button.usage.md    → Button  (stem.usage)
   *    button.docs.md     → Button  (stem.docs)
   */
  glob: z.union([z.string(), z.array(z.string())]).optional(),
  namingConvention: z.enum(['stem', 'stem.usage', 'stem.docs']).default('stem'),
})

export const ComponentsSourceSchema = z.object({
  /** npm package name, e.g. "@acme/ui" — resolved via node_modules */
  package: z.string().optional(),
  /** Local file path, e.g. "./packages/ui/src" */
  path: z.string().optional(),
  /** Glob pattern(s) relative to the source root that match component files.
   *  Defaults to ["**\/*.tsx", "**\/*.ts", "**\/*.d.ts"] if omitted.
   *  Use this to restrict scanning to a components subdirectory, e.g.:
   *    "components/**" or ["components/**\/*.tsx", "primitives/**\/*.tsx"]
   */
  include: z.union([z.string(), z.array(z.string())]).optional(),
  usageDocs: UsageDocsConfigSchema.optional(),
})

export const CssSourceSchema = z.object({
  /** Glob patterns for CSS/SCSS files containing custom properties */
  paths: z.array(z.string()),
})

export const FigmaSourceSchema = z.object({
  /** Figma file key (from URL: figma.com/design/<fileKey>/...) */
  fileKey: z.string(),
  /** Figma personal access token — set via FIGMA_TOKEN env var instead */
  token: z.string().optional(),
})

export const DSAIConfigSchema = z.object({
  name: z.string(),
  version: z.string().default('0.1.0'),
  sources: z.object({
    components: ComponentsSourceSchema.optional(),
    css: CssSourceSchema.optional(),
    figma: FigmaSourceSchema.optional(),
  }),
  output: z.object({
    dir: z.string().default('.'),
  }).default({ dir: '.' }),
})

export type DSAIConfig = z.infer<typeof DSAIConfigSchema>
export type ComponentsSourceConfig = z.infer<typeof ComponentsSourceSchema>
export type CssSourceConfig = z.infer<typeof CssSourceSchema>
export type FigmaSourceConfig = z.infer<typeof FigmaSourceSchema>
export type UsageDocsConfig = z.infer<typeof UsageDocsConfigSchema>

// ─── Manifest ─────────────────────────────────────────────────────────────────

export interface PropDefinition {
  type: string
  required: boolean
  default?: string
  description?: string
  /** Allowed values for string union / enum props */
  enum?: string[]
}

export interface ComponentCompositions {
  /** Components that MUST be present when this component is used */
  required?: string[]
  /** Components that are strongly recommended alongside this one */
  recommended?: string[]
  /** Components that may optionally be composed with this one */
  optional?: string[]
  /** Components that should NOT be used with this one */
  avoid?: string[]
}

export interface ComponentUsage {
  /** What this component is for and when to use it (vs alternatives) */
  intent?: string
  /** Hard constraints the LLM must follow */
  rules?: string[]
  compositions?: ComponentCompositions
  /** Token namespaces this component is designed to use, e.g. ["--color-brand-*", "--space-*"] */
  tokens?: string[]
  /** Short JSX usage examples */
  examples?: string[]
}

export interface ComponentEntry {
  name: string
  importPath: string
  props: Record<string, PropDefinition>
  usage?: ComponentUsage
}

export type TokenCategory =
  | 'color'
  | 'spacing'
  | 'typography'
  | 'radius'
  | 'shadow'
  | 'other'

export interface TokenEntry {
  /** CSS custom property name, e.g. "--color-primary" */
  name: string
  /** Resolved value, e.g. "#0070f3" */
  value: string
  category: TokenCategory
  /** Source file the token was found in */
  sourceFile: string
}

export interface DSAIManifest {
  generatedAt: string
  version: string
  components: ComponentEntry[]
  tokens: TokenEntry[]
}
