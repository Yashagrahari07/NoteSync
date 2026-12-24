const mongoose = require("mongoose");

const Schema = mongoose.Schema;

const userNotePreferencesSchema = new Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "user",
        required: true
    },
    noteId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "note",
        required: true
    },
    isPinned: {
        type: Boolean,
        default: false
    },
    settings: {
        notifications: {
            joinLeave: { type: Boolean, default: true },
            collaboratorChanges: { type: Boolean, default: true }
        },
        realTime: {
            showCursors: { type: Boolean, default: true },
            showPresence: { type: Boolean, default: true }
        }
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

// Compound unique index - one preference record per user per note
userNotePreferencesSchema.index({ userId: 1, noteId: 1 }, { unique: true });

// Index for efficient queries
userNotePreferencesSchema.index({ userId: 1, isPinned: 1 });
userNotePreferencesSchema.index({ noteId: 1 });

userNotePreferencesSchema.pre("save", function (next) {
    this.updatedAt = Date.now();
    next();
});

module.exports = mongoose.model("userNotePreferences", userNotePreferencesSchema);
