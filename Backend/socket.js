const { Server } = require('socket.io');
const { socketAuth } = require('./socket/middleware/auth.middleware');
const noteHandlers = require('./socket/handlers/note.handler');
const collaborationHandlers = require('./socket/handlers/collaboration.handler');

const activeUsers = new Map();

module.exports.setupSocket = (server) => {
  const io = new Server(server, {
    cors: {
      origin: process.env.FRONTEND_URL || 'http://localhost:5173',
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket'],
    pingTimeout: 60000,
    pingInterval: 25000,
    maxHttpBufferSize: 1e6,
    allowEIO3: false,
    upgradeTimeout: 10000,
  });

  io.use(socketAuth);

  // Socket.IO now handles app-level room events & metadata only.
  // Document CRDT sync, cursors, and presence run on Hocuspocus (/collab).
  io.on('connection', (socket) => {
    socket.on('joinNote', (noteId) => {
      setImmediate(() => noteHandlers.handleJoinNote(socket, noteId, activeUsers, io));
    });

    socket.on('editNote', (noteId, updatedFields) => {
      setImmediate(() => noteHandlers.handleEditNote(socket, noteId, updatedFields, io));
    });

    socket.on('leaveNote', (noteId) => {
      setImmediate(() => noteHandlers.handleLeaveNote(socket, noteId, activeUsers, io));
    });

    socket.on('typingStart', (noteId) => {
      setImmediate(() => collaborationHandlers.handleTypingStart(socket, noteId));
    });

    socket.on('typingStop', (noteId) => {
      setImmediate(() => collaborationHandlers.handleTypingStop(socket, noteId));
    });

    socket.on('disconnect', () => {
      noteHandlers.handleDisconnect(socket, activeUsers, io);
    });
  });

  return io;
};
