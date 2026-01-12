const express = require('express');
const router = express.Router();
const UserNotePreferencesController = require('../controllers/userNotePreferences.controller');
const { authUser } = require('../middlewares/auth.middleware');

// All routes require authentication
router.use(authUser);

// Get preferences for a specific note
router.get('/:noteId', UserNotePreferencesController.getPreferences);

// Toggle pin for a note
router.patch('/:noteId/pin', UserNotePreferencesController.togglePin);

// Update settings for a note
router.patch('/:noteId/settings', UserNotePreferencesController.updateSettings);

// Get all pinned note IDs
router.get('/', UserNotePreferencesController.getPinnedNotes);

module.exports = router;
