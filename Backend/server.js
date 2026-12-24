const http = require('http');
const mongoose = require('mongoose');
const app = require('./app');
const { setupSocket } = require('./socket');
const { setupCollab, destroyCollab } = require('./collab');

const port = process.env.PORT || 3000;
const server = http.createServer(app);

const io = setupSocket(server);
app.set('io', io);

const start = async () => {
  await setupCollab(server);
  server.listen(port, () => {
    console.log(`Server is running on port ${port} (Socket.IO + Hocuspocus /collab)`);
  });
};

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

let isShuttingDown = false;
const shutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);

  const forceTimer = setTimeout(() => process.exit(1), 10000);
  forceTimer.unref();

  try {
    await destroyCollab();
    await new Promise((resolve) => io.close(() => resolve()));
    await new Promise((resolve) => server.close(() => resolve()));
    await mongoose.connection.close();
    process.exit(0);
  } catch (err) {
    console.error('Error during shutdown:', err);
    process.exit(1);
  }
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));