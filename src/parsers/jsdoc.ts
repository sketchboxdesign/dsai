import { Project, Node, type SourceFile, type JSDoc } from 'ts-morph'
import type {
  ComponentEntry,
  ComponentUsage,
  ComponentCompositions,
  PropDefinition,
} from '../types/manifest.ts'

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Parse a TypeScript source file or .d.ts and extract component entries.
 * Components are identified as exported function/const declarations whose
 * name starts with an uppercase letter (React component convention).
 */
export function parseJSDoc(filePath: string, importPath: string): ComponentEntry[] {
  const project = new Project({ skipAddingFilesFromTsConfig: true })
  const sourceFile = project.addSourceFileAtPath(filePath)
  return extractComponents(sourceFile, importPath)
}

/**
 * Parse TypeScript source code string (no file needed).
 */
export function parseJSDocFromSource(
  source: string,
  importPath: string,
  fileName = 'component.tsx',
): ComponentEntry[] {
  const project = new Project({ skipAddingFilesFromTsConfig: true })
  const sourceFile = project.createSourceFile(fileName, source, { overwrite: true })
  return extractComponents(sourceFile, importPath)
}

// ─── Internals ────────────────────────────────────────────────────────────────

function extractComponents(sourceFile: SourceFile, importPath: string): ComponentEntry[] {
  const entries: ComponentEntry[] = []

  // Exported function declarations: export function Button(...) {}
  for (const fn of sourceFile.getFunctions()) {
    if (!fn.isExported()) continue
    const name = fn.getName()
    if (!name || !isComponentName(name)) continue
    const jsDocs = fn.getJsDocs()
    const propsInterface = findPropsInterface(sourceFile, name)
    entries.push({
      name,
      importPath,
      props: propsInterface ? extractProps(propsInterface) : {},
      usage: extractUsage(jsDocs),
    })
  }

  // Exported variable declarations: export const Button = ...
  for (const varDecl of sourceFile.getVariableDeclarations()) {
    const varStatement = varDecl.getVariableStatement()
    if (!varStatement?.isExported()) continue
    const name = varDecl.getName()
    if (!isComponentName(name)) continue
    const jsDocs = varStatement.getJsDocs()
    const propsInterface = findPropsInterface(sourceFile, name)
    entries.push({
      name,
      importPath,
      props: propsInterface ? extractProps(propsInterface) : {},
      usage: extractUsage(jsDocs),
    })
  }

  // Exported type aliases for forwardRef components (common in .d.ts):
  // export declare const Button: React.ForwardRefExoticComponent<ButtonProps>
  for (const typeAlias of sourceFile.getTypeAliases()) {
    if (!typeAlias.isExported()) continue
    const name = typeAlias.getName()
    if (!isComponentName(name)) continue
    const jsDocs = typeAlias.getJsDocs()
    const propsInterface = findPropsInterface(sourceFile, name)
    if (entries.find((e) => e.name === name)) continue // already captured
    entries.push({
      name,
      importPath,
      props: propsInterface ? extractProps(propsInterface) : {},
      usage: extractUsage(jsDocs),
    })
  }

  return entries
}

function isComponentName(name: string): boolean {
  return /^[A-Z]/.test(name)
}

function findPropsInterface(sourceFile: SourceFile, componentName: string) {
  // Convention: ButtonProps, ButtonProperties, ButtonOptions
  const candidates = [`${componentName}Props`, `${componentName}Properties`, `${componentName}Options`]
  for (const candidate of candidates) {
    const iface = sourceFile.getInterface(candidate)
    if (iface) return iface
    const typeAlias = sourceFile.getTypeAlias(candidate)
    if (typeAlias) return typeAlias
  }
  return null
}

function extractProps(
  node: ReturnType<SourceFile['getInterface']> | ReturnType<SourceFile['getTypeAlias']>,
): Record<string, PropDefinition> {
  const props: Record<string, PropDefinition> = {}
  if (!node) return props

  const members = Node.isInterfaceDeclaration(node)
    ? node.getProperties()
    : []

  for (const member of members) {
    if (!Node.isPropertySignature(member)) continue
    const name = member.getName()
    const typeText = member.getType().getText()
    const isOptional = member.hasQuestionToken()
    const jsDocs = member.getJsDocs()

    const description = jsDocs
      .map((d) => d.getDescription().trim())
      .filter(Boolean)
      .join(' ')

    const defaultTag = jsDocs
      .flatMap((d) => d.getTags())
      .find((t) => t.getTagName() === 'default')
    const defaultValue = defaultTag?.getComment()?.toString().trim()

    // Extract enum values from string union type: "primary" | "secondary" | "ghost"
    const enumValues = extractEnumFromType(typeText)

    props[name] = {
      type: typeText,
      required: !isOptional,
      ...(description && { description }),
      ...(defaultValue && { default: defaultValue }),
      ...(enumValues.length > 0 && { enum: enumValues }),
    }
  }

  return props
}

function extractEnumFromType(typeText: string): string[] {
  // Match: "primary" | "secondary" | "ghost"
  const matches = typeText.match(/"([^"]+)"/g)
  if (!matches || matches.length < 2) return []
  return matches.map((m) => m.replace(/"/g, ''))
}

function extractUsage(jsDocs: JSDoc[]): ComponentUsage | undefined {
  if (jsDocs.length === 0) return undefined

  const usage: ComponentUsage = {}
  const compositions: ComponentCompositions = {}

  for (const doc of jsDocs) {
    // Description → intent (unless @usage-intent overrides it)
    const description = doc.getDescription().trim()
    if (description && !usage.intent) {
      usage.intent = description
    }

    for (const tag of doc.getTags()) {
      const tagName = tag.getTagName()
      const comment = tag.getComment()?.toString().trim() ?? ''

      switch (tagName) {
        case 'usage-intent':
          usage.intent = comment
          break
        case 'usage-rule':
          usage.rules = [...(usage.rules ?? []), comment]
          break
        case 'usage-token':
          usage.tokens = [...(usage.tokens ?? []), comment]
          break
        case 'usage-required':
          compositions.required = [...(compositions.required ?? []), comment]
          break
        case 'usage-recommended':
          compositions.recommended = [...(compositions.recommended ?? []), comment]
          break
        case 'usage-optional':
          compositions.optional = [...(compositions.optional ?? []), comment]
          break
        case 'usage-avoid':
          compositions.avoid = [...(compositions.avoid ?? []), comment]
          break
        case 'example':
          usage.examples = [...(usage.examples ?? []), comment]
          break
      }
    }
  }

  if (Object.keys(compositions).length > 0) {
    usage.compositions = compositions
  }

  const hasContent =
    usage.intent ||
    usage.rules?.length ||
    usage.tokens?.length ||
    usage.examples?.length ||
    usage.compositions

  return hasContent ? usage : undefined
}
