const NoteVersionModel = require('../models/noteVersion.model');
const NoteModel = require('../models/note.model');

class ConflictResolutionService {
  /**
   * Persist a NoteVersion with atomic version numbering via retry on duplicate key (11000).
   */
  static async saveVersionWithRetry(noteId, buildDoc, maxRetries = 5) {
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      const lastVersion = await NoteVersionModel.findOne({ noteId })
        .sort({ version: -1 })
        .select('version')
        .lean();
      const versionNumber = lastVersion ? lastVersion.version + 1 : 1;

      try {
        const doc = new NoteVersionModel({ ...buildDoc(), noteId, version: versionNumber });
        return await doc.save();
      } catch (err) {
        if (err.code !== 11000 || attempt === maxRetries - 1) {
          throw err;
        }
      }
    }
  }

  static async getVersionHistory(noteId, limit = 10) {
    return await NoteVersionModel.find({ noteId })
      .select('version content title createdBy createdByFullname createdAt conflictResolved')
      .sort({ version: -1 })
      .limit(limit)
      .lean();
  }

  static async getVersion(noteId, version) {
    return await NoteVersionModel.findOne({ noteId, version })
      .select('version content title yjsState createdBy createdByFullname createdAt conflictResolved')
      .lean();
  }

  static async restoreVersion(noteId, version, userId) {
    const versionDoc = await this.getVersion(noteId, version);
    if (!versionDoc) {
      const err = new Error('Version not found');
      err.status = 404;
      throw err;
    }

    const UserModel = require('../models/user.model');
    const user = await UserModel.findById(userId);
    const userFullname = user?.fullname || 'Unknown User';

    const updatedNote = await NoteModel.findByIdAndUpdate(
      noteId,
      {
        $set: {
          content: versionDoc.content ?? '',
          title: versionDoc.title ?? '',
          updatedOn: new Date(),
        },
      },
      { new: true }
    );

    await this.saveVersionWithRetry(noteId, () => ({
      content: versionDoc.content ?? '',
      title: versionDoc.title ?? '',
      ...(versionDoc.yjsState && { yjsState: versionDoc.yjsState }),
      createdBy: userId,
      createdByFullname: userFullname,
      changes: [{
        type: 'update',
        content: `Restored to version ${version}`,
        userId,
        userFullname,
        timestamp: new Date(),
      }],
    }));

    return updatedNote;
  }
}

module.exports = ConflictResolutionService;
