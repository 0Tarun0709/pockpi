import { randomUUID } from 'node:crypto';
import type { SessionManager } from '@earendil-works/pi-coding-agent';

export type ToolMessage = { role: 'tool'; id: string; name: string; args: unknown; output?: unknown; startedAt?: number; endedAt?: number; state: 'running' | 'done' | 'error' | 'unknown' };
export type TextMessage = { role: 'user' | 'assistant'; text: string };
export type ThinkingMessage = { role: 'thinking'; id: string; state: 'running' | 'done'; startedAt?: number; endedAt?: number };
export type DisplayMessage = TextMessage | { role: 'source'; via: 'tailscale' | 'local' } | ToolMessage | ThinkingMessage;
type Entry = ReturnType<SessionManager['getBranch']>[number];
type HistoryNode = { entry: Entry; parent: () => HistoryNode | undefined };
const pageTurns = 30;

export function display(message: any): TextMessage | undefined {
  if (message?.role !== 'user' && message?.role !== 'assistant') return;
  const text = typeof message.content === 'string' ? message.content :
    message.content?.filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n');
  if (text) return { role: message.role, text };
}

export function historyHead(manager: Pick<SessionManager, 'getBranch' | 'getLeafEntry' | 'getEntry'>): HistoryNode | undefined {
  if (manager.getLeafEntry && manager.getEntry) {
    const node = (entry: Entry | undefined | null): HistoryNode | undefined => entry ? {
      entry, parent: () => node(entry.parentId ? manager.getEntry(entry.parentId) : undefined),
    } : undefined;
    return node(manager.getLeafEntry());
  }
  // Older hosts without entry lookup still defer transcript formatting.
  const entries = manager.getBranch();
  const node = (index: number): HistoryNode | undefined => index < 0 ? undefined : { entry: entries[index], parent: () => node(index - 1) };
  return node(entries.length - 1);
}

function source(entry: Entry): DisplayMessage | undefined {
  if (entry.type !== 'custom' || entry.customType !== 'pi-pocket-prompt') return;
  const via = (entry.data as { via?: unknown } | undefined)?.via;
  if (via === 'tailscale' || via === 'local') return { role: 'source', via };
}

export class Transcript {
  id = randomUUID();
  revision = 0;
  live: DisplayMessage[] = [];
  tools = new Map<string, ToolMessage>();
  mutable = new Set<number>();
  private history = new Map<string, HistoryNode>();
  private cursors = new WeakMap<Entry, string>();
  private head: string | null = null;

  constructor(head?: HistoryNode) { this.head = this.cursor(head); }

  private cursor(node?: HistoryNode) {
    if (!node) return null;
    const existing = this.cursors.get(node.entry);
    if (existing) return existing;
    const id = `h${this.history.size}`;
    this.history.set(id, node);
    this.cursors.set(node.entry, id);
    return id;
  }

  push(message: DisplayMessage) {
    const index = this.live.push(message) - 1;
    if (message.role === 'tool') this.tools.set(message.id, message);
    if ((message.role === 'tool' || message.role === 'thinking') && message.state === 'running') this.mutable.add(index);
    this.revision++;
    return index;
  }

  changed(message?: ToolMessage | ThinkingMessage) {
    if (message && message.state !== 'running') {
      for (const i of this.mutable) if (this.live[i] === message) this.mutable.delete(i);
    }
    this.revision++;
  }

  private livePage(end: number, turns = pageTurns) {
    let start = end;
    while (start > 0) {
      if (this.live[--start].role === 'user' && --turns === 0) {
        if (this.live[start - 1]?.role === 'source') start--;
        break;
      }
    }
    return start;
  }

  older(cursor: string | null, turns = pageTurns): { messages: DisplayMessage[]; before: string | null } | undefined {
    if (cursor === null) return { messages: [], before: null };
    if (/^l[1-9]\d*$/.test(cursor)) {
      const end = Number(cursor.slice(1));
      if (end > this.live.length) return;
      const start = this.livePage(end, turns);
      return { messages: this.live.slice(start, end), before: start ? `l${start}` : this.head };
    }
    let node = this.history.get(cursor);
    if (!node) return;
    const entries: Entry[] = [];
    for (; node; node = node.parent()) {
      const { entry } = node;
      if (!turns && entry.type === 'message') break;
      entries.push(entry);
      if (entry.type === 'message' && entry.message.role === 'user') turns--;
    }
    const messages: DisplayMessage[] = [];
    const tools = new Map<string, ToolMessage>();
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      const marker = source(entry);
      if (marker) messages.push(marker);
      if (entry.type !== 'message') continue;
      const message = entry.message;
      if (message.role === 'assistant' && message.content.some(part => part.type === 'thinking')) {
        messages.push({ role: 'thinking', id: `history:${entry.id ?? cursor + ':' + i}`, state: 'done' });
      }
      const text = display(message);
      if (text) messages.push(text);
      if (message.role === 'assistant') {
        for (const part of message.content) if (part.type === 'toolCall') {
          const tool: ToolMessage = { role: 'tool', id: part.id, name: part.name, args: part.arguments, startedAt: message.timestamp, state: 'unknown' };
          tools.set(part.id, tool);
          messages.push(tool);
        }
      } else if (message.role === 'toolResult') {
        const tool = tools.get(message.toolCallId);
        const result = { output: { content: message.content, details: message.details }, endedAt: message.timestamp, state: message.isError ? 'error' as const : 'done' as const };
        if (tool) Object.assign(tool, result);
        else messages.push({ role: 'tool', id: message.toolCallId, name: message.toolName, args: undefined, ...result });
      }
    }
    return { messages, before: this.cursor(node) };
  }

  snapshot(params: URLSearchParams, streaming?: TextMessage) {
    // Keep sending the tail from the first unfinished tool/thinking row so
    // a browser that skips a poll still receives its final state.
    const base = { transcript: this.id, revision: this.revision, after: this.mutable.values().next().value ?? this.live.length };
    const after = Number(params.get('after'));
    if (params.get('transcript') === this.id && params.has('after') && Number.isSafeInteger(after) && after >= 0 && after <= this.live.length) {
      if (params.get('revision') === String(this.revision)) return base;
      return { ...base, from: after, messages: this.tail(after, streaming) };
    }
    const from = Math.min(this.livePage(this.live.length), base.after);
    const remaining = pageTurns - this.live.slice(from).filter(message => message.role === 'user').length;
    const history = !from && remaining > 0 ? this.older(this.head, remaining)! : { messages: [], before: from ? `l${from}` : this.head };
    return { ...base, from, history: history.messages, before: history.before, messages: this.tail(from, streaming) };
  }

  private tail(from: number, streaming?: TextMessage) {
    const messages = this.live.slice(from);
    if (streaming) messages.push(streaming);
    return messages;
  }
}
