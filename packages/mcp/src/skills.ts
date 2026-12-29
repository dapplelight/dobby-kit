import {
  type Skill,
  type SkillSource,
  SkillsExtension,
} from "@modelcontextprotocol/server/ext/skills"
import { BUNDLED_SKILLS } from "./generated/skills.js"

export type BundledSkill = {
  entry: Skill
  load: () => Promise<{ text: string }>
}

/** Only generated, literal imports can supply content. A request URI is never a path. */
export function skillSource(bundles: readonly BundledSkill[]) {
  const find = (uri: string) => bundles.find(({ entry }) => entry.uri === uri)
  return {
    list: async () => ({ skills: bundles.map(({ entry }) => entry) }),
    get: async (uri: string) => find(uri)?.entry,
    listResources: async () =>
      bundles.map(({ entry: { uri, frontmatter } }) => ({
        uri,
        name: frontmatter.name,
        description: frontmatter.description,
        mimeType: "text/markdown",
      })),
    read: async (uri: string) => {
      const bundle = find(uri)
      if (!bundle) return undefined
      const { text } = await bundle.load()
      return { text, mimeType: "text/markdown" }
    },
  } satisfies SkillSource
}

export const skills = new SkillsExtension({ source: skillSource(BUNDLED_SKILLS), strict: true })
