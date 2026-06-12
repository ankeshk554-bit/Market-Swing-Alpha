declare module 'ws' {
  import { EventEmitter } from 'events';
  import type { Socket } from 'net';

  class WebSocket extends EventEmitter {
    constructor(address: string | URL, options?: {
      socket?: Socket;
      [key: string]: any;
    });
    send(data: string | Buffer): void;
    close(): void;
    addEventListener(event: string, listener: (...args: any[]) => void): void;
    removeEventListener(event: string, listener: (...args: any[]) => void): void;
    on(event: string, listener: (...args: any[]) => void): this;
    readyState: number;
  }

  namespace WebSocket {
    const CONNECTING: number;
    const OPEN: number;
    const CLOSING: number;
    const CLOSED: number;
  }

  export = WebSocket;
  export default WebSocket;
}
