const ConflictResolutionService = require('../../services/conflictResolution.service');
const NoteService = require('../../services/note.service');
const { assertNoteAccess, toBroadcastNote } = require('../../utils/noteAccess');
const { socketRateLimit } = require('../middleware/rateLimit.middleware');

const emitAccessError = (socket, error, fallbackMessage) => {
  socket.emit('error', {
    code: error.code || 'INTERNAL_ERROR',
    message: error.status ? error.message : fallbackMessage
  });
};

module.exports.handleApplyOperation = async (socket, noteId, operation, io) => {
  if (process.env.ENABLE_LEGACY_OT === 'false') {
    socket.emit('error', { code: 'LEGACY_OT_DISABLED', message: 'Operation-based editing is disabled' });
    return;
  }

  const rateLimit = socketRateLimit(socket, 'applyOperation');
  if (!rateLimit.allowed) {
    socket.emit('rateLimitExceeded', {
      message: 'Too many operations. Please slow down.',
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

    const opWithUser = {
      ...operation,
      userId: socket.userId,
      userFullname: socket.user?.fullname || 'Unknown'
    };

    const result = await ConflictResolutionService.processOperation(opWithUser, noteId);

    if (result.success) {
      const operationData = {
        operation: result.transformedOperation,
        conflicts: result.conflicts || [],
        resolution: result.resolution,
        updatedContent: result.updatedContent,
        timestamp: Date.now()
      };

      io.to(noteIdStr).emit('operationApplied', operationData);

      if (result.updatedContent !== undefined) {
        const updatedNote = await NoteService.getNoteById(noteId, socket.userId);
        if (updatedNote) {
          socket.to(noteIdStr).emit('noteUpdated', toBroadcastNote(updatedNote));
        }
      }

      if (result.conflicts && result.conflicts.length > 0) {
        io.to(noteIdStr).emit('conflictResolved', {
          conflicts: result.conflicts,
          resolution: result.resolution,
          timestamp: Date.now()
        });
      }
    } else {
      socket.emit('error', { message: result.message || 'Failed to apply operation' });
    }
  } catch (error) {
    if (!error.status) console.error('Error applying operation:', error);
    emitAccessError(socket, error, 'Error applying operation');
  }
};

module.exports.handleRequestVersionHistory = async (socket, noteId) => {
  try {
    await assertNoteAccess(noteId, socket.userId);
    const versions = await ConflictResolutionService.getVersionHistory(noteId, 10);
    socket.emit('versionHistory', {
      noteId,
      versions,
      timestamp: Date.now()
    });
  } catch (error) {
    if (!error.status) console.error('Error fetching version history:', error);
    emitAccessError(socket, error, 'Error fetching version history');
  }
};

module.exports.handleRestoreVersion = async (socket, noteId, version, io) => {
  try {
    await assertNoteAccess(noteId, socket.userId);
    const noteIdStr = noteId.toString();

    const updatedNote = await ConflictResolutionService.restoreVersion(
      noteId,
      version,
      socket.userId
    );

    io.to(noteIdStr).emit('versionRestored', {
      note: toBroadcastNote(updatedNote),
      version,
      restoredBy: socket.userId.toString(),
      timestamp: Date.now()
    });
  } catch (error) {
    if (!error.status) console.error('Error restoring version:', error);
    emitAccessError(socket, error, 'Error restoring version');
  }
};

module.exports.handleManualConflictResolution = async (socket, noteId, resolution, io) => {
  try {
    await assertNoteAccess(noteId, socket.userId);
    const noteIdStr = noteId.toString();

    io.to(noteIdStr).emit('manualResolutionApplied', {
      resolution,
      resolvedBy: {
        userId: socket.userId.toString(),
        fullname: socket.user?.fullname || 'Unknown'
      },
      timestamp: Date.now()
    });
  } catch (error) {
    if (!error.status) console.error('Error applying manual resolution:', error);
    emitAccessError(socket, error, 'Error applying manual resolution');
  }
};

