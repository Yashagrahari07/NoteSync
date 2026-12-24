const UserNotePreferences = require('../models/userNotePreferences.model');

class UserNotePreferencesService {
    // Get user's preferences for a specific note
    static async getPreferences(userId, noteId) {
        let prefs = await UserNotePreferences.findOne({ userId, noteId }).lean();

        // Return defaults if no preferences exist
        if (!prefs) {
            return {
                userId,
                noteId,
                isPinned: false,
                settings: {
                    notifications: {
                        joinLeave: true,
                        collaboratorChanges: true
                    },
                    realTime: {
                        showCursors: true,
                        showPresence: true
                    }
                }
            };
        }

        return prefs;
    }

    // Get or create preferences (for updates)
    static async getOrCreatePreferences(userId, noteId) {
        let prefs = await UserNotePreferences.findOne({ userId, noteId });

        if (!prefs) {
            prefs = await UserNotePreferences.create({
                userId,
                noteId,
                isPinned: false,
                settings: {
                    notifications: {
                        joinLeave: true,
                        collaboratorChanges: true
                    },
                    realTime: {
                        showCursors: true,
                        showPresence: true
                    }
                }
            });
        }

        return prefs;
    }

    // Toggle pin for a user's note
    static async togglePin(userId, noteId) {
        const prefs = await this.getOrCreatePreferences(userId, noteId);
        prefs.isPinned = !prefs.isPinned;
        await prefs.save();
        return prefs;
    }

    // Update settings for a user's note
    static async updateSettings(userId, noteId, settings) {
        const prefs = await this.getOrCreatePreferences(userId, noteId);

        if (settings.notifications) {
            prefs.settings.notifications = {
                ...prefs.settings.notifications,
                ...settings.notifications
            };
        }

        if (settings.realTime) {
            prefs.settings.realTime = {
                ...prefs.settings.realTime,
                ...settings.realTime
            };
        }

        prefs.markModified('settings');
        await prefs.save();
        return prefs;
    }

    // Get all pinned note IDs for a user
    static async getPinnedNoteIds(userId) {
        const pinned = await UserNotePreferences.find({
            userId,
            isPinned: true
        }).select('noteId').lean();

        return pinned.map(p => p.noteId);
    }

    // Get preferences for multiple notes (for dashboard)
    static async getPreferencesForNotes(userId, noteIds) {
        const prefs = await UserNotePreferences.find({
            userId,
            noteId: { $in: noteIds }
        }).lean();

        // Create a map for quick lookup
        const prefsMap = {};
        prefs.forEach(p => {
            prefsMap[p.noteId.toString()] = p;
        });

        return prefsMap;
    }

    // Delete preferences when note is deleted
    static async deleteForNote(noteId) {
        await UserNotePreferences.deleteMany({ noteId });
    }

    // Delete preferences when user is deleted
    static async deleteForUser(userId) {
        await UserNotePreferences.deleteMany({ userId });
    }
}

module.exports = UserNotePreferencesService;
