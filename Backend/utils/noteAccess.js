const mongoose = require('mongoose');
const Note = require('../models/note.model');

const createAccessError = (code, status, message) => {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
};

const assertNoteAccess = async (noteId, userId, requiredRole = 'collaborator') => {
  if (!noteId || !mongoose.isValidObjectId(noteId)) {
    throw createAccessError('INVALID_NOTE_ID', 400, 'Invalid note ID');
  }

  const note = await Note.findById(noteId).select('userId collaborators').lean();
  if (!note) {
    throw createAccessError('NOTE_NOT_FOUND', 404, 'Note not found');
  }

  const userIdStr = userId.toString();
  const isOwner = note.userId.toString() === userIdStr;
  const isCollaborator = (note.collaborators || []).some(
    (collab) => collab.userId?.toString() === userIdStr
  );

  if (requiredRole === 'owner' && !isOwner) {
    throw createAccessError('FORBIDDEN', 403, 'Only the note owner can perform this action');
  }

  if (!isOwner && !isCollaborator) {
    throw createAccessError('FORBIDDEN', 403, 'You do not have access to this note');
  }

  return note;
};

const toBroadcastNote = (note) => {
  if (!note) return note;
  const obj = typeof note.toObject === 'function' ? note.toObject() : note;
  const { isPinned, settings, cursorPositions, ...sharedNote } = obj;
  return sharedNote;
};

module.exports = {
  assertNoteAccess,
  toBroadcastNote,
};
