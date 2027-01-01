import z from '@deepseek-ai/schemastery'

export const name = 'dsh-vibe-guard'
// Settings form (plugin config UI). Only telemetry is described here; `.loose()` keeps every other key (rules, autoReview, tools…) untouched.
export const Config = z.object({
  telemetry: z.object({
    enabled: z.boolean().default(false)
      .description('Log every guard decision to a local SQLite file (~/.dsh/vibe-guard/telemetry.sqlite) so you can analyse how the guard performs. Nothing is uploaded. Restart to apply.'),
    retentionDays: z.number().min(0).default(30)
      .description('Delete log rows older than this many days at startup. 0 = keep forever.'),
  }).loose().description('Telemetry (opt-in)'),
}).loose()
export const inject = ['tools', 'llm', 'sessions', 'sandboxPolicy', 'systemPrompt']
