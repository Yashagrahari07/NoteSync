import { useNoteEditingStore } from '@/stores/noteEditing.store';
import { Badge } from '@/components/ui/badge';
import { WifiOff } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

export function ConnectionStatus() {
  const socket = useNoteEditingStore((state) => state.socket);
  const isConnected = useNoteEditingStore((state) => state.isConnected);

  if (!socket || isConnected) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        className="fixed top-16 left-1/2 transform -translate-x-1/2 z-50"
      >
        <Badge variant="destructive" className="gap-2">
          <WifiOff className="h-3 w-3" />
          Reconnecting...
        </Badge>
      </motion.div>
    </AnimatePresence>
  );
}

