import { io, Socket } from 'socket.io-client';
import { useAuthStore } from '@/stores/auth.store';
import { toast } from 'sonner';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:3000';

let socketInstance: Socket | null = null;

export const getSocketClient = (token?: string): Socket | null => {
  const authToken = token || useAuthStore.getState().token;
  if (!authToken) {
    return null;
  }

  // Reuse existing socket even while connecting/reconnecting to prevent duplicate connections
  if (socketInstance) {
    socketInstance.auth = { token: authToken };
    if (socketInstance.disconnected) {
      socketInstance.connect();
    }
    return socketInstance;
  }

  socketInstance = io(SOCKET_URL, {
    auth: { token: authToken },
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
    reconnectionAttempts: Infinity,
    timeout: 20000,
    randomizationFactor: 0.5,
  });

  socketInstance.on('disconnect', (reason) => {
    if (reason === 'io server disconnect' && socketInstance) {
      socketInstance.connect();
    }
  });

  socketInstance.on('reconnect_failed', () => {
    console.error('Socket reconnection failed after all attempts');
  });

  socketInstance.on('connect_error', (error) => {
    console.error('Socket connection error:', error);
    if (error.message.includes('authentication') || error.message.includes('Authentication') || error.message.includes('Unauthorized')) {
      useAuthStore.getState().clearAuth();
      window.location.href = '/login';
    }
  });

  socketInstance.on('rateLimitExceeded', (data: { message?: string; retryAfter?: number }) => {
    toast.error(data.message || 'Rate limit exceeded. Please slow down.', {
      id: 'socket-rate-limit',
      duration: 5000,
    });
  });

  socketInstance.on('error', (error: { message?: string; code?: string }) => {
    if (error.code === 'TOKEN_EXPIRED' || error.code === 'AUTH_FAILED') {
      useAuthStore.getState().clearAuth();
      window.location.href = '/login';
    } else {
      console.error('Socket Error:', error.message || 'An error occurred');
    }
  });

  return socketInstance;
};

export const disconnectSocketClient = (): void => {
  if (socketInstance !== null) {
    socketInstance.disconnect();
    socketInstance = null;
  }
};

export const reconnectSocketClient = (token: string): Socket | null => {
  disconnectSocketClient();
  return getSocketClient(token);
};

export { SOCKET_URL };

