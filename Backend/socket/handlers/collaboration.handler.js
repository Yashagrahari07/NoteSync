const { assertNoteAccess } = require('../../utils/noteAccess');
const { socketRateLimit } = require('../middleware/rateLimit.middleware');

module.exports.handleTypingStart = async (socket, noteId) => {
  const rateLimit = socketRateLimit(socket, 'typingStart');
  if (!rateLimit.allowed) return;

  try {
    await assertNoteAccess(noteId, socket.userId);
    const noteIdStr = noteId.toString();
    if (!socket.rooms.has(noteIdStr)) {
      socket.join(noteIdStr);
    }

    socket.to(noteIdStr).emit('userTyping', {
      userId: socket.userId.toString(),
      userFullname: socket.user?.fullname || 'Unknown',
      timestamp: Date.now()
    });
  } catch (error) {
    if (!error.status) console.error('Error handling typing start:', error);
    socket.emit('error', { code: error.code || 'INTERNAL_ERROR', message: error.status ? error.message : 'Error handling typing indicator' });
  }
};

module.exports.handleTypingStop = async (socket, noteId) => {
  const rateLimit = socketRateLimit(socket, 'typingStop');
  if (!rateLimit.allowed) return;

  try {
    await assertNoteAccess(noteId, socket.userId);
    const noteIdStr = noteId.toString();
    if (!socket.rooms.has(noteIdStr)) {
      socket.join(noteIdStr);
    }

    socket.to(noteIdStr).emit('userStoppedTyping', {
      userId: socket.userId.toString(),
      timestamp: Date.now()
    });
  } catch (error) {
    if (!error.status) console.error('Error handling typing stop:', error);
    socket.emit('error', { code: error.code || 'INTERNAL_ERROR', message: error.status ? error.message : 'Error handling typing indicator' });
  }
};

