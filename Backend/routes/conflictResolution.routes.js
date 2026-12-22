const express = require('express');
const router = express.Router();
const ConflictResolutionService = require('../services/conflictResolution.service');
const { authUser } = require('../middlewares/auth.middleware');
const { assertNoteAccess, toBroadcastNote } = require('../utils/noteAccess');
const { restoreNoteYjsSnapshot } = require('../collab');

// Apply authentication middleware to all routes
router.use(authUser);

const parseVersion = (raw) => {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1) {
    const err = new Error('Invalid version number');
    err.status = 400;
    throw err;
  }
  return num;
};

const handleRouteError = (res, error, fallback) => {
  if (!error.status) console.error(fallback, error);
  res.status(error.status || 500).json({
    success: false,
    message: error.status ? error.message : fallback,
  });
};

/**
 * @route GET /conflict-resolution/:noteId/versions
 * @desc Get version history for a note
 * @access Private (owner/collaborator)
 */
router.get('/:noteId/versions', async (req, res) => {
  try {
    const { noteId } = req.params;
    await assertNoteAccess(noteId, req.user._id);

    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const versions = await ConflictResolutionService.getVersionHistory(noteId, limit);

    res.json({ success: true, data: versions });
  } catch (error) {
    handleRouteError(res, error, 'Error fetching version history');
  }
});

/**
 * @route GET /conflict-resolution/:noteId/versions/:version
 * @desc Get specific version of a note
 * @access Private (owner/collaborator)
 */
router.get('/:noteId/versions/:version', async (req, res) => {
  try {
    const { noteId, version } = req.params;
    await assertNoteAccess(noteId, req.user._id);
    const versionNum = parseVersion(version);

    const versionDoc = await ConflictResolutionService.getVersion(noteId, versionNum);
    if (!versionDoc) {
      return res.status(404).json({ success: false, message: 'Version not found' });
    }

    const { yjsState, ...publicVersion } = versionDoc;
    res.json({ success: true, data: publicVersion });
  } catch (error) {
    handleRouteError(res, error, 'Error fetching version');
  }
});

/**
 * @route POST /conflict-resolution/:noteId/versions/:version/restore
 * @desc Restore note to a specific version (updates live Y.Doc on Yjs notes)
 * @access Private (owner/collaborator)
 */
router.post('/:noteId/versions/:version/restore', async (req, res) => {
  try {
    const { noteId, version } = req.params;
    await assertNoteAccess(noteId, req.user._id);
    const versionNum = parseVersion(version);

    const versionDoc = await ConflictResolutionService.getVersion(noteId, versionNum);
    if (!versionDoc) {
      return res.status(404).json({ success: false, message: 'Version not found' });
    }

    const updatedNote = await ConflictResolutionService.restoreVersion(
      noteId,
      versionNum,
      req.user._id
    );

    // Push binary snapshot live into Y.Doc when restoring a Yjs-enabled note
    let restoredLive = false;
    if (updatedNote?.collabEngine === 'yjs' && versionDoc.yjsState?.length) {
      restoredLive = await restoreNoteYjsSnapshot(noteId, versionDoc.yjsState);
    }

    const io = req.app.get('io');
    if (io && updatedNote) {
      io.to(noteId.toString()).emit('versionRestored', {
        note: toBroadcastNote(updatedNote),
        version: versionNum,
        restoredBy: req.user._id.toString(),
        restoredLive,
        timestamp: Date.now(),
      });
    }

    res.json({
      success: true,
      data: updatedNote,
      message: `Note restored to version ${versionNum}`,
    });
  } catch (error) {
    handleRouteError(res, error, 'Error restoring version');
  }
});

module.exports = router;
