import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { EditorToolbar } from './EditorToolbar';
import { getUserColor } from './ActiveUsers';
import { useAuthStore, isTokenExpired } from '@/stores/auth.store';
import { refreshAccessToken } from '@/lib/queryClient';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

export interface AwarenessUser {
  userId: string;
  fullname: string;
}

export type CollabSyncStatus = 'synced' | 'syncing' | 'offline';

interface CollaborativeEditorProps {
  noteId: string;
  initialContent: string;
  showCursors?: boolean;
  onContentChange?: (html: string) => void;
  onAwarenessUsersChange?: (users: AwarenessUser[]) => void;
  onSyncStatusChange?: (status: CollabSyncStatus) => void;
}

interface CollabSession {
  ydoc: Y.Doc;
  provider: HocuspocusProvider;
  idb: IndexeddbPersistence;
}

const getCollabWsUrl = (): string => {
  const base = import.meta.env.VITE_SOCKET_URL || 'http://localhost:3000';
  const wsBase = base.replace(/^http/i, 'ws').replace(/\/+$/, '');
  return `${wsBase}/collab`;
};

const getFreshToken = async (): Promise<string> => {
  const current = useAuthStore.getState().token;
  if (current && !isTokenExpired(current)) {
    return current;
  }
  const refreshed = await refreshAccessToken();
  if (refreshed) return refreshed;
  return current || '';
};

interface InnerEditorProps {
  session: CollabSession;
  initialContent: string;
  showCursors: boolean;
  syncStatus: CollabSyncStatus;
  onContentChange?: (html: string) => void;
}

function CollaborativeEditorInner({
  session,
  initialContent,
  showCursors,
  syncStatus,
  onContentChange,
}: InnerEditorProps) {
  const user = useAuthStore((s) => s.user);
  const seededRef = useRef(false);

  const caretUser = useMemo(
    () => ({
      name: user?.fullname || 'Anonymous',
      color: getUserColor(user?._id || 'anonymous'),
      userId: user?._id || '',
    }),
    [user?._id, user?.fullname]
  );

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
          link: false,
          // Yjs provides per-user Y.UndoManager via Collaboration extension
          undoRedo: false,
        }),
        Placeholder.configure({ placeholder: 'Start writing...' }),
        Link.configure({
          openOnClick: false,
          HTMLAttributes: { class: 'text-primary hover:underline' },
        }),
        Image.configure({
          HTMLAttributes: { class: 'rounded-lg max-w-full' },
        }),
        Collaboration.configure({
          document: session.ydoc,
        }),
        CollaborationCaret.configure({
          provider: session.provider,
          user: caretUser,
        }),
      ],
      editorProps: {
        attributes: {
          class:
            'prose prose-sm sm:prose lg:prose-lg xl:prose-2xl max-w-none w-full focus:outline-none min-h-[500px] px-4 py-4 leading-[1.4] [&_p]:my-0 [&_p]:leading-[1.4] [&_p]:mb-0 [&_*+p]:mt-0 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0 [&_li]:leading-[1.4] [&_h1]:my-3 [&_h2]:my-2 [&_h3]:my-2 [&_h1]:leading-[1.2] [&_h2]:leading-[1.3] [&_h3]:leading-[1.3] [&_blockquote]:my-2 [&_pre]:my-2',
        },
      },
      onUpdate: ({ editor: ed }) => {
        onContentChange?.(ed.getHTML());
      },
    },
    [session]
  );

  // One-time lazy seed if note has legacy HTML and Y.Doc is empty after server sync
  useEffect(() => {
    if (!editor) return;

    const maybeSeed = ({ state }: { state: boolean }) => {
      if (!state || seededRef.current) return;
      seededRef.current = true;

      const fragment = session.ydoc.getXmlFragment('default');
      const meta = session.ydoc.getMap('meta');
      if (fragment.length === 0 && !meta.get('seeded') && initialContent?.trim()) {
        meta.set('seeded', true);
        editor.commands.setContent(initialContent, { emitUpdate: false });
      }
      onContentChange?.(editor.getHTML());
    };

    if (session.provider.isSynced) {
      maybeSeed({ state: true });
    }
    session.provider.on('synced', maybeSeed);
    return () => {
      session.provider.off('synced', maybeSeed);
    };
  }, [editor, session, initialContent, onContentChange]);

  // Keep local awareness user updated if profile changes
  useEffect(() => {
    if (editor && caretUser.userId) {
      editor.commands.updateUser(caretUser);
    }
  }, [editor, caretUser]);

  if (!editor) return null;

  return (
    <div className={cn('w-full border rounded-lg overflow-hidden', !showCursors && 'hide-collab-carets')}>
      <EditorToolbar editor={editor} syncStatus={syncStatus} />
      <div className="relative">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

export function CollaborativeEditor({
  noteId,
  initialContent,
  showCursors = true,
  onContentChange,
  onAwarenessUsersChange,
  onSyncStatusChange,
}: CollaborativeEditorProps) {
  const [session, setSession] = useState<CollabSession | null>(null);
  const [syncStatus, setSyncStatus] = useState<CollabSyncStatus>('syncing');
  const user = useAuthStore((s) => s.user);

  // Create fresh Y.Doc + IndexedDB + HocuspocusProvider per noteId (React StrictMode safe)
  useEffect(() => {
    if (!noteId) return;

    const ydoc = new Y.Doc();
    const idb = new IndexeddbPersistence(`notesync:${noteId}`, ydoc);

    const provider = new HocuspocusProvider({
      url: getCollabWsUrl(),
      name: noteId,
      document: ydoc,
      token: getFreshToken,
      onStatus: ({ status }) => {
        const next: CollabSyncStatus =
          status === 'connected' ? (provider.isSynced ? 'synced' : 'syncing') : status === 'connecting' ? 'syncing' : 'offline';
        setSyncStatus(next);
        onSyncStatusChange?.(next);
      },
      onSynced: ({ state }) => {
        const next: CollabSyncStatus = state ? 'synced' : 'syncing';
        setSyncStatus(next);
        onSyncStatusChange?.(next);
      },
      onAuthenticationFailed: ({ reason }) => {
        toast.error(reason || 'Collaboration authentication failed', {
          id: 'collab-auth-failed',
        });
        setSyncStatus('offline');
        onSyncStatusChange?.('offline');
      },
    });

    // Seed local awareness immediately so startSync() includes this user on first handshake
    if (user?._id) {
      provider.setAwarenessField('user', {
        userId: user._id,
        name: user.fullname || 'Anonymous',
        color: getUserColor(user._id),
      });
    }

    const emitAwarenessUsers = () => {
      if (!provider.awareness || !onAwarenessUsersChange) return;
      const seen = new Map<string, AwarenessUser>();
      provider.awareness.getStates().forEach((state: Record<string, any>) => {
        const u = state?.user;
        if (u?.userId && !seen.has(String(u.userId))) {
          seen.set(String(u.userId), {
            userId: String(u.userId),
            fullname: String(u.name || 'Unknown'),
          });
        }
      });
      onAwarenessUsersChange(Array.from(seen.values()));
    };

    provider.awareness?.on('change', emitAwarenessUsers);
    emitAwarenessUsers();
    setSession({ ydoc, provider, idb });

    return () => {
      provider.awareness?.off('change', emitAwarenessUsers);
      provider.destroy();
      idb.destroy();
      ydoc.destroy();
      setSession(null);
      onAwarenessUsersChange?.([]);
    };
  }, [noteId]);

  if (!session) {
    return (
      <div className="w-full border rounded-lg p-8 text-sm text-muted-foreground">
        Connecting to collaborative editor...
      </div>
    );
  }

  return (
    <CollaborativeEditorInner
      key={noteId}
      session={session}
      initialContent={initialContent}
      showCursors={showCursors}
      syncStatus={syncStatus}
      onContentChange={onContentChange}
    />
  );
}
