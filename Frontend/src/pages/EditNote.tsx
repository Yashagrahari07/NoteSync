import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Navbar } from '@/components/layout/Navbar';
import { CollaborativeEditor, type AwarenessUser } from '@/components/features/notes/CollaborativeEditor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { ArrowLeft, Pin, Users, Plus, X, MoreVertical, Trash2, History, Settings } from 'lucide-react';
import { useNote, useUpdateNote, useTogglePinNote, useAddCollaborator, useRemoveCollaborator, useDeleteNote } from '@/hooks/api/useNotes';
import { toast } from 'sonner';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { ActiveUsers } from '@/components/features/notes/ActiveUsers';
import { VersionHistory } from '@/components/features/notes/VersionHistory';
import { NoteMetadata } from '@/components/features/notes/NoteMetadata';
import { EditorStats } from '@/components/features/notes/EditorStats';
import { NoteSettings } from '@/components/features/notes/NoteSettings';
import { useAuthStore } from '@/stores/auth.store';
import { useNoteEditingStore } from '@/stores/noteEditing.store';
import { useDebouncedCallback } from 'use-debounce';

export default function EditNote() {
  const { noteId } = useParams<{ noteId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [newTag, setNewTag] = useState('');
  const [collaboratorEmail, setCollaboratorEmail] = useState('');
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [showSettingsDialog, setShowSettingsDialog] = useState(false);
  const isSavingRef = useRef(false);
  const loadedNoteIdRef = useRef<string | null>(null);
  const previousSaveDataRef = useRef<{ title: string; content: string; description: string; tags: string[] } | null>(null);
  const [yjsUsers, setYjsUsers] = useState<AwarenessUser[]>([]);
  const [yjsContent, setYjsContent] = useState('');

  const { data: note, isLoading } = useNote(noteId || '');
  const updateNoteMutation = useUpdateNote();
  const togglePinMutation = useTogglePinNote();
  const addCollaboratorMutation = useAddCollaborator();
  const removeCollaboratorMutation = useRemoveCollaborator();
  const deleteNoteMutation = useDeleteNote();
  const user = useAuthStore((s) => s.user);

  // Targeted Zustand selectors (avoid re-rendering entire page on presence updates)
  const title = useNoteEditingStore((s) => s.title);
  const content = useNoteEditingStore((s) => s.content);
  const description = useNoteEditingStore((s) => s.description);
  const tags = useNoteEditingStore((s) => s.tags);
  const socket = useNoteEditingStore((s) => s.socket);
  const lastRemoteSync = useNoteEditingStore((s) => s.lastRemoteSync);
  const setNote = useNoteEditingStore((s) => s.setNote);
  const updateTitle = useNoteEditingStore((s) => s.updateTitle);
  const updateDescription = useNoteEditingStore((s) => s.updateDescription);
  const updateTags = useNoteEditingStore((s) => s.updateTags);
  const initializeSocket = useNoteEditingStore((s) => s.initializeSocket);
  const cleanupSocket = useNoteEditingStore((s) => s.cleanupSocket);

  // Initialize socket only when noteId changes (not when note data updates)
  useEffect(() => {
    if (noteId) {
      initializeSocket(noteId);
    }

    return () => {
      cleanupSocket();
    };
  }, [noteId, initializeSocket, cleanupSocket]);

  // Hydrate editor store ONLY on initial load / note switch — never overwrite live edits on metadata refetches
  useEffect(() => {
    if (note && noteId && loadedNoteIdRef.current !== note._id) {
      loadedNoteIdRef.current = note._id;
      setNote(note);
      setYjsContent(note.content || '');
      previousSaveDataRef.current = {
        title: note.title || '',
        content: note.content || '',
        description: note.description || '',
        tags: note.tags || [],
      };
    }
  }, [note, noteId, setNote]);

  // Listen for additional socket events (collaborator changes, conflicts, etc.)
  useEffect(() => {
    if (!socket) return;

    const handleCollaboratorAdded = (data: { note: any; collaborator: { userId: string; fullname: string; email: string }; timestamp: number }) => {
      if (noteId) {
        queryClient.invalidateQueries({ queryKey: ['notes', noteId] });
      }
      if (useNoteEditingStore.getState().note?.settings?.notifications?.collaboratorChanges !== false) {
        toast.success(`${data.collaborator.fullname} was added as a collaborator`, { duration: 3000 });
      }
    };

    const handleCollaboratorRemoved = (data: { note: any; collaborator: { userId: string; fullname: string; email: string }; timestamp: number }) => {
      const currentUserId = useAuthStore.getState().user?._id?.toString();
      if (data.collaborator.userId?.toString() === currentUserId) {
        toast.error('You were removed from this note', { duration: 4000 });
        queryClient.invalidateQueries({ queryKey: ['notes'] });
        navigate('/dashboard');
        return;
      }
      if (noteId) {
        queryClient.invalidateQueries({ queryKey: ['notes', noteId] });
      }
      if (useNoteEditingStore.getState().note?.settings?.notifications?.collaboratorChanges !== false) {
        toast.info(`${data.collaborator.fullname} was removed as a collaborator`, { duration: 3000 });
      }
    };

    const handleNoteDeleted = () => {
      toast.error('This note was deleted', { duration: 4000 });
      queryClient.invalidateQueries({ queryKey: ['notes'] });
      navigate('/dashboard');
    };

    const handleConflictResolved = (_data: { conflicts: any[]; resolution: any; timestamp: number }) => {
      toast.success('Conflicts resolved successfully', { duration: 3000 });
    };

    const handleVersionRestored = (data: { note: any; version: number; restoredBy: string; timestamp: number }) => {
      if (noteId) {
        queryClient.invalidateQueries({ queryKey: ['versionHistory', noteId] });
      }
      toast.success(`Note restored to version ${data.version}`, { duration: 3000 });
    };

    socket.on('collaboratorAdded', handleCollaboratorAdded);
    socket.on('collaboratorRemoved', handleCollaboratorRemoved);
    socket.on('noteDeleted', handleNoteDeleted);
    socket.on('conflictResolved', handleConflictResolved);
    socket.on('versionRestored', handleVersionRestored);

    return () => {
      socket.off('collaboratorAdded', handleCollaboratorAdded);
      socket.off('collaboratorRemoved', handleCollaboratorRemoved);
      socket.off('noteDeleted', handleNoteDeleted);
      socket.off('conflictResolved', handleConflictResolved);
      socket.off('versionRestored', handleVersionRestored);
    };
  }, [socket, noteId, navigate, queryClient]);

  // Autosave function with debouncing
  const performSave = async () => {
    if (!noteId || isSavingRef.current) return;

    const latest = useNoteEditingStore.getState();
    const currentData = {
      title: latest.title,
      content: latest.content,
      description: latest.description,
      tags: latest.tags,
    };

    // Skip if data hasn't changed
    if (previousSaveDataRef.current) {
      const hasChanged =
        previousSaveDataRef.current.title !== currentData.title ||
        previousSaveDataRef.current.description !== currentData.description ||
        JSON.stringify(previousSaveDataRef.current.tags) !== JSON.stringify(currentData.tags);

      if (!hasChanged) {
        return;
      }
    }

    isSavingRef.current = true;

    try {
      // Hocuspocus/Yjs owns document content — REST persists metadata only
      await updateNoteMutation.mutateAsync({
        noteId,
        title: currentData.title,
        description: currentData.description,
        tags: currentData.tags,
      });

      previousSaveDataRef.current = currentData;
    } catch (error) {
      toast.error('Failed to autosave note');
    } finally {
      isSavingRef.current = false;
    }
  };

  // Debounced autosave (2 seconds after user stops typing)
  const debouncedAutosave = useDebouncedCallback(performSave, 2000);

  // Reset autosave baseline and cancel pending save on note switch / unmount
  useEffect(() => {
    loadedNoteIdRef.current = null;
    previousSaveDataRef.current = null;
    return () => {
      debouncedAutosave.cancel();
    };
  }, [noteId, debouncedAutosave]);

  // Keep autosave baseline in sync with remote updates so watchers don't echo PUT saves
  useEffect(() => {
    if (lastRemoteSync) {
      previousSaveDataRef.current = {
        title: lastRemoteSync.title,
        content: lastRemoteSync.content,
        description: lastRemoteSync.description,
        tags: lastRemoteSync.tags,
      };
      debouncedAutosave.cancel();
    }
  }, [lastRemoteSync, debouncedAutosave]);

  // Initialize previous data when note loads
  // NOTE: Do NOT initialize lastSaved from note.updatedOn
  // lastSaved should only be set when the CURRENT USER saves (in performSave)
  // Initializing from note.updatedOn would show "Saved" for watchers who never saved
  useEffect(() => {
    if (note && noteId && !previousSaveDataRef.current) {
      previousSaveDataRef.current = { title, content, description, tags };
      // Don't set lastSaved here - it will be set when user actually saves
    }
  }, [note, noteId, title, content, description, tags]);

  // Trigger autosave when content changes (but not on initial load)
  useEffect(() => {
    if (noteId && note && previousSaveDataRef.current) {
      // Check if data actually changed
      const currentData = { title, content, description, tags };
      const hasChanged =
        previousSaveDataRef.current.title !== currentData.title ||
        previousSaveDataRef.current.content !== currentData.content ||
        previousSaveDataRef.current.description !== currentData.description ||
        JSON.stringify(previousSaveDataRef.current.tags) !== JSON.stringify(currentData.tags);

      if (hasChanged) {
        debouncedAutosave();
      }
    }
  }, [title, content, description, tags, noteId, debouncedAutosave, note]);

  const handleTitleChange = (newTitle: string) => {
    updateTitle(newTitle);
  };

  const handlePinToggle = async () => {
    if (!noteId) return;
    try {
      await togglePinMutation.mutateAsync(noteId);
      toast.success(note?.isPinned ? 'Note unpinned' : 'Note pinned');
    } catch (error) {
      toast.error('Failed to toggle pin');
    }
  };

  const handleAddTag = () => {
    if (newTag.trim() && !tags.includes(newTag.trim())) {
      const updatedTags = [...tags, newTag.trim()];
      updateTags(updatedTags);
      setNewTag('');
      if (noteId) {
        updateNoteMutation.mutate({ noteId, tags: updatedTags });
      }
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    const updatedTags = tags.filter((tag) => tag !== tagToRemove);
    updateTags(updatedTags);
    if (noteId) {
      updateNoteMutation.mutate({ noteId, tags: updatedTags });
    }
  };

  const handleAddCollaborator = async () => {
    if (!noteId || !collaboratorEmail.trim()) return;

    try {
      await addCollaboratorMutation.mutateAsync({
        noteId,
        email: collaboratorEmail.trim(),
      });
      toast.success('Invitation sent successfully');
      setCollaboratorEmail('');
    } catch (error: any) {
      toast.error(error?.message || 'Failed to send invitation');
    }
  };

  const handleRemoveCollaborator = async (collaboratorId: string, collaboratorName: string) => {
    if (!noteId) return;

    if (!confirm(`Are you sure you want to remove ${collaboratorName} from this note?`)) {
      return;
    }

    try {
      await removeCollaboratorMutation.mutateAsync({
        noteId,
        collaboratorId,
      });
      toast.success('Collaborator removed successfully');
    } catch (error: any) {
      toast.error(error?.message || 'Failed to remove collaborator');
    }
  };

  const handleDeleteNote = async () => {
    if (!noteId) return;

    try {
      await deleteNoteMutation.mutateAsync(noteId);
      toast.success('Note deleted successfully');
      navigate('/dashboard');
    } catch (error: any) {
      if (error?.response?.status === 403) {
        toast.error('You cannot delete this note. Only the owner can delete shared notes.');
      } else {
        toast.error('Failed to delete note');
      }
      setShowDeleteDialog(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <LoadingSpinner />
      </div>
    );
  }

  if (!note) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <h2 className="text-2xl font-bold mb-2 text-foreground">Note not found</h2>
          <Button onClick={() => navigate('/dashboard')}>Go to Dashboard</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="border-b border-border/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4 flex-1 min-w-0">
              <Button variant="ghost" size="sm" onClick={() => navigate('/dashboard')}>
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back
              </Button>
              <div className="flex-1 min-w-0 group">
                <Input
                  value={title}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  placeholder="Untitled Note"
                  className="text-2xl font-bold border-0 border-b-2 border-dashed border-muted-foreground/20 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 focus:border-primary focus:border-solid px-1 h-auto text-foreground bg-transparent hover:border-muted-foreground/40 rounded-none transition-all cursor-text"
                />
              </div>
            </div>
            {/* Separator */}
            <div className="h-6 w-px bg-border mx-2" />
            <div className="flex items-center gap-2">
              <Button
                variant={note.isPinned ? 'default' : 'outline'}
                size="sm"
                onClick={handlePinToggle}
                title={note.isPinned ? 'Unpin note' : 'Pin note'}
              >
                <Pin className={`h-4 w-4 ${note.isPinned ? 'fill-current' : ''}`} />
              </Button>
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm">
                    <Users className="h-4 w-4 mr-2" />
                    Share
                    {note.collaborators && note.collaborators.length > 0 && (
                      <span className="ml-1.5 bg-primary/10 text-primary text-xs px-1.5 py-0.5 rounded-full">
                        {note.collaborators.length}
                      </span>
                    )}
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                      <Users className="h-5 w-5 text-primary" />
                      Share & Collaborate
                    </DialogTitle>
                    <DialogDescription>
                      Invite people to collaborate on this note. They'll receive an invitation to accept.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4">
                    {/* Invite form */}
                    <div className="flex gap-2">
                      <Input
                        type="email"
                        placeholder="Enter email address"
                        value={collaboratorEmail}
                        onChange={(e) => setCollaboratorEmail(e.target.value)}
                        onKeyPress={(e) => {
                          if (e.key === 'Enter') {
                            handleAddCollaborator();
                          }
                        }}
                        className="flex-1"
                      />
                      <Button
                        onClick={handleAddCollaborator}
                        disabled={!collaboratorEmail.trim() || addCollaboratorMutation.isPending}
                      >
                        {addCollaboratorMutation.isPending ? 'Sending...' : 'Invite'}
                      </Button>
                    </div>

                    {/* Collaborators list */}
                    {note.collaborators && note.collaborators.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-medium text-foreground">
                            Collaborators ({note.collaborators.length})
                          </p>
                        </div>
                        <div className="border rounded-lg divide-y max-h-[200px] overflow-y-auto">
                          {note.collaborators.map((collab) => (
                            <div
                              key={collab.userId}
                              className="flex items-center justify-between p-3 hover:bg-muted/50 transition-colors"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                                  <span className="text-sm font-medium text-primary">
                                    {collab.fullname?.charAt(0)?.toUpperCase() || '?'}
                                  </span>
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-foreground truncate">
                                    {collab.fullname}
                                  </p>
                                  <p className="text-xs text-muted-foreground truncate">
                                    {collab.email}
                                  </p>
                                </div>
                              </div>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleRemoveCollaborator(collab.userId, collab.fullname)}
                                className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors shrink-0"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Empty state */}
                    {(!note.collaborators || note.collaborators.length === 0) && (
                      <div className="text-center py-6 text-muted-foreground">
                        <Users className="h-8 w-8 mx-auto mb-2 opacity-50" />
                        <p className="text-sm">No collaborators yet</p>
                        <p className="text-xs">Invite someone to start collaborating</p>
                      </div>
                    )}
                  </div>
                </DialogContent>
              </Dialog>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm">
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {noteId && (
                    <>
                      <DropdownMenuItem onClick={() => setShowSettingsDialog(true)}>
                        <Settings className="mr-2 h-4 w-4" />
                        Settings
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setShowVersionHistory(true)}>
                        <History className="mr-2 h-4 w-4" />
                        Version History
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuItem
                    onClick={() => setShowDeleteDialog(true)}
                    className="text-destructive focus:text-destructive"
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete Note
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* Main Content */}
          <div className="lg:col-span-3 space-y-6">
            {/* Editor Stats */}
            <EditorStats content={yjsContent} />

            {/* Tags */}
            <div className="mb-6 space-y-2">
              <div className="flex flex-wrap gap-2 items-center">
                {tags.map((tag) => (
                  <Badge key={tag} variant="secondary" className="gap-2">
                    {tag}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveTag(tag)}
                      className="ml-1 h-5 w-5 p-0 hover:bg-destructive/20 rounded-full"
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </Badge>
                ))}
                <div className="flex gap-2 items-center">
                  <Input
                    placeholder="Add tag"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyPress={(e) => {
                      if (e.key === 'Enter') {
                        handleAddTag();
                      }
                    }}
                    className="w-32 h-8"
                  />
                  <Button size="sm" onClick={handleAddTag}>
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>

            {/* Editor (Yjs CRDT via Hocuspocus) */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
            >
              {noteId && (
                <CollaborativeEditor
                  noteId={noteId}
                  initialContent={note.content || ''}
                  showCursors={note.settings?.realTime?.showCursors !== false}
                  onContentChange={setYjsContent}
                  onAwarenessUsersChange={setYjsUsers}
                />
              )}
            </motion.div>

            {/* Motivation Quote */}
            {note.quote && note.quote.text && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.1 }}
                className="mt-6 p-6 rounded-lg border border-border/50 bg-muted/30"
              >
                <div className="flex items-start gap-4">
                  <div className="text-4xl text-primary/50 leading-none mt-1">"</div>
                  <div className="flex-1">
                    <p className="text-lg italic text-foreground mb-2">
                      {note.quote.text}
                    </p>
                    {note.quote.author && (
                      <p className="text-sm text-muted-foreground text-right">
                        — {note.quote.author}
                      </p>
                    )}
                  </div>
                  <div className="text-4xl text-primary/50 leading-none mt-1 rotate-180">"</div>
                </div>
              </motion.div>
            )}
          </div>

          {/* Sidebar - Note Metadata */}
          <div className="lg:col-span-1">
            <div className="sticky top-24 space-y-6">
              {/* Active Users (Yjs Awareness; respects per-note showPresence setting) */}
              {note.settings?.realTime?.showPresence !== false && (
                <div className="p-4 rounded-lg border border-border/50 bg-card">
                  <ActiveUsers
                    users={yjsUsers}
                    currentUserId={user?._id}
                  />
                </div>
              )}

              <NoteMetadata
                note={note}
                content={yjsContent}
                description={description}
                onDescriptionChange={updateDescription}
                onDescriptionSave={(newDescription) => {
                  if (noteId) {
                    updateNoteMutation.mutate({ noteId, description: newDescription });
                  }
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Settings Dialog */}
      {noteId && (
        <Dialog open={showSettingsDialog} onOpenChange={setShowSettingsDialog}>
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-2xl">
                <Settings className="h-5 w-5" />
                Note Settings
              </DialogTitle>
              <DialogDescription className="text-base">
                Configure notification and collaboration settings for this note. Each note can have different settings.
              </DialogDescription>
            </DialogHeader>
            <div className="mt-2">
              <NoteSettings note={note} noteId={noteId} />
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Version History Dialog */}
      {noteId && (
        <VersionHistory
          noteId={noteId}
          open={showVersionHistory}
          onOpenChange={setShowVersionHistory}
        />
      )}

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Note</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{note.title}"? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteNote}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}