const UserNotePreferencesService = require('../services/userNotePreferences.service');

class UserNotePreferencesController {
    // Get preferences for a specific note
    static async getPreferences(req, res) {
        try {
            const { noteId } = req.params;
            const userId = req.user._id;

            const prefs = await UserNotePreferencesService.getPreferences(userId, noteId);
            res.status(200).json({ success: true, data: prefs });
        } catch (error) {
            res.status(500).json({ success: false, error: { message: error.message } });
        }
    }

    // Toggle pin for a note
    static async togglePin(req, res) {
        try {
            const { noteId } = req.params;
            const userId = req.user._id;

            const prefs = await UserNotePreferencesService.togglePin(userId, noteId);
            res.status(200).json({
                success: true,
                data: {
                    isPinned: prefs.isPinned,
                    message: prefs.isPinned ? 'Note pinned' : 'Note unpinned'
                }
            });
        } catch (error) {
            res.status(500).json({ success: false, error: { message: error.message } });
        }
    }

    // Update settings for a note
    static async updateSettings(req, res) {
        try {
            const { noteId } = req.params;
            const userId = req.user._id;
            const { settings } = req.body;

            if (!settings) {
                return res.status(400).json({
                    success: false,
                    error: { message: 'Settings object is required' }
                });
            }

            const prefs = await UserNotePreferencesService.updateSettings(userId, noteId, settings);
            res.status(200).json({ success: true, data: prefs });
        } catch (error) {
            res.status(500).json({ success: false, error: { message: error.message } });
        }
    }

    // Get all pinned note IDs for current user
    static async getPinnedNotes(req, res) {
        try {
            const userId = req.user._id;
            const pinnedIds = await UserNotePreferencesService.getPinnedNoteIds(userId);
            res.status(200).json({ success: true, data: pinnedIds });
        } catch (error) {
            res.status(500).json({ success: false, error: { message: error.message } });
        }
    }
}

module.exports = UserNotePreferencesController;
