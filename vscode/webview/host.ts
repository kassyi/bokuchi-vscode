import type { HostRequest, ToHost, ToWebview } from '../shared/protocol';

interface VsCodeApi {
  postMessage(message: ToHost): void;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const api = acquireVsCodeApi();
const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
let nextId = 1;

export function post(message: ToHost): void {
  api.postMessage(message);
}

export function saveState(state: { uri: string }): void {
  api.setState(state);
}

export function request(body: HostRequest): Promise<unknown> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    post({ type: 'request', id, request: body });
  });
}

export function onMessage(listener: (message: Exclude<ToWebview, { type: 'response' }>) => void): () => void {
  const handler = (event: MessageEvent<ToWebview>) => {
    const message = event.data;
    if (message.type !== 'response') {
      listener(message);
      return;
    }
    const entry = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.ok) entry?.resolve(message.value);
    else entry?.reject(new Error(message.error));
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}
