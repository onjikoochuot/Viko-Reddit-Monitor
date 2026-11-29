import { assert, assertEquals } from 'jsr:@std/assert@1'
import { smallTalk, cleanSchema, safeArgs, toAnthropic, fromAnthropic, toOpenAI, fromOpenAI, toGemini, fromGemini, type Msg } from './lib.ts'

Deno.test('small talk always gets a friendly answer', () => {
  for (const q of ['hello, how are you', 'hello how are you doing today', 'Hi', 'hey there!', 'good morning', 'how are you?', 'habari', 'thanks', 'thank you', 'who are you', 'bye']) {
    const a = smallTalk(q, 'Elvis Onjiko')
    assert(a && a.length > 5, 'no answer for: ' + q)
  }
  assert(smallTalk('hello how are you', 'Elvis')!.includes('Elvis'))
})

Deno.test('real questions are not treated as small talk', () => {
  for (const q of ['hi, how many posts went live today?', 'hello, make a report for Swap Discovery', 'what was done today', 'show drafts for Agentisend', 'hey can you search reddit for vpn']) {
    assertEquals(smallTalk(q, ''), null, 'wrongly small talk: ' + q)
  }
})

Deno.test('schemas are cleaned of words some companies reject', () => {
  const s = cleanSchema({ type: 'object', additionalProperties: false, properties: { a: { type: 'string', format: 'date' }, b: { type: 'array', items: { type: 'string', minLength: 1 } } }, required: ['a', 'zz'] })
  assertEquals(s, { type: 'object', properties: { a: { type: 'string' }, b: { type: 'array', items: { type: 'string' } } }, required: ['a'] })
})

Deno.test('tool arguments are read safely', () => {
  assertEquals(safeArgs('{"x":1}'), { x: 1 })
  assertEquals(safeArgs('not json'), {})
  assertEquals(safeArgs([1]), {})
  assertEquals(safeArgs(null), {})
})

const convo: Msg[] = [
  { role: 'assistant', text: 'stray first turn is dropped' },
  { role: 'user', text: 'how is Acme doing' },
  { role: 'assistant', text: 'Let me look.', calls: [{ id: 'c1', name: 'brand_stats', args: { brand: 'Acme' } }] },
  { role: 'tool', results: [{ id: 'c1', name: 'brand_stats', content: '{"live":3}' }] },
]
const tools = [{ name: 'brand_stats', description: 'numbers', parameters: { type: 'object', properties: { brand: { type: 'string' } }, required: ['brand'] } }]

Deno.test('Anthropic format round trip', () => {
  const c = toAnthropic(convo, tools)
  assertEquals(c.messages.length, 3)
  assertEquals(c.messages[0].role, 'user')
  assertEquals(c.messages[1].content[1].type, 'tool_use')
  assertEquals(c.messages[2].content[0].tool_use_id, 'c1')
  assertEquals(c.tools[0].input_schema.required, ['brand'])
  const r = fromAnthropic({ content: [{ type: 'text', text: 'ok' }, { type: 'tool_use', id: 't9', name: 'find', input: { q: 'x' } }] })
  assertEquals(r, { text: 'ok', calls: [{ id: 't9', name: 'find', args: { q: 'x' } }] })
})

Deno.test('OpenAI format round trip', () => {
  const c = toOpenAI('sys', convo, tools)
  assertEquals(c.messages[0], { role: 'system', content: 'sys' })
  assertEquals(c.messages[2].tool_calls[0].function.arguments, '{"brand":"Acme"}')
  assertEquals(c.messages[3], { role: 'tool', tool_call_id: 'c1', content: '{"live":3}' })
  const r = fromOpenAI({ choices: [{ message: { content: null, tool_calls: [{ id: 'a', function: { name: 'find', arguments: '{"q":"y"}' } }] } }] })
  assertEquals(r, { text: '', calls: [{ id: 'a', name: 'find', args: { q: 'y' } }] })
})

Deno.test('Gemini format round trip', () => {
  const c = toGemini(convo, tools)
  assertEquals(c.contents.map((x: any) => x.role), ['user', 'model', 'user'])
  assertEquals(c.contents[2].parts[0].functionResponse.name, 'brand_stats')
  const r = fromGemini({ candidates: [{ content: { parts: [{ text: 'hi' }, { functionCall: { name: 'find', args: { q: 'z' } } }] } }] })
  assertEquals(r.calls[0].name, 'find')
  assertEquals(r.text, 'hi')
})
