import { create } from 'zustand';
import { Socket } from 'socket.io-client';
import { getSocketClient } from '@/lib/socketClient';
import { useAuthStore } from '@/stores/auth.store';
import type { Note } from '@/types/note.types';
import { toast } from 'sonner';

export interface Operation {
  type: 'insert' | 'delete';
  position: number;
  content: string;
  userId: string;
  timestamp: number;
  version?: number;
}

export interface CursorPosition {
  userId: string;
  userFullname: string;
  position: number;
  timestamp: number;
}

interface ActiveUser {
  userId: string;
  fullname: string;
}

interface TypingUser {
  userId: string;
  userFullname: string;
  timestamp: number;
}

interface NoteEditingState {
  // Note data
  noteId: string | null;
  note: Note | null;
  title: string;
  content: string;
  previousContent: string; // For operation generation
  description: string;
  tags: string[];
  isPinned: boolean;

  // Real-time collaboration
  activeUsers: ActiveUser[];
  typingUsers: TypingUser[];
  cursorPositions: Map<string, CursorPosition>;
  lastRemoteSync: { title: string; content: string; description: string; tags: string[]; at: number } | null;

  // Socket connection
  socket: Socket | null;
  isConnected: boolean;

  // Actions - Note data
  setNote: (note: Note) => void;
  updateTitle: (title: string) => void;
  updateContent: (content: string, emitOperation?: boolean) => void;
  updateDescription: (description: string) => void;
  updateTags: (tags: string[]) => void;
  togglePin: () => void;

  // Actions - Socket
  initializeSocket: (noteId: string) => void;
  cleanupSocket: () => void;
  emitOperation: (operation: Operation) => void;
  emitCursorMove: (position: number) => void;
  emitTypingStart: () => void;
  emitTypingStop: () => void;

  // Actions - Event handlers
  handleUserJoined: (data: { user: { userId: string; fullname: string }; activeUsers: ActiveUser[] }) => void;
  handleUserLeft: (data: { user: { userId: string; fullname: string }; activeUsers: ActiveUser[] }) => void;
  handleUserTyping: (data: { userId: string; userFullname: string; timestamp: number }) => void;
  handleUserStoppedTyping: (data: { userId: string; timestamp: number }) => void;
  handleOperationApplied: (data: { operation: Operation; conflicts?: unknown[]; updatedContent: string; timestamp: number }) => void;
  handleNoteUpdated: (data: { title?: string; content?: string; description?: string; tags?: string[]; savedBy?: string; savedAt?: string | Date | number }) => void;
  handleCursorMoved: (data: { userId: string; userFullname: string; position: number; timestamp: number }) => void;
  handleNoteData: (data: Note) => void;
}

// Note: Operation-based sync is disabled due to HTML/plain-text position mismatch issues.
// Using full content sync instead, which is reliable for HTML content.

// Event deduplication system to prevent processing same event multiple times
class EventDeduplicator {
  private processedEvents: Map<string, number> = new Map();
  private readonly TTL_MS = 2000; // 2 seconds deduplication window

  isDuplicate(signature: string): boolean {
    const now = Date.now();
    const lastProcessed = this.processedEvents.get(signature);

    if (lastProcessed && (now - lastProcessed) < this.TTL_MS) {
      return true;
    }

    this.processedEvents.set(signature, now);
    this.cleanup(now);
    return false;
  }

  private cleanup(now: number) {
    // Remove entries older than TTL to prevent memory leaks
    for (const [key, timestamp] of this.processedEvents.entries()) {
      if (now - timestamp > this.TTL_MS * 2) {
        this.processedEvents.delete(key);
      }
    }
  }

  clear() {
    this.processedEvents.clear();
  }
}

export const useNoteEditingStore = create<NoteEditingState>((set, get) => {
  let typingTimeout: NodeJS.Timeout | null = null;
  let currentNoteId: string | null = null;
  let listenersSetup = false;
  let connectOnceHandler: (() => void) | null = null;
  let cleanupTimeout: NodeJS.Timeout | null = null; // Debounce cleanup for React Strict Mode
  let boundHandlers: Array<[string, (...args: any[]) => void]> = [];

  // Detach only the listeners registered by this store (never wipe shared socket listeners)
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

  // Generate unique event signature for deduplication
  const getEventSignature = (
    eventType: string,
    userId: string,
    noteId: string | null,
    timestamp?: number
  ): string => {
    const ts = timestamp || Date.now();
    return `${eventType}:${userId}:${noteId || 'unknown'}:${Math.floor(ts / 1000)}`;
  };

  return {
    // Initial state
    noteId: null,
    note: null,
    title: '',
    content: '',
    previousContent: '',
    description: '',
    tags: [],
    isPinned: false,
    activeUsers: [],
    typingUsers: [],
    cursorPositions: new Map(),
    lastRemoteSync: null,
    socket: null,
    isConnected: false,

    // Set note data
    setNote: (note: Note) => {
      set({
        note,
        noteId: note._id,
        title: note.title || '',
        content: note.content || '',
        previousContent: note.content || '',
        description: note.description || '',
        tags: note.tags || [],
        isPinned: note.isPinned || false,
      });
    },

    updateTitle: (title: string) => {
      set({ title });
      const { socket, noteId } = get();
      if (socket && noteId) {
        socket.emit('editNote', noteId, { title });
      }
    },

    updateContent: (content: string, emitOperation = true) => {
      const { previousContent, socket, noteId, isConnected } = get();

      // Check content change before updating state to prevent false negatives
      const contentChanged = previousContent !== content;

      // Only update previousContent when emitting to prevent race conditions
      // This allows subsequent calls to detect changes correctly
      if (contentChanged) {
        if (emitOperation) {
          set({ content, previousContent: content });
        } else {
          set({ content });
        }
      }

      // Emit WebSocket event for real-time collaboration
      if (emitOperation && contentChanged && socket && noteId && isConnected) {
        socket.emit('editNote', noteId, { content });
      }
    },

    updateDescription: (description: string) => {
      set({ description });
      const { socket, noteId } = get();
      if (socket && noteId) {
        socket.emit('editNote', noteId, { description });
      }
    },

    updateTags: (tags: string[]) => {
      set({ tags });
      const { socket, noteId } = get();
      if (socket && noteId) {
        socket.emit('editNote', noteId, { tags });
      }
    },

    togglePin: () => {
      const { isPinned } = get();
      set({ isPinned: !isPinned });
    },

    initializeSocket: (noteId: string) => {
      const { token } = useAuthStore.getState();
      if (!token) return;

      const socket = getSocketClient(token);
      if (!socket) return;

      // Cancel any pending cleanup (handles React Strict Mode double-mount)
      if (cleanupTimeout) {
        clearTimeout(cleanupTimeout);
        cleanupTimeout = null;
        console.log('[Socket] Cancelled pending cleanup, reinitializing for:', noteId);
      }

      // Prevent duplicate initialization for the same noteId
      if (currentNoteId === noteId && listenersSetup) {
        return;
      }

      // If noteId changed, leave previous room and detach its listeners
      if (currentNoteId !== null && currentNoteId !== noteId) {
        detachListeners(socket);
        socket.emit('leaveNote', currentNoteId);
        set({ activeUsers: [], typingUsers: [], cursorPositions: new Map() });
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

        register('userJoined', (data) => {
          get().handleUserJoined(data);
        });

        register('userLeft', (data) => {
          get().handleUserLeft(data);
        });

        register('userTyping', (data) => {
          get().handleUserTyping(data);
        });

        register('userStoppedTyping', (data) => {
          get().handleUserStoppedTyping(data);
        });

        register('operationApplied', (data) => {
          get().handleOperationApplied(data);
        });

        register('noteUpdated', (data) => {
          get().handleNoteUpdated(data);
        });

        register('cursorMoved', (data) => {
          get().handleCursorMoved(data);
        });

        register('cursorRemoved', (data: { userId: string; timestamp: number }) => {
          const { cursorPositions } = get();
          const newCursors = new Map(cursorPositions);
          newCursors.delete(data.userId);
          set({ cursorPositions: newCursors });
        });

        register('noteData', (data) => {
          get().handleNoteData(data);
        });

        listenersSetup = true;
      };

      if (socket.connected) {
        // Set up listeners FIRST so userJoined isn't missed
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

      // Debounce cleanup to handle React Strict Mode double-mount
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
          socket: null,
          activeUsers: [],
          typingUsers: [],
          cursorPositions: new Map(),
          lastRemoteSync: null,
        });
      }, 150);
    },

    // Emit operation
    emitOperation: (operation: Operation) => {
      const { socket, noteId } = get();
      if (socket && noteId) {
        socket.emit('applyOperation', noteId, operation);
      }
    },

    // Emit cursor move (throttling handled once in RichTextEditor)
    emitCursorMove: (position: number) => {
      const { socket, noteId } = get();
      if (!socket || !noteId) return;

      const currentUser = useAuthStore.getState().user;
      if (!currentUser?._id) return;

      socket.emit('cursorMove', noteId, {
        userId: currentUser._id,
        userFullname: currentUser.fullname || 'Unknown',
        position,
        timestamp: Date.now(),
      });
    },

    emitTypingStart: () => {
      const { socket, noteId, isConnected } = get();
      if (!socket || !noteId || !isConnected) return;

      socket.emit('typingStart', noteId);

      if (typingTimeout) {
        clearTimeout(typingTimeout);
      }

      typingTimeout = setTimeout(() => {
        get().emitTypingStop();
      }, 2000);
    },

    // Emit typing stop
    emitTypingStop: () => {
      const { socket, noteId } = get();
      if (socket && noteId) {
        socket.emit('typingStop', noteId);
      }
      if (typingTimeout) {
        clearTimeout(typingTimeout);
        typingTimeout = null;
      }
    },

    handleUserJoined: (data) => {
      const { noteId } = get();
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      const joiningUserId = data.user.userId?.toString();

      if (!joiningUserId) return;

      // Trust server-provided activeUsers list completely
      // Backend is the single source of truth
      const serverActiveUsers = [...data.activeUsers];

      console.log('[handleUserJoined] Setting activeUsers to:', serverActiveUsers);
      set({ activeUsers: serverActiveUsers });

      // Show join toast only for other users and when joinLeave notifications are enabled
      const joinLeaveEnabled = get().note?.settings?.notifications?.joinLeave !== false;
      if (joiningUserId !== currentUserId && joinLeaveEnabled) {
        toast.success(`${data.user.fullname} joined the note`, {
          id: `user-joined-${joiningUserId}`, // Sonner deduplicates by ID
          duration: 2000
        });
      }
    },

    handleUserLeft: (data) => {
      const { cursorPositions: currentCursors } = get();
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      const leavingUserId = data.user.userId?.toString();

      if (!leavingUserId) return;

      // Trust server-provided activeUsers list completely
      // Backend is the single source of truth
      const serverActiveUsers = [...data.activeUsers];

      console.log('[handleUserLeft] Setting activeUsers to:', serverActiveUsers);
      set({ activeUsers: serverActiveUsers });

      // Remove cursor for leaving user
      if (currentCursors.has(leavingUserId)) {
        const newCursors = new Map(currentCursors);
        newCursors.delete(leavingUserId);
        set({ cursorPositions: newCursors });
      }

      // Show leave toast only for other users and when joinLeave notifications are enabled
      const joinLeaveEnabled = get().note?.settings?.notifications?.joinLeave !== false;
      if (leavingUserId !== currentUserId && joinLeaveEnabled) {
        toast.info(`${data.user.fullname} left the note`, {
          id: `user-left-${leavingUserId}`,
          duration: 2000
        });
      }
    },

    handleUserTyping: (data) => {
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      if (data.userId?.toString() === currentUserId) return;

      set((state) => {
        const filtered = state.typingUsers.filter((u) => u.userId !== data.userId);
        return { typingUsers: [...filtered, data] };
      });
    },

    handleUserStoppedTyping: (data) => {
      set((state) => ({
        typingUsers: state.typingUsers.filter((u) => u.userId !== data.userId),
      }));
    },

    handleOperationApplied: (data) => {
      if (data.conflicts && data.conflicts.length > 0) {
        toast.warning('Conflicts detected and resolved', { duration: 3000 });
      }
      // Reserved for future HTML-aware operation support
      if (data.updatedContent !== undefined && data.updatedContent !== null) {
        const { content: currentContent } = get();
        if (data.updatedContent !== currentContent) {
          set({
            content: data.updatedContent,
            previousContent: data.updatedContent
          });
        }
      }
    },

    handleNoteUpdated: (data) => {
      const state = get();
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      const isRemote = !data.savedBy || data.savedBy.toString() !== currentUserId;

      const nextTitle = data.title !== undefined && data.title !== null ? data.title : state.title;
      const nextContent = data.content !== undefined && data.content !== null ? data.content : state.content;
      const nextDescription = data.description !== undefined && data.description !== null ? data.description : state.description;
      const nextTags = data.tags !== undefined && data.tags !== null ? data.tags : state.tags;

      set({
        title: nextTitle,
        content: nextContent,
        previousContent: nextContent,
        description: nextDescription,
        tags: nextTags,
        ...(isRemote && {
          lastRemoteSync: {
            title: nextTitle,
            content: nextContent,
            description: nextDescription,
            tags: nextTags,
            at: Date.now(),
          },
        }),
      });
    },

    handleCursorMoved: (data) => {
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      if (data.userId?.toString() === currentUserId) return;

      set((state) => {
        const newCursors = new Map(state.cursorPositions);
        newCursors.set(data.userId, {
          userId: data.userId,
          userFullname: data.userFullname,
          position: data.position,
          timestamp: data.timestamp,
        });
        return { cursorPositions: newCursors };
      });
    },

    handleNoteData: (data) => {
      // Initial note data when joining
      get().setNote(data);
    },
  };
});

