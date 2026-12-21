import { memo, useMemo, useEffect, useRef, useState, type ReactElement } from 'react';
import { Editor } from '@tiptap/react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import type { CursorPosition } from '@/stores/noteEditing.store';

interface CursorOverlayProps {
  editor: Editor | null;
  cursorPositions: Map<string, CursorPosition>;
  currentUserId?: string;
  showCursors?: boolean;
}

// Color palette for different users
const USER_COLORS = [
  '#FF6B6B', // Red
  '#4ECDC4', // Teal
  '#45B7D1', // Blue
  '#FFA07A', // Light Salmon
  '#98D8C8', // Mint
  '#F7DC6F', // Yellow
  '#BB8FCE', // Purple
  '#85C1E2', // Sky Blue
];

function CursorOverlayComponent({ editor, cursorPositions, currentUserId, showCursors = true }: CursorOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);

  // Recompute cursor coordinates on editor transactions, scroll, and resize
  useEffect(() => {
    if (!editor || !showCursors) return;

    const bump = () => setLayoutVersion((v) => v + 1);
    editor.on('transaction', bump);
    window.addEventListener('resize', bump);
    window.addEventListener('scroll', bump, true);

    return () => {
      editor.off('transaction', bump);
      window.removeEventListener('resize', bump);
      window.removeEventListener('scroll', bump, true);
    };
  }, [editor, showCursors]);

  const cursorElements = useMemo(() => {
    if (!editor || !showCursors || cursorPositions.size === 0) return null;
    
    // TipTap's editor.view getter throws if view isn't ready
    let editorView;
    try {
      editorView = editor.view;
      if (!editorView || typeof editorView.coordsAtPos !== 'function') {
        return null;
      }
    } catch {
      return null;
    }

    const overlayParent = overlayRef.current?.parentElement || editorView.dom;
    if (!overlayParent) return null;
    const containerRect = overlayParent.getBoundingClientRect();

    const elements: ReactElement[] = [];
    let colorIndex = 0;

    cursorPositions.forEach((cursor, userId) => {
      if (userId === currentUserId?.toString()) return;

      try {
        const docSize = editor.state?.doc?.content?.size || 0;
        const safePosition = Math.min(Math.max(0, cursor.position), docSize);
        const coords = editorView.coordsAtPos(safePosition);
        if (!coords) return;

        const relativeLeft = coords.left - containerRect.left;
        const relativeTop = coords.top - containerRect.top + 2;

        const color = USER_COLORS[colorIndex % USER_COLORS.length];
        colorIndex++;

        elements.push(
          <TooltipProvider key={userId}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  className="absolute pointer-events-none z-50"
                  style={{
                    left: `${relativeLeft}px`,
                    top: `${relativeTop}px`,
                  }}
                >
                  <div
                    className="w-0.5 h-5"
                    style={{ backgroundColor: color }}
                  />
                  <Avatar
                    className="absolute -top-6 left-1/2 -translate-x-1/2 h-5 w-5 border-2"
                    style={{ borderColor: color }}
                  >
                    <AvatarFallback
                      className="text-xs"
                      style={{ backgroundColor: color, color: 'white' }}
                    >
                      {cursor.userFullname[0]?.toUpperCase() || 'U'}
                    </AvatarFallback>
                  </Avatar>
                </div>
              </TooltipTrigger>
              <TooltipContent>
                <p>{cursor.userFullname}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        );
      } catch {
        return;
      }
    });

    return elements.length > 0 ? <>{elements}</> : null;
  }, [editor, showCursors, cursorPositions, currentUserId, layoutVersion]);

  if (!showCursors || cursorPositions.size === 0) return null;

  return (
    <div ref={overlayRef} className="absolute inset-0 pointer-events-none overflow-hidden z-10">
      {cursorElements}
    </div>
  );
}

export const CursorOverlay = memo(CursorOverlayComponent);

