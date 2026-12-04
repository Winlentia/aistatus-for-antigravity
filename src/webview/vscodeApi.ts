import {
  type HostToWebviewMessage,
  type WebviewToHostMessage,
  isHostToWebviewMessage,
} from '../shared/protocol';

export interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let cachedApi: VsCodeApi | null = null;

function createFallbackVsCodeApi(): VsCodeApi {
  let memoryState: unknown = undefined;

  return {
    postMessage: () => {
      // No-op outside VS Code webview host.
    },
    getState: () => memoryState,
    setState: (state: unknown) => {
      memoryState = state;
    },
  };
}

export function getVsCodeApi(): VsCodeApi {
  if (cachedApi !== null) {
    return cachedApi;
  }

  if (typeof acquireVsCodeApi === 'function') {
    cachedApi = acquireVsCodeApi();
  } else {
    cachedApi = createFallbackVsCodeApi();
  }

  return cachedApi;
}

export function postToHost(message: WebviewToHostMessage): void {
  getVsCodeApi().postMessage(message);
}

export function onHostMessage(handler: (message: HostToWebviewMessage) => void): () => void {
  const listener = (event: MessageEvent<unknown>): void => {
    if (isHostToWebviewMessage(event.data)) {
      handler(event.data);
    }
  };

  window.addEventListener('message', listener);

  return () => {
    window.removeEventListener('message', listener);
  };
}
