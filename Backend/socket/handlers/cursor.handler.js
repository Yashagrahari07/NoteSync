const { assertNoteAccess } = require('../../utils/noteAccess');
const { socketRateLimit } = require('../middleware/rateLimit.middleware');

/**
 * Handle ephemeral cursor position updates (no MongoDB writes).
 */
module.exports.handleCursorMove = async (socket, noteId, cursorData) => {
  const rateLimit = socketRateLimit(socket, 'cursorMove');
  if (!rateLimit.allowed) {
    return;
  }

  try {
    await assertNoteAccess(noteId, socket.userId);
    const noteIdStr = noteId.toString();
    if (!socket.rooms.has(noteIdStr)) {
      socket.join(noteIdStr);
    }

    const userFullname = socket.user?.fullname || 'Unknown';
    socket.to(noteIdStr).emit('cursorMoved', {
      userId: socket.userId.toString(),
      userFullname,
      position: typeof cursorData?.position === 'number' ? cursorData.position : 0,
      timestamp: Date.now(),
    });
  } catch (error) {
    if (error.status) {
      socket.emit('error', { code: error.code, message: error.message });
      return;
    }
    console.error('Error handling cursor move:', error);
  }
};

/**
 * Notify room to remove a user's ephemeral cursor when leaving/disconnecting.
 */
module.exports.handleCursorCleanup = async (socket, noteId, io) => {
  if (!noteId) return;
  const noteIdStr = noteId.toString();
  const payload = {
    userId: socket.userId.toString(),
    timestamp: Date.now(),
  };

  if (io) {
    io.to(noteIdStr).emit('cursorRemoved', payload);
  } else {
    socket.to(noteIdStr).emit('cursorRemoved', payload);
  }
};
