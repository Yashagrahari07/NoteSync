const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const Note = require('./models/note.model');
const NoteYjsState = require('./models/noteYjsState.model');
const NoteVersionModel = require('./models/noteVersion.model');
const UserModel = require('./models/user.model');
const BlacklistTokenModel = require('./models/blacklistToken.model');
const ConflictResolutionService = require('./services/conflictResolution.service');
const { verifyAccessToken } = require('./utils/jwt.utils');
const { assertNoteAccess } = require('./utils/noteAccess');
const { projectYDoc } = require('./utils/yjsProjection');

const SNAPSHOT_THROTTLE_MS = 60 * 1000;
const MAX_NON_CONFLICT_VERSIONS = 50;
const lastSnapshotAt = new Map();
const lastEditorByDoc = new Map();

const cloneYNode = (node, Y) => {
  const ctorName = node?.constructor?.name;
  if (ctorName === 'YXmlText' || ctorName === 'XmlText') {
    const copy = new Y.XmlText();
    copy.applyDelta(node.toDelta());
    return copy;
  }
  if (typeof node?.nodeName === 'string') {
    const copy = new Y.XmlElement(node.nodeName);
    const attrs = node.getAttributes ? node.getAttributes() : {};
    for (const [k, v] of Object.entries(attrs)) {
      copy.setAttribute(k, v);
    }
    const children = [];
    for (let i = 0; i < node.length; i++) {
      children.push(cloneYNode(node.get(i), Y));
    }
    if (children.length > 0) {
      copy.insert(0, children);
    }
    return copy;
  }
  return null;
};

const replaceFragmentFromDoc = (targetDoc, sourceDoc, Y, fragmentName = 'default') => {
  const targetFrag = targetDoc.getXmlFragment(fragmentName);
  const sourceFrag = sourceDoc.getXmlFragment(fragmentName);
  targetDoc.transact(() => {
    if (targetFrag.length > 0) {
      targetFrag.delete(0, targetFrag.length);
    }
    const cloned = [];
    for (let i = 0; i < sourceFrag.length; i++) {
      const copy = cloneYNode(sourceFrag.get(i), Y);
      if (copy) cloned.push(copy);
    }
    if (cloned.length > 0) {
      targetFrag.insert(0, cloned);
    }
  });
};

const maybeCreateVersionSnapshot = async (documentName, stateBuffer, html) => {
  const now = Date.now();
  const prevAt = lastSnapshotAt.get(documentName) || 0;
  if (now - prevAt < SNAPSHOT_THROTTLE_MS) {
    return null;
  }

  const note = await Note.findById(documentName).select('title userId owner').lean();
  if (!note) return null;

  const lastVersion = await NoteVersionModel.findOne({ noteId: documentName })
    .sort({ version: -1 })
    .select('content')
    .lean();

  const nextHash = crypto.createHash('sha256').update(html || '').digest('hex');
  const prevHash = lastVersion
    ? crypto.createHash('sha256').update(lastVersion.content || '').digest('hex')
    : null;
  if (prevHash === nextHash) {
    return null;
  }

  const editor = lastEditorByDoc.get(documentName);
  const createdBy = editor?.userId || note.owner?.userId || note.userId;
  const createdByFullname = editor?.fullname || note.owner?.fullname || 'Unknown User';

  const saved = await ConflictResolutionService.saveVersionWithRetry(documentName, () => ({
    content: html || '',
    title: note.title || '',
    yjsState: stateBuffer,
    createdBy,
    createdByFullname,
  }));

  lastSnapshotAt.set(documentName, now);

  // Cap non-conflict snapshots to the latest MAX_NON_CONFLICT_VERSIONS
  const excess = await NoteVersionModel.find({
    noteId: documentName,
    conflictResolved: { $ne: true },
  })
    .sort({ version: -1 })
    .skip(MAX_NON_CONFLICT_VERSIONS)
    .select('_id')
    .lean();
  if (excess.length > 0) {
    await NoteVersionModel.deleteMany({ _id: { $in: excess.map((d) => d._id) } });
  }

  return saved;
};

let hocuspocusInstance = null;
let wssInstance = null;
let upgradeHandler = null;
let httpServerRef = null;

const createAuthError = (message) => {
  const err = new Error(message);
  return err;
};

let YModule = null;

const getY = async () => {
  if (!YModule) {
    YModule = await import('yjs');
  }
  return YModule;
};

const setupCollab = async (httpServer) => {
  const [{ Hocuspocus }, Y] = await Promise.all([
    import('@hocuspocus/server'),
    getY(),
  ]);

  const extensions = [];
  if (process.env.REDIS_URL) {
    try {
      const { Redis } = await import('@hocuspocus/extension-redis');
      const redisUrl = new URL(process.env.REDIS_URL);
      extensions.push(
        new Redis({
          host: redisUrl.hostname,
          port: Number(redisUrl.port) || 6379,
          ...(redisUrl.password && { options: { password: redisUrl.password } }),
        })
      );
    } catch {
      console.warn('REDIS_URL is set, but @hocuspocus/extension-redis is not installed; running single-instance collab.');
    }
  }

  const hocuspocus = new Hocuspocus({
    debounce: 2000,
    maxDebounce: 10000,
    quiet: true,
    extensions,

    async onAuthenticate({ token, documentName }) {
      if (!token) {
        throw createAuthError('Authentication required');
      }

      let decoded;
      try {
        decoded = verifyAccessToken(token);
      } catch {
        throw createAuthError('Authentication failed');
      }

      const isBlacklisted = await BlacklistTokenModel.exists({ token });
      if (isBlacklisted) {
        throw createAuthError('Token has been revoked');
      }

      const user = await UserModel.findById(decoded._id).select('fullname email').lean();
      if (!user) {
        throw createAuthError('User not found');
      }

      // Enforce note-level owner/collaborator authorization
      await assertNoteAccess(documentName, user._id);

      return {
        userId: user._id.toString(),
        fullname: user.fullname,
        email: user.email,
      };
    },

    async onLoadDocument({ documentName, document }) {
      const existing = await NoteYjsState.findOne({ noteId: documentName }).lean();
      if (existing?.state?.length) {
        Y.applyUpdate(document, new Uint8Array(existing.state));
      }
    },

    async onChange({ documentName, context }) {
      if (context?.userId) {
        lastEditorByDoc.set(documentName, {
          userId: context.userId,
          fullname: context.fullname || 'Unknown User',
        });
      }
    },

    async onStoreDocument({ documentName, document }) {
      const state = Buffer.from(Y.encodeStateAsUpdate(document));
      const stateVector = Buffer.from(Y.encodeStateVector(document));
      const { html, plainText, isEmpty } = projectYDoc(document);

      const hasExistingState = Boolean(await NoteYjsState.exists({ noteId: documentName }));
      // Do not overwrite legacy HTML content with an unseeded empty Y.Doc
      if (isEmpty && !hasExistingState) {
        return;
      }

      await NoteYjsState.findOneAndUpdate(
        { noteId: documentName },
        {
          $set: {
            state,
            stateVector,
            schemaVersion: 1,
          },
        },
        { upsert: true, new: true }
      );

      await Note.findByIdAndUpdate(documentName, {
        $set: {
          content: html,
          plainText,
          collabEngine: 'yjs',
          updatedOn: Date.now(),
        },
      });

      try {
        await maybeCreateVersionSnapshot(documentName, state, html);
      } catch (err) {
        console.error('Error creating throttled version snapshot:', err.message);
      }
    },
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 10 * 1024 * 1024 });

  const onUpgrade = (request, socket, head) => {
    try {
      const parsed = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (!parsed.pathname.startsWith('/collab')) {
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        // Hocuspocus v4 does not attach ws listeners inside handleConnection();
        // we must forward message/close/pong explicitly (matching Server + crossws).
        const clientConnection = hocuspocus.handleConnection(ws, request);

        ws.on('message', (data) => {
          const payload = Array.isArray(data)
            ? Buffer.concat(data)
            : data instanceof Uint8Array
              ? data
              : new Uint8Array(data);
          clientConnection.handleMessage(payload);
        });

        ws.on('close', (code, reason) => {
          clientConnection.handleClose({
            code,
            reason: reason ? reason.toString() : '',
          });
        });

        ws.on('pong', () => {
          clientConnection.touch();
        });

        ws.on('error', (err) => {
          console.error('Collab WebSocket error:', err.message);
        });
      });
    } catch {
      socket.destroy();
    }
  };

  httpServer.on('upgrade', onUpgrade);

  hocuspocusInstance = hocuspocus;
  wssInstance = wss;
  upgradeHandler = onUpgrade;
  httpServerRef = httpServer;

  return { hocuspocus, wss };
};

const getHocuspocus = () => hocuspocusInstance;

const restoreNoteYjsSnapshot = async (noteId, yjsStateBuffer) => {
  if (!hocuspocusInstance || !yjsStateBuffer?.length) return false;
  const Y = await getY();
  const noteIdStr = noteId.toString();

  const sourceDoc = new Y.Doc();
  Y.applyUpdate(sourceDoc, new Uint8Array(yjsStateBuffer));

  const connection = await hocuspocusInstance.openDirectConnection(noteIdStr);
  try {
    await connection.transact((liveDoc) => {
      replaceFragmentFromDoc(liveDoc, sourceDoc, Y);
    });
  } finally {
    sourceDoc.destroy();
    await connection.disconnect();
  }
  return true;
};

const closeUserConnections = (noteId, userId) => {
  if (!hocuspocusInstance) return 0;
  const doc = hocuspocusInstance.documents?.get(noteId.toString());
  if (!doc) return 0;

  const targetUserId = userId.toString();
  let closed = 0;
  for (const conn of doc.getConnections()) {
    if (conn.context?.userId?.toString() === targetUserId) {
      conn.close({ code: 4403, reason: 'Access revoked' });
      closed++;
    }
  }
  return closed;
};

const closeDocumentConnections = (noteId) => {
  const noteIdStr = noteId.toString();
  lastSnapshotAt.delete(noteIdStr);
  lastEditorByDoc.delete(noteIdStr);
  if (hocuspocusInstance) {
    hocuspocusInstance.closeConnections(noteIdStr);
  }
};

const destroyCollab = async () => {
  if (httpServerRef && upgradeHandler) {
    httpServerRef.off('upgrade', upgradeHandler);
  }
  if (hocuspocusInstance) {
    await hocuspocusInstance.destroy();
  }
  if (wssInstance) {
    await new Promise((resolve) => wssInstance.close(() => resolve()));
  }
  hocuspocusInstance = null;
  wssInstance = null;
  upgradeHandler = null;
  httpServerRef = null;
};

module.exports = {
  setupCollab,
  getHocuspocus,
  restoreNoteYjsSnapshot,
  replaceFragmentFromDoc,
  closeUserConnections,
  closeDocumentConnections,
  destroyCollab,
};
