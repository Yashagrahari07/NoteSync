const mongoose = require('mongoose');

const noteYjsStateSchema = new mongoose.Schema(
  {
    noteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'note',
      required: true,
      unique: true,
    },
    state: {
      type: Buffer,
      required: true,
    },
    stateVector: {
      type: Buffer,
      required: true,
    },
    schemaVersion: {
      type: Number,
      default: 1,
    },
  },
  {
    timestamps: true,
    collection: 'note_yjs_states',
  }
);

module.exports = mongoose.model('noteYjsState', noteYjsStateSchema);
