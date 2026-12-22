const Note = require("../models/note.model");
const userModel = require("../models/user.model");
const NotificationService = require("./notification.service");
const PendingInvitation = require("../models/pendingInvitation.model");
const NotificationModel = require("../models/notification.model");
const UserNotePreferencesService = require("./userNotePreferences.service");

const ALLOWED_SORT_FIELDS = ['updatedOn', 'createdOn', 'title'];
const DEFAULT_NOTE_SETTINGS = {
  notifications: { joinLeave: true, collaboratorChanges: true },
  realTime: { showCursors: true, showPresence: true }
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildBaseAccessQuery = (userId, filterType = 'all') => {
  if (filterType === 'owned') {
    return { userId };
  }
  if (filterType === 'shared') {
    return {
      "collaborators.userId": userId,
      userId: { $ne: userId }
    };
  }
  return {
    $or: [{ userId }, { "collaborators.userId": userId }]
  };
};

const applyPinnedFilter = async (query, userId, isPinned) => {
  if (isPinned === undefined) return query;

  const pinnedNoteIds = await UserNotePreferencesService.getPinnedNoteIds(userId);
  const pinnedCondition = isPinned
    ? { _id: { $in: pinnedNoteIds } }
    : { _id: { $nin: pinnedNoteIds } };

  return { $and: [query, pinnedCondition] };
};

const mergeUserPreferences = async (userId, notes) => {
  if (notes.length === 0) return [];

  const noteIds = notes.map(n => n._id);
  const prefsMap = await UserNotePreferencesService.getPreferencesForNotes(userId, noteIds);

  return notes.map(note => {
    const prefs = prefsMap[note._id.toString()];
    return {
      ...note,
      isPinned: prefs?.isPinned || false,
      settings: prefs?.settings || DEFAULT_NOTE_SETTINGS
    };
  });
};

const normalizeSortAndPage = (options = {}) => {
  const page = Math.max(1, parseInt(options.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(options.limit, 10) || 20));
  const sortBy = ALLOWED_SORT_FIELDS.includes(options.sortBy) ? options.sortBy : 'updatedOn';
  const sortOrder = options.sortOrder === 1 ? 1 : -1;
  return { page, limit, sortBy, sortOrder };
};

exports.createNote = async (data, userId) => {
  const user = await userModel.findById(userId);
  if (!user) throw new Error("User not found");

  const notePayload = {
    ...data,
    userId,
    owner: {
      userId: user._id,
      fullname: user.fullname
    }
  };

  try {
    const response = await fetch('https://zenquotes.io/api/random', {
      signal: AbortSignal.timeout(2000)
    });
    if (response.ok) {
      const quoteData = await response.json();
      const quote = Array.isArray(quoteData) ? quoteData[0] : null;
      if (quote?.q && quote?.a) {
        notePayload.quote = { text: quote.q, author: quote.a };
      }
    }
  } catch (err) {
    console.error("Failed to fetch quote:", err.message);
  }

  return await Note.create(notePayload);
};

exports.getAllNotes = async (userId, options = {}) => {
  const { filterType = 'all', isPinned = undefined } = options;
  const { page, limit, sortBy, sortOrder } = normalizeSortAndPage(options);

  const baseQuery = buildBaseAccessQuery(userId, filterType);
  const query = await applyPinnedFilter(baseQuery, userId, isPinned);

  const [totalCount, rawNotes] = await Promise.all([
    Note.countDocuments(query),
    Note.find(query)
      .select('title content description tags updatedOn owner collaborators userId quote')
      .sort({ [sortBy]: sortOrder })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()
  ]);

  const notes = await mergeUserPreferences(userId, rawNotes);

  return {
    notes,
    pagination: {
      page,
      limit,
      total: totalCount,
      totalPages: Math.ceil(totalCount / limit),
      hasMore: page * limit < totalCount
    }
  };
};

exports.searchNotes = async (userId, query, filters = {}) => {
  const {
    tags,
    dateRange,
    ownerId,
    collaboratorId,
    isPinned,
    filterType = 'all'
  } = filters;
  const { page, limit, sortBy, sortOrder } = normalizeSortAndPage(filters);

  const conditions = [buildBaseAccessQuery(userId, filterType)];

  if (query && query.trim()) {
    const escapedQuery = escapeRegex(query.trim());
    conditions.push({
      $or: [
        { title: { $regex: escapedQuery, $options: 'i' } },
        { content: { $regex: escapedQuery, $options: 'i' } },
        { description: { $regex: escapedQuery, $options: 'i' } }
      ]
    });
  }

  if (tags && tags.length > 0) {
    conditions.push({ tags: { $in: tags } });
  }

  if (dateRange && dateRange.start && dateRange.end) {
    conditions.push({
      updatedOn: {
        $gte: new Date(dateRange.start),
        $lte: new Date(dateRange.end)
      }
    });
  }

  if (ownerId && filterType === 'all') {
    conditions.push({ userId: ownerId });
  }

  if (collaboratorId && filterType === 'all') {
    conditions.push({ "collaborators.userId": collaboratorId });
  }

  const baseSearchQuery = conditions.length === 1 ? conditions[0] : { $and: conditions };
  const searchQuery = await applyPinnedFilter(baseSearchQuery, userId, isPinned);

  const [totalCount, rawNotes] = await Promise.all([
    Note.countDocuments(searchQuery),
    Note.find(searchQuery)
      .select('title content description tags updatedOn owner collaborators userId quote')
      .sort({ [sortBy]: sortOrder })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()
  ]);

  const notes = await mergeUserPreferences(userId, rawNotes);

  return {
    notes,
    pagination: {
      page,
      limit,
      total: totalCount,
      totalPages: Math.ceil(totalCount / limit),
      hasMore: page * limit < totalCount
    }
  };
};

exports.getNoteById = async (id, userId) => {
  try {
    const note = await Note.findOne({
      _id: id,
      $or: [{ userId }, { "collaborators.userId": userId }],
    })
      .populate('userId', 'fullname email')
      .populate('collaborators.userId', 'fullname email')
      .lean();

    if (!note) {
      return null;
    }

    // Get user's preferences for this note
    const UserNotePreferencesService = require('./userNotePreferences.service');
    const prefs = await UserNotePreferencesService.getPreferences(userId, id);

    // Merge per-user preferences into note
    note.isPinned = prefs.isPinned;
    note.settings = prefs.settings;

    return note;
  } catch (err) {
    console.error(`Error fetching note: ${err.message}`);
    throw err;
  }
};

exports.updateNote = async (id, data, userId) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    const err = new Error('Invalid update payload');
    err.status = 400;
    throw err;
  }

  const existing = await Note.findOne({
    _id: id,
    $or: [{ userId }, { "collaborators.userId": userId }]
  })
    .select('collabEngine')
    .lean();

  if (!existing) {
    return null;
  }

  // Strict field allowlist — prevent mass assignment / ownership hijack
  const allowedUpdates = { updatedOn: Date.now() };
  if (typeof data.title === 'string') allowedUpdates.title = data.title;
  if (typeof data.description === 'string') allowedUpdates.description = data.description;
  if (Array.isArray(data.tags)) {
    allowedUpdates.tags = data.tags.filter((t) => typeof t === 'string');
  }
  // For Yjs notes, Hocuspocus is the single source of truth for document content
  if (existing.collabEngine !== 'yjs' && typeof data.content === 'string') {
    allowedUpdates.content = data.content;
  }

  return await Note.findOneAndUpdate(
    { _id: id, $or: [{ userId }, { "collaborators.userId": userId }] },
    { $set: allowedUpdates },
    { new: true, runValidators: true }
  )
    .select('title content plainText collabEngine description tags isPinned updatedOn createdOn owner collaborators userId quote settings')
    .lean();
};

exports.deleteNote = async (id, userId) => {
  // First check if note exists and user has access
  const note = await Note.findOne({
    _id: id,
    $or: [{ userId }, { "collaborators.userId": userId }]
  });

  if (!note) {
    return { error: 'NOT_FOUND', message: 'Note not found' };
  }

  // Check if user is the owner (only owners can delete)
  if (note.userId.toString() !== userId.toString()) {
    return { error: 'FORBIDDEN', message: 'You cannot delete this note. Only the owner can delete shared notes.' };
  }

  // User is the owner, proceed with deletion
  await note.deleteOne();
  return { success: true };
};

exports.addCollaborator = async (noteId, email, userId) => {
  const note = await Note.findOne({ _id: noteId, userId });
  if (!note) throw new Error("Note not found or unauthorized");

  const invitee = await userModel.findOne({ email });
  if (!invitee) throw new Error("User not found with this email");

  // Can't invite yourself
  if (invitee._id.toString() === userId.toString()) {
    throw new Error("You cannot invite yourself");
  }

  // Check if already a collaborator
  const isAlreadyCollaborator = note.collaborators.some(
    (collab) => collab.userId.toString() === invitee._id.toString()
  );
  if (isAlreadyCollaborator) throw new Error("User is already a collaborator");

  // Check if invitation already pending
  const existingInvitation = await PendingInvitation.findOne({
    noteId,
    inviteeId: invitee._id,
    status: 'pending'
  });
  if (existingInvitation) {
    throw new Error("Invitation already sent to this user");
  }

  // Get inviter details
  const inviter = await userModel.findById(userId);

  // Create pending invitation (guard against concurrent duplicate invites via partial unique index)
  let invitation;
  try {
    invitation = await PendingInvitation.create({
      noteId,
      noteTitle: note.title,
      inviterId: userId,
      inviterName: inviter.fullname,
      inviterEmail: inviter.email,
      inviteeId: invitee._id,
      inviteeEmail: invitee.email,
      status: 'pending'
    });
  } catch (err) {
    if (err.code === 11000) {
      const conflictErr = new Error("Invitation already sent to this user");
      conflictErr.status = 409;
      throw conflictErr;
    }
    throw err;
  }

  // Create notification with invitation link
  await NotificationModel.create({
    userId: invitee._id,
    type: 'collaborationInvite',
    invitationId: invitation._id,
    title: 'Collaboration Invite',
    message: `${inviter.fullname} invited you to collaborate`,
    noteId,
    noteTitle: note.title,
    noteOwner: inviter.fullname
  });

  return {
    success: true,
    message: `Invitation sent to ${invitee.fullname}`,
    invitee: {
      email: invitee.email,
      fullname: invitee.fullname
    }
  };
};

// Remove collaborator from note
exports.removeCollaborator = async (noteId, collaboratorId, userId) => {
  const note = await Note.findOne({ _id: noteId, userId });
  if (!note) throw new Error("Note not found or unauthorized");

  const collaboratorIndex = note.collaborators.findIndex(
    (collab) => collab.userId.toString() === collaboratorId
  );

  if (collaboratorIndex === -1) throw new Error("Collaborator not found");

  const removedCollaborator = note.collaborators[collaboratorIndex];
  note.collaborators.splice(collaboratorIndex, 1);
  await note.save();

  // Create notification for the removed collaborator
  try {
    const actionUser = await userModel.findById(userId);
    const noteOwner = await userModel.findById(note.userId);



    await NotificationService.createCollaboratorNotification(
      'collaboratorRemoved',
      noteId,
      note.title,
      noteOwner,
      removedCollaborator.userId,
      actionUser
    );
  } catch (error) {
    console.error('Error creating collaborator removal notification:', error);
  }

  return {
    note: {
      ...note.toObject(),
      collaborators: note.collaborators.map((collab) => ({
        userId: collab.userId,
        email: collab.email,
        fullname: collab.fullname,
      })),
    },
    removedCollaborator: {
      userId: removedCollaborator.userId?.toString(),
      email: removedCollaborator.email,
      fullname: removedCollaborator.fullname,
    }
  };
};

exports.togglePinNote = async (noteId, userId) => {
  // Verify user has access to this note
  const note = await Note.findOne({
    _id: noteId,
    $or: [{ userId }, { "collaborators.userId": userId }],
  });

  if (!note) return null;

  // Use per-user preferences for pinning
  const UserNotePreferencesService = require('./userNotePreferences.service');
  const prefs = await UserNotePreferencesService.togglePin(userId, noteId);

  return {
    ...note.toObject(),
    isPinned: prefs.isPinned
  };
};

// Update note settings (now per-user)
exports.updateNoteSettings = async (noteId, userId, settings) => {
  // Verify user has access to this note
  const note = await Note.findOne({
    _id: noteId,
    $or: [{ userId }, { "collaborators.userId": userId }],
  });

  if (!note) {
    throw new Error("Note not found or unauthorized");
  }

  // Use per-user preferences for settings
  const UserNotePreferencesService = require('./userNotePreferences.service');
  const prefs = await UserNotePreferencesService.updateSettings(userId, noteId, settings);

  return {
    ...note.toObject(),
    settings: prefs.settings
  };
};