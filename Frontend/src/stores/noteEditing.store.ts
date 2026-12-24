import { create } from 'zustand';
import { Socket } from 'socket.io-client';
import { getSocketClient } from '@/lib/socketClient';
import { useAuthStore } from '@/stores/auth.store';
import type { Note } from '@/types/note.types';
import { toast } from 'sonner';

interface ActiveUser {
  userId: string;
  fullname: string;
}

interface NoteEditingState {
  noteId: string | null;
  note: Note | null;
  title: string;
  content: string;
  description: string;
  tags: string[];
  isPinned: boolean;
  activeUsers: ActiveUser[];
  lastRemoteSync: { title: string; content: string; description: string; tags: string[]; at: number } | null;

  socket: Socket | null;
  isConnected: boolean;

  setNote: (note: Note) => void;
  updateTitle: (title: string) => void;
  updateDescription: (description: string) => void;
  updateTags: (tags: string[]) => void;

  initializeSocket: (noteId: string) => void;
  cleanupSocket: () => void;

  handleUserJoined: (data: { user: { userId: string; fullname: string }; activeUsers: ActiveUser[] }) => void;
  handleUserLeft: (data: { user: { userId: string; fullname: string }; activeUsers: ActiveUser[] }) => void;
  handleNoteUpdated: (data: { title?: string; content?: string; description?: string; tags?: string[]; savedBy?: string }) => void;
  handleNoteData: (data: Note) => void;
}

/**
 * Ephemeral state for active note metadata and Socket.IO app-level events.
 * Document CRDT content, cursors, and live presence run via Hocuspocus / Yjs.
 */
export const useNoteEditingStore = create<NoteEditingState>((set, get) => {
  let currentNoteId: string | null = null;
  let listenersSetup = false;
  let connectOnceHandler: (() => void) | null = null;
  let cleanupTimeout: ReturnType<typeof setTimeout> | null = null;
  let boundHandlers: Array<[string, (...args: any[]) => void]> = [];

  const detachListeners = (socket: Socket) => {
    boundHandlers.forEach(([event, handler]) => {
      socket.off(event, handler);
    });
    boundHandlers = [];

    if (connectOnceHandler) {
      socket.off('connect', connectOnceHandler);
      connectOnceHandler = null;
    }

    listenersSetup = false;
  };

  return {
    noteId: null,
    note: null,
    title: '',
    content: '',
    description: '',
    tags: [],
    isPinned: false,
    activeUsers: [],
    lastRemoteSync: null,
    socket: null,
    isConnected: false,

    setNote: (note) => {
      set({
        note,
        noteId: note._id,
        title: note.title || '',
        content: note.content || '',
        description: note.description || '',
        tags: note.tags || [],
        isPinned: note.isPinned || false,
      });
    },

    updateTitle: (title) => {
      set({ title });
      const { socket, noteId, isConnected } = get();
      if (socket && noteId && isConnected) {
        socket.emit('editNote', noteId, { title });
      }
    },

    updateDescription: (description) => {
      set({ description });
      const { socket, noteId, isConnected } = get();
      if (socket && noteId && isConnected) {
        socket.emit('editNote', noteId, { description });
      }
    },

    updateTags: (tags) => {
      set({ tags });
      const { socket, noteId, isConnected } = get();
      if (socket && noteId && isConnected) {
        socket.emit('editNote', noteId, { tags });
      }
    },

    initializeSocket: (noteId) => {
      const { token } = useAuthStore.getState();
      if (!token) return;

      const socket = getSocketClient(token);
      if (!socket) return;

      if (cleanupTimeout) {
        clearTimeout(cleanupTimeout);
        cleanupTimeout = null;
      }

      if (currentNoteId === noteId && listenersSetup) {
        return;
      }

      if (currentNoteId !== null && currentNoteId !== noteId) {
        detachListeners(socket);
        socket.emit('leaveNote', currentNoteId);
        set({ activeUsers: [] });
      }

      currentNoteId = noteId;
      set({ socket, noteId, isConnected: socket.connected });

      const setupListeners = () => {
        detachListeners(socket);

        const register = (event: string, handler: (...args: any[]) => void) => {
          boundHandlers.push([event, handler]);
          socket.on(event, handler);
        };

        register('connect', () => {
          set({ isConnected: true });
          socket.emit('joinNote', noteId);
        });
        register('disconnect', () => {
          set({ isConnected: false });
        });
        register('userJoined', (data) => get().handleUserJoined(data));
        register('userLeft', (data) => get().handleUserLeft(data));
        register('noteUpdated', (data) => get().handleNoteUpdated(data));
        register('noteData', (data) => get().handleNoteData(data));

        listenersSetup = true;
      };

      if (socket.connected) {
        setupListeners();
        socket.emit('joinNote', noteId);
      } else {
        if (connectOnceHandler) {
          socket.off('connect', connectOnceHandler);
        }
        connectOnceHandler = () => {
          set({ isConnected: true });
          setupListeners();
          socket.emit('joinNote', noteId);
        };
        socket.once('connect', connectOnceHandler);
      }
    },

    cleanupSocket: () => {
      const { socket, noteId } = get();
      if (cleanupTimeout) {
        clearTimeout(cleanupTimeout);
      }

      cleanupTimeout = setTimeout(() => {
        if (socket) {
          detachListeners(socket);
          if (noteId) {
            socket.emit('leaveNote', noteId);
          }
        }

        currentNoteId = null;
        listenersSetup = false;
        cleanupTimeout = null;
        set({
          noteId: null,
          note: null,
          socket: null,
          isConnected: false,
          activeUsers: [],
          lastRemoteSync: null,
        });
      }, 150);
    },

    handleUserJoined: (data) => {
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      const joiningUserId = data.user.userId?.toString();
      if (!joiningUserId) return;

      set({ activeUsers: [...data.activeUsers] });

      const joinLeaveEnabled = get().note?.settings?.notifications?.joinLeave !== false;
      if (joiningUserId !== currentUserId && joinLeaveEnabled) {
        toast.success(`${data.user.fullname} joined the note`, {
          id: `user-joined-${joiningUserId}`,
          duration: 2000,
        });
      }
    },

    handleUserLeft: (data) => {
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      const leavingUserId = data.user.userId?.toString();
      if (!leavingUserId) return;

      set({ activeUsers: [...data.activeUsers] });

      const joinLeaveEnabled = get().note?.settings?.notifications?.joinLeave !== false;
      if (leavingUserId !== currentUserId && joinLeaveEnabled) {
        toast.info(`${data.user.fullname} left the note`, {
          id: `user-left-${leavingUserId}`,
          duration: 2000,
        });
      }
    },

    handleNoteUpdated: (data) => {
      const state = get();
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      const isRemote = !data.savedBy || data.savedBy.toString() !== currentUserId;
      if (!isRemote) return;

      const nextTitle = data.title !== undefined && data.title !== null ? data.title : state.title;
      const nextDescription = data.description !== undefined && data.description !== null ? data.description : state.description;
      const nextTags = data.tags !== undefined && data.tags !== null ? data.tags : state.tags;

      set({
        title: nextTitle,
        description: nextDescription,
        tags: nextTags,
        lastRemoteSync: {
          title: nextTitle,
          content: state.content,
          description: nextDescription,
          tags: nextTags,
          at: Date.now(),
        },
      });
    },

    handleNoteData: (data) => {
      // Do not overwrite in-progress local edits if user already hydrated this note
      if (!get().note) {
        get().setNote(data);
      }
    },
  };
});
