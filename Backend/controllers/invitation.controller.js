const PendingInvitation = require('../models/pendingInvitation.model');
const Note = require('../models/note.model');
const NotificationModel = require('../models/notification.model');
const { toBroadcastNote } = require('../utils/noteAccess');

class InvitationController {
    // Accept a collaboration invitation
    static async acceptInvitation(req, res) {
        try {
            const { invitationId } = req.params;
            const userId = req.user._id;

            // Atomically claim the pending invitation to prevent double-accept/accept-reject races
            const invitation = await PendingInvitation.findOneAndUpdate(
                { _id: invitationId, inviteeId: userId, status: 'pending' },
                { $set: { status: 'accepted' } },
                { new: true }
            );

            if (!invitation) {
                return res.status(404).json({
                    success: false,
                    error: { message: 'Invitation not found or already processed' }
                });
            }

            // Atomically add collaborator if not already present
            const updatedNote = await Note.findOneAndUpdate(
                { _id: invitation.noteId, 'collaborators.userId': { $ne: userId } },
                {
                    $push: {
                        collaborators: {
                            userId: req.user._id,
                            email: req.user.email,
                            fullname: req.user.fullname
                        }
                    }
                },
                { new: true }
            );

            if (!updatedNote) {
                const noteExists = await Note.exists({ _id: invitation.noteId });
                if (!noteExists) {
                    await PendingInvitation.findByIdAndDelete(invitationId);
                    return res.status(404).json({
                        success: false,
                        error: { message: 'Note no longer exists' }
                    });
                }
            }

            // Delete the invite notification
            await NotificationModel.deleteOne({
                invitationId: invitationId,
                userId: userId
            });

            // Create a success notification for the inviter
            await NotificationModel.create({
                userId: invitation.inviterId,
                type: 'collaboratorAdded',
                title: 'Invitation Accepted',
                message: `${req.user.fullname} accepted your invitation to collaborate`,
                noteId: invitation.noteId,
                noteTitle: invitation.noteTitle,
                noteOwner: invitation.inviterName
            });

            // Authoritative server-side broadcast to the note room
            const io = req.app.get('io');
            if (io && updatedNote) {
                const noteIdStr = invitation.noteId.toString();
                const collaborator = {
                    userId: req.user._id.toString(),
                    email: req.user.email,
                    fullname: req.user.fullname
                };
                io.to(noteIdStr).emit('collaboratorAdded', {
                    note: toBroadcastNote(updatedNote),
                    collaborator,
                    timestamp: Date.now()
                });
                io.to(noteIdStr).emit('notification', {
                    type: 'collaboratorAdded',
                    message: `${collaborator.fullname} was added as a collaborator`,
                    userId: collaborator.userId,
                    userFullname: collaborator.fullname,
                    timestamp: Date.now()
                });
            }

            res.status(200).json({
                success: true,
                data: {
                    message: 'Invitation accepted successfully',
                    noteId: invitation.noteId,
                    noteTitle: invitation.noteTitle
                }
            });
        } catch (error) {
            console.error('Error accepting invitation:', error);
            res.status(500).json({
                success: false,
                error: { message: error.message }
            });
        }
    }

    // Reject a collaboration invitation
    static async rejectInvitation(req, res) {
        try {
            const { invitationId } = req.params;
            const userId = req.user._id;

            // Atomically claim the pending invitation to prevent accept-reject races
            const invitation = await PendingInvitation.findOneAndUpdate(
                { _id: invitationId, inviteeId: userId, status: 'pending' },
                { $set: { status: 'rejected' } },
                { new: true }
            );

            if (!invitation) {
                return res.status(404).json({
                    success: false,
                    error: { message: 'Invitation not found or already processed' }
                });
            }

            // Delete the notification
            await NotificationModel.deleteOne({
                invitationId: invitationId,
                userId: userId
            });

            // Optionally notify the inviter that invitation was declined
            await NotificationModel.create({
                userId: invitation.inviterId,
                type: 'collaboratorRemoved',
                title: 'Invitation Declined',
                message: `${req.user.fullname} declined your invitation to collaborate`,
                noteId: invitation.noteId,
                noteTitle: invitation.noteTitle,
                noteOwner: invitation.inviterName
            });

            res.status(200).json({
                success: true,
                data: { message: 'Invitation declined' }
            });
        } catch (error) {
            console.error('Error rejecting invitation:', error);
            res.status(500).json({
                success: false,
                error: { message: error.message }
            });
        }
    }

    // Get pending invitations for current user
    static async getPendingInvitations(req, res) {
        try {
            const userId = req.user._id;

            const invitations = await PendingInvitation.find({
                inviteeId: userId,
                status: 'pending'
            })
                .sort({ createdAt: -1 })
                .lean();

            res.status(200).json({
                success: true,
                data: invitations
            });
        } catch (error) {
            console.error('Error fetching invitations:', error);
            res.status(500).json({
                success: false,
                error: { message: error.message }
            });
        }
    }
}

module.exports = InvitationController;
