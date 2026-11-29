// Pure helpers for other-api (no network, no secrets) so they can be unit-tested with Deno.

// ---------- friendly small talk that never needs an API ----------
const GREET = /^\s*(hi+|hello+|hey+|hallo|hiya|howdy|good\s+(morning|afternoon|evening|day)|habari|niaje|mambo|sasa|jambo|yo)\b/i
const HOW = /\b(how\s+(are|r)\s+(you|u|ya)|how('?s| is)\s+(it going|life|your day)|how\s+do\s+you\s+do|you\s+(ok|okay|good|well)\??$|what'?s\s+up|wassup|sup\b)/i
const THANKS = /^\s*(thanks?|thank\s+you|thx|asante|cheers|great|perfect|nice|cool|ok(ay)?|awesome|good job|well done)\b[\s!.]*$/i
const WHO = /\b(who|what)\s+are\s+you\b|\byour\s+name\b|\bare\s+you\s+(a\s+)?(bot|robot|ai|human)\b/i
const BYE = /^\s*(bye|goodbye|see\s+you|later|good\s*night|kwaheri)\b/i

export function smallTalk(q: string, name = ''): string | null {
  const t = String(q || '').trim(), first = String(name || '').split(/\s+/)[0]
  if (!t) return null
  const hi = first ? ' ' + first : ''
  const words = t.split(/\s+/).length
  const greet = GREET.test(t), how = HOW.test(t)
  // only short, chatty messages; "hi, how many posts went live?" is a real question
  const realAsk = /\b(how\s+many|how\s+much|show|list|make|create|report|find|search|what\s+was|which|when|where|why|draft|brand|post|comment|link|upload|import)\b/i.test(t.replace(HOW, ''))
  if ((greet || how) && !realAsk && words <= 12) {
    if (how) return 'I am doing well, thank you for asking' + hi + '! Ready to help. You can ask me things like **what was done today?**, **how is a brand doing?**, or **make a report for a brand for last week**.'
    return 'Hello' + hi + '! How can I help today? Ask about the work, or tell me what to do, for example **show what is left to publish**.'
  }
  if (THANKS.test(t)) return 'You are welcome' + hi + '! Anything else?'
  if (BYE.test(t) && words <= 6) return 'Goodbye' + hi + '! I am here whenever you need me.'
  if (WHO.test(t) && words <= 12) return 'I am Viko, the assistant inside Reddit Monitor. I can look things up in your brands, drafts and links, make client reports, read files you attach, search Reddit and Google, and write posts and comments in a brand\'s voice. I always ask before I change anything.'
  return null
}

// ---------- one neutral chat format, converted to each AI company's format ----------
export type Call = { id: string; name: string; args: Record<string, unknown> }
export type Msg = { role: 'user' | 'assistant' | 'tool'; text?: string; calls?: Call[]; results?: { id: string; name: string; content: string }[] }
export type Tool = { name: string; description: string; parameters: Record<string, unknown> }

// keep only the JSON-schema words every company accepts
export function cleanSchema(s: any): any {
  if (!s || typeof s !== 'object') return { type: 'object', properties: {} }
  const o: any = {}
  for (const k of ['type', 'description', 'enum', 'required']) if (s[k] !== undefined) o[k] = s[k]
  if (s.properties && typeof s.properties === 'object') { o.properties = {}; for (const [k, v] of Object.entries(s.properties)) o.properties[k] = cleanSchema(v) }
  if (s.items) o.items = cleanSchema(s.items)
  if (o.type === 'object' && !o.properties) o.properties = {}
  if (Array.isArray(o.required) && o.properties) o.required = o.required.filter((k: string) => k in o.properties)
  return o
}

export function safeArgs(x: unknown): Record<string, unknown> {
  if (x && typeof x === 'object' && !Array.isArray(x)) return x as Record<string, unknown>
  if (typeof x === 'string') { try { const j = JSON.parse(x); return j && typeof j === 'object' && !Array.isArray(j) ? j : {} } catch { return {} } }
  return {}
}

// merge back-to-back turns of the same role; the first turn must be the user's
function tidy(msgs: Msg[]): Msg[] {
  const out: Msg[] = []
  for (const m of msgs || []) {
    if (!m || !m.role) continue
    if (!out.length && m.role !== 'user') continue
    out.push({ ...m })
  }
  return out
}

export function toAnthropic(msgs: Msg[], tools: Tool[]) {
  const messages: any[] = []
  for (const m of tidy(msgs)) {
    if (m.role === 'user') messages.push({ role: 'user', content: [{ type: 'text', text: String(m.text || ' ') }] })
    else if (m.role === 'assistant') {
      const c: any[] = []
      if (m.text) c.push({ type: 'text', text: m.text })
      for (const k of m.calls || []) c.push({ type: 'tool_use', id: k.id, name: k.name, input: k.args || {} })
      if (c.length) messages.push({ role: 'assistant', content: c })
    } else if (m.role === 'tool') messages.push({ role: 'user', content: (m.results || []).map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: String(r.content || '').slice(0, 20000) })) })
  }
  // Anthropic needs user/assistant to alternate: join neighbours with the same role
  const j: any[] = []
  for (const m of messages) { const l = j[j.length - 1]; if (l && l.role === m.role) l.content = [...l.content, ...m.content]; else j.push(m) }
  return { messages: j, tools: (tools || []).map((t) => ({ name: t.name, description: t.description, input_schema: cleanSchema(t.parameters) })) }
}
export function fromAnthropic(j: any): { text: string; calls: Call[] } {
  const c = Array.isArray(j?.content) ? j.content : []
  return {
    text: c.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n').trim(),
    calls: c.filter((x: any) => x.type === 'tool_use').map((x: any) => ({ id: String(x.id), name: String(x.name), args: safeArgs(x.input) })),
  }
}

export function toOpenAI(sys: string, msgs: Msg[], tools: Tool[]) {
  const messages: any[] = [{ role: 'system', content: sys }]
  for (const m of tidy(msgs)) {
    if (m.role === 'user') messages.push({ role: 'user', content: String(m.text || ' ') })
    else if (m.role === 'assistant') messages.push({ role: 'assistant', content: m.text || null, ...(m.calls && m.calls.length ? { tool_calls: m.calls.map((k) => ({ id: k.id, type: 'function', function: { name: k.name, arguments: JSON.stringify(k.args || {}) } })) } : {}) })
    else if (m.role === 'tool') for (const r of m.results || []) messages.push({ role: 'tool', tool_call_id: r.id, content: String(r.content || '').slice(0, 20000) })
  }
  return { messages, tools: (tools || []).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: cleanSchema(t.parameters) } })) }
}
export function fromOpenAI(j: any): { text: string; calls: Call[] } {
  const m = j?.choices?.[0]?.message || {}
  return {
    text: String(m.content || '').trim(),
    calls: (Array.isArray(m.tool_calls) ? m.tool_calls : []).map((k: any) => ({ id: String(k.id), name: String(k.function?.name || ''), args: safeArgs(k.function?.arguments) })).filter((k: Call) => k.name),
  }
}

export function toGemini(msgs: Msg[], tools: Tool[]) {
  const contents: any[] = []
  for (const m of tidy(msgs)) {
    if (m.role === 'user') contents.push({ role: 'user', parts: [{ text: String(m.text || ' ') }] })
    else if (m.role === 'assistant') {
      const parts: any[] = []
      if (m.text) parts.push({ text: m.text })
      for (const k of m.calls || []) parts.push({ functionCall: { name: k.name, args: k.args || {} } })
      if (parts.length) contents.push({ role: 'model', parts })
    } else if (m.role === 'tool') contents.push({ role: 'user', parts: (m.results || []).map((r) => ({ functionResponse: { name: r.name, response: { content: String(r.content || '').slice(0, 20000) } } })) })
  }
  const j: any[] = []
  for (const c of contents) { const l = j[j.length - 1]; if (l && l.role === c.role) l.parts = [...l.parts, ...c.parts]; else j.push(c) }
  return { contents: j, tools: tools && tools.length ? [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: cleanSchema(t.parameters) })) }] : undefined }
}
export function fromGemini(j: any): { text: string; calls: Call[] } {
  const parts = j?.candidates?.[0]?.content?.parts || []
  return {
    text: parts.map((p: any) => p.text || '').join('').trim(),
    calls: parts.filter((p: any) => p.functionCall).map((p: any, i: number) => ({ id: 'g' + i + '_' + String(p.functionCall.name), name: String(p.functionCall.name), args: safeArgs(p.functionCall.args) })),
  }
}

// AnyAPI answers sometimes escape markdown characters
export function unEscape(a: string) { return String(a || '').replace(/\\([\[\]_*])/g, '$1').trim() }
