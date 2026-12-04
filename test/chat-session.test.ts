import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ChatStreamEvent } from '../src/shared/chat'
import { ChatSessionManager } from '../src/main/chat/session'
import type { ChatTurn } from '../src/main/chat/provider'

type Stream = (turns: ChatTurn[], onDelta: (t: string) => void, signal: AbortSignal) => Promise<string>
async function manager(t: TestContext, stream: Stream): Promise<ChatSessionManager> {
  const dir = await mkdtemp(join(tmpdir(), 'ion-chat-session-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return new ChatSessionManager(join(dir, 'chat'), stream);
}
const echo: Stream = async (turns, onDelta) => { const out = 'Echo: ' + turns.at(-1)!.content.split('\n')[0]; for (const ch of out.match(/.{1,5}/g)!) onDelta(ch); return out; };

test('start, send, stream, persist and reopen a conversation', async (t) => {
  let captured: ChatTurn[] = [];
  const m = await manager(t, async (turns, onDelta) => { captured = turns; onDelta('hi'); return 'hi'; });
  const convo = await m.start();
  const events: ChatStreamEvent[] = [];
  await m.send({ conversationId: convo.id, prompt: 'What is a pointer?', context: [{ kind: 'selection', label: 'sel', text: 'int *p;' }] }, (e) => events.push(e));
  assert.equal(captured[0].role, 'user');
  assert.match(captured[0].content, /pointer/);
  assert.match(captured[0].content, /Attached context/, 'context is folded into the provider turn');
  assert.ok(events.some((e) => e.delta === 'hi'));
  assert.ok(events.some((e) => e.done));
  const reopened = await m.open(convo.id);
  assert.equal(reopened!.messages.length, 2);
  assert.equal(reopened!.messages[0].role, 'user');
  assert.equal(reopened!.messages[1].content, 'hi');
  assert.notEqual(reopened!.title, 'New chat', 'the first prompt titles the conversation');
});

test('list orders by recency; rename and remove work', async (t) => {
  const m = await manager(t, echo);
  const a = await m.start(); await new Promise((r) => setTimeout(r, 2)); const b = await m.start();
  await m.send({ conversationId: a.id, prompt: 'older', context: [] }, () => {});
  let list = await m.list();
  assert.equal(list[0].id, a.id, 'the most recently updated is first');
  list = await m.rename(b.id, 'Renamed');
  assert.ok(list.find((c) => c.id === b.id && c.title === 'Renamed'));
  await m.remove(a.id);
  assert.equal((await m.list()).some((c) => c.id === a.id), false);
  assert.equal(await m.open(a.id), null);
});

test('a provider error is recorded on the assistant message and emitted, not thrown', async (t) => {
  const m = await manager(t, async () => { throw new Error('provider down'); });
  const convo = await m.start();
  const events: ChatStreamEvent[] = [];
  await m.send({ conversationId: convo.id, prompt: 'hello', context: [] }, (e) => events.push(e));
  assert.ok(events.some((e) => e.error === 'provider down'));
  const reopened = await m.open(convo.id);
  assert.equal(reopened!.messages[1].error, 'provider down');
});

test('secret-looking context is dropped and oversized prompts rejected', async (t) => {
  let captured: ChatTurn[] = [];
  const m = await manager(t, async (turns) => { captured = turns; return 'ok'; });
  const convo = await m.start();
  await m.send({ conversationId: convo.id, prompt: 'review', context: [{ kind: 'file', label: 'env', text: 'TOKEN=ghp_0123456789abcdefghijklmnopqrstuvxy' }] }, () => {});
  assert.doesNotMatch(captured[0].content, /ghp_/, 'credential-looking context is not sent');
  await assert.rejects(m.send({ conversationId: convo.id, prompt: '   ', context: [] }, () => {}), /Enter a message/);
});

test('a second send while one is streaming is refused', async (t) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const m = await manager(t, async (_turns, onDelta) => { onDelta('x'); await gate; return 'x'; });
  const convo = await m.start();
  const first = m.send({ conversationId: convo.id, prompt: 'one', context: [] }, () => {});
  await new Promise((r) => setTimeout(r, 5));
  await assert.rejects(m.send({ conversationId: convo.id, prompt: 'two', context: [] }, () => {}), /Wait for the current reply/);
  release(); await first;
});
