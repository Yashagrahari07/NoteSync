const NoteService = require('../../services/note.service');
const { assertNoteAccess, toBroadcastNote } = require('../../utils/noteAccess');
const { socketRateLimit } = require('../middleware/rateLimit.middleware');

const DEFAULT_NOTE_SETTINGS = {
  notifications: {
    joinLeave: true,
    collaboratorChanges: true,
    liveEdits: true,
    cursorMoves: true
  },
  realTime: {
    showCursors: true,
    showSelections: true,
    showPresence: true
  }
};

const emitAccessError = (socket, error) => {
  socket.emit('error', {
    code: error.code || 'INTERNAL_ERROR',
    message: error.status ? error.message : 'Error accessing note'
  });
};

const serializeActiveUsers = (roomMap) => {
  if (!roomMap) return [];
  return Array.from(roomMap.entries()).map(([userId, entry]) => ({
    userId,
    fullname: entry.fullname
  }));
};

// Map<noteIdStr, Map<userIdStr, { fullname: string, sockets: Set<socketId> }>>
const addActiveSocket = (activeUsers, noteIdStr, userIdStr, fullname, socketId) => {
  if (!activeUsers.has(noteIdStr)) {
    activeUsers.set(noteIdStr, new Map());
  }
  const roomMap = activeUsers.get(noteIdStr);
  const existing = roomMap.get(userIdStr);
  const isFirstTab = !existing;

  if (existing) {
    existing.fullname = fullname;
    existing.sockets.add(socketId);
  } else {
    roomMap.set(userIdStr, { fullname, sockets: new Set([socketId]) });
  }

  return { isFirstTab, activeUsersList: serializeActiveUsers(roomMap) };
};

const removeActiveSocket = (activeUsers, noteIdStr, socketId) => {
  const roomMap = activeUsers.get(noteIdStr);
  if (!roomMap) return null;

  for (const [userIdStr, entry] of roomMap.entries()) {
    if (!entry.sockets.has(socketId)) continue;

    entry.sockets.delete(socketId);
    const isLastTab = entry.sockets.size === 0;
    const fullname = entry.fullname;

    if (isLastTab) {
      roomMap.delete(userIdStr);
    }
    if (roomMap.size === 0) {
      activeUsers.delete(noteIdStr);
    }

    return {
      userId: userIdStr,
      fullname,
      isLastTab,
      activeUsersList: serializeActiveUsers(roomMap)
    };
  }

  return null;
};

module.exports.handleJoinNote = async (socket, noteId, activeUsers, io) => {
  const rateLimit = socketRateLimit(socket, 'joinNote');
  if (!rateLimit.allowed) {
    socket.emit('rateLimitExceeded', {
      message: 'Too many join requests. Please slow down.',
      retryAfter: rateLimit.retryAfter,
      code: 'RATE_LIMIT_EXCEEDED'
    });
    return;
  }

  try {
    await assertNoteAccess(noteId, socket.userId);
    const noteIdStr = noteId.toString();
    const userIdStr = socket.userId.toString();
    const fullname = socket.user?.fullname || 'Unknown';

    socket.join(noteIdStr);

    const { isFirstTab, activeUsersList } = addActiveSocket(
      activeUsers,
      noteIdStr,
      userIdStr,
      fullname,
      socket.id
    );

    io.to(noteIdStr).emit('userJoined', {
      user: { fullname, userId: userIdStr },
      activeUsers: activeUsersList,
    });

    const note = await NoteService.getNoteById(noteId, socket.userId);
    const noteSettings = note?.settings || DEFAULT_NOTE_SETTINGS;

    if (isFirstTab && noteSettings.notifications.joinLeave) {
      socket.to(noteIdStr).emit('notification', {
        type: 'userJoined',
        message: `${fullname} joined the note`,
        userId: userIdStr,
        userFullname: fullname,
        timestamp: Date.now()
      });
    }

    if (note) {
      socket.emit('noteData', note);
    }
  } catch (error) {
    if (!error.status) console.error('Error joining note room:', error);
    emitAccessError(socket, error);
  }
};

module.exports.handleEditNote = async (socket, noteId, updatedFields, io) => {
  const rateLimit = socketRateLimit(socket, 'editNote');
  if (!rateLimit.allowed) {
    socket.emit('rateLimitExceeded', {
      message: 'Too many edit requests. Please slow down.',
      retryAfter: rateLimit.retryAfter,
      code: 'RATE_LIMIT_EXCEEDED'
    });
    return;
  }

  try {
    await assertNoteAccess(noteId, socket.userId);
    const noteIdStr = noteId.toString();
    if (!socket.rooms.has(noteIdStr)) {
      socket.join(noteIdStr);
    }

    const updatedNote = await NoteService.updateNote(noteId, updatedFields, socket.userId);
    if (!updatedNote) {
      socket.emit('error', { code: 'NOTE_NOT_FOUND', message: 'Note not found or unauthorized' });
      return;
    }

    const userIdStr = socket.userId.toString();
    const fullname = socket.user?.fullname || 'Unknown';
    const noteSettings = updatedNote?.settings || DEFAULT_NOTE_SETTINGS;
    const broadcastNote = toBroadcastNote(updatedNote);

    socket.to(noteIdStr).emit('liveEdit', {
      note: broadcastNote,
      editor: { fullname, userId: userIdStr },
      timestamp: Date.now()
    });

    if (noteSettings.notifications.liveEdits) {
      socket.to(noteIdStr).emit('notification', {
        type: 'liveEdit',
        message: `${fullname} is editing the note`,
        userId: userIdStr,
        userFullname: fullname,
        timestamp: Date.now()
      });
    }

    const syncPayload = {
      ...broadcastNote,
      savedBy: userIdStr,
      savedAt: updatedNote.updatedOn,
    };

    if (io.sockets.adapter.rooms.get(noteIdStr)) {
      io.to(noteIdStr).emit('noteUpdated', syncPayload);
    } else {
      socket.emit('noteUpdated', syncPayload);
    }
  } catch (error) {
    if (!error.status) console.error('Error updating note:', error);
    emitAccessError(socket, error);
  }
};

module.exports.handleLeaveNote = async (socket, noteId, activeUsers, io) => {
  try {
    if (!noteId) return;
    const noteIdStr = noteId.toString();
    socket.leave(noteIdStr);

    const result = removeActiveSocket(activeUsers, noteIdStr, socket.id);
    if (result && result.isLastTab) {
      const cursorHandlers = require('./cursor.handler');
      await cursorHandlers.handleCursorCleanup(socket, noteIdStr, io);

      io.to(noteIdStr).emit('userLeft', {
        user: { fullname: result.fullname, userId: result.userId },
        activeUsers: result.activeUsersList
      });

      io.to(noteIdStr).emit('notification', {
        type: 'userLeft',
        message: `${result.fullname} left the note`,
        userId: result.userId,
        userFullname: result.fullname,
        timestamp: Date.now()
      });
    }
  } catch (error) {
    console.error('Error leaving note room:', error);
  }
};

module.exports.handleDisconnect = async (socket, activeUsers, io) => {
  try {
    const cursorHandlers = require('./cursor.handler');

    for (const noteIdStr of Array.from(activeUsers.keys())) {
      const result = removeActiveSocket(activeUsers, noteIdStr, socket.id);
      if (result && result.isLastTab) {
        await cursorHandlers.handleCursorCleanup(socket, noteIdStr, io);

        if (result.activeUsersList.length > 0) {
          io.to(noteIdStr).emit('userLeft', {
            user: { fullname: result.fullname, userId: result.userId },
            activeUsers: result.activeUsersList
          });

          io.to(noteIdStr).emit('notification', {
            type: 'userLeft',
            message: `${result.fullname} disconnected`,
            userId: result.userId,
            userFullname: result.fullname,
            timestamp: Date.now()
          });
        }
      }
    }
  } catch (error) {
    console.error('Error handling socket disconnect:', error);
  }
};

