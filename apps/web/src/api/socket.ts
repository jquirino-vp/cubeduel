import { io, type Socket } from "socket.io-client";

const WS_URL = import.meta.env.VITE_WS_URL ?? "";

let sharedSocket: Socket | null = null;

export function connectSocket(): Socket {
  if (sharedSocket) {
    if (!sharedSocket.connected) {
      sharedSocket.connect();
    }
    return sharedSocket;
  }

  sharedSocket = io(WS_URL || undefined, {
    withCredentials: true,
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: 20,
    reconnectionDelay: 1000,
  });

  return sharedSocket;
}

export function getSocket(): Socket | null {
  return sharedSocket;
}

export function disconnectSocket(): void {
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }
}
