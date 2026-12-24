import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDebounce } from 'use-debounce';
import { motion, AnimatePresence } from 'framer-motion';
import { Navbar } from '@/components/layout/Navbar';
import { NoteCard } from '@/components/features/notes/NoteCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import { Plus, Search, Grid3x3, List, Star } from 'lucide-react';
import { useNotes, useDeleteNote, useTogglePinNote, useCreateNote } from '@/hooks/api/useNotes';
import { toast } from 'sonner';

export default function Home() {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery] = useDebounce(searchQuery, 300);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sortBy, setSortBy] = useState<'updated' | 'created' | 'title'>('updated');
  const [filter, setFilter] = useState<'all' | 'pinned' | 'owned' | 'shared'>('all');
  const [page, setPage] = useState(1);
  const LIMIT = 12; // Notes per page

  // Build query params for server-side filtering
  const queryParams = useMemo(() => {
    const params: any = {
      sortBy: sortBy === 'updated' ? 'updatedOn' : sortBy === 'created' ? 'createdOn' : 'title',
      sortOrder: sortBy === 'title' ? 1 : -1,
      page,
      limit: LIMIT,
    };

    if (debouncedSearchQuery.trim()) {
      params.search = debouncedSearchQuery.trim();
    }

    // Set filterType based on filter state
    if (filter === 'owned') {
      params.filterType = 'owned';
    } else if (filter === 'shared') {
      params.filterType = 'shared';
    } else {
      params.filterType = 'all';
    }

    // Pinned filter can be combined with filterType
    if (filter === 'pinned') {
      params.isPinned = true;
    }

    return params;
  }, [debouncedSearchQuery, sortBy, filter, page]);

  // Handle data fetching
  const { data, isLoading } = useNotes(queryParams);
  const notes = data?.notes || [];
  const pagination = data?.pagination;
  const totalPages = pagination?.totalPages || 0;

  const deleteNoteMutation = useDeleteNote();
  const togglePinMutation = useTogglePinNote();
  const createNoteMutation = useCreateNote();

  // Reset page when filters change
  useEffect(() => {
    setPage(1);
  }, [debouncedSearchQuery, sortBy, filter]);

  const handleCreateNote = async () => {
    try {
      const newNote = await createNoteMutation.mutateAsync({
        title: 'Untitled Note',
        content: '',
      });
      navigate(`/edit-note/${newNote._id}`);
      toast.success('Note created successfully');
    } catch (error) {
      toast.error('Failed to create note');
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      await deleteNoteMutation.mutateAsync(noteId);
      // Wait for refetch handled by react-query invalidation
      toast.success('Note deleted successfully');
    } catch (error: any) {
      if (error?.response?.status === 403) {
        toast.error('You cannot delete this note. Only the owner can delete shared notes.');
      } else {
        toast.error('Failed to delete note');
      }
    }
  };

  const handlePinNote = async (noteId: string) => {
    try {
      await togglePinMutation.mutateAsync(noteId);
    } catch (error) {
      toast.error('Failed to pin/unpin note');
    }
  };

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages) {
      setPage(newPage);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Generate pagination items
  const renderPaginationItems = () => {
    const items = [];
    const maxVisiblePages = 5;

    // Previous button
    items.push(
      <PaginationItem key="prev">
        <PaginationPrevious
          href="#"
          onClick={(e) => { e.preventDefault(); handlePageChange(page - 1); }}
          className={page === 1 ? 'pointer-events-none opacity-50' : 'cursor-pointer'}
        />
      </PaginationItem>
    );

    // Page logic
    let startPage = Math.max(1, page - Math.floor(maxVisiblePages / 2));
    let endPage = Math.min(totalPages, startPage + maxVisiblePages - 1);

    if (endPage - startPage + 1 < maxVisiblePages) {
      startPage = Math.max(1, endPage - maxVisiblePages + 1);
    }

    // First page
    if (startPage > 1) {
      items.push(
        <PaginationItem key="1">
          <PaginationLink href="#" onClick={(e) => { e.preventDefault(); handlePageChange(1); }}>
            1
          </PaginationLink>
        </PaginationItem>
      );
      if (startPage > 2) {
        items.push(<PaginationItem key="ellipsis-start"><PaginationEllipsis /></PaginationItem>);
      }
    }

    // Middle pages
    for (let i = startPage; i <= endPage; i++) {
      items.push(
        <PaginationItem key={i}>
          <PaginationLink
            href="#"
            onClick={(e) => { e.preventDefault(); handlePageChange(i); }}
            isActive={page === i}
          >
            {i}
          </PaginationLink>
        </PaginationItem>
      );
    }

    // Last page
    if (endPage < totalPages) {
      if (endPage < totalPages - 1) {
        items.push(<PaginationItem key="ellipsis-end"><PaginationEllipsis /></PaginationItem>);
      }
      items.push(
        <PaginationItem key={totalPages}>
          <PaginationLink href="#" onClick={(e) => { e.preventDefault(); handlePageChange(totalPages); }}>
            {totalPages}
          </PaginationLink>
        </PaginationItem>
      );
    }

    // Next button
    items.push(
      <PaginationItem key="next">
        <PaginationNext
          href="#"
          onClick={(e) => { e.preventDefault(); handlePageChange(page + 1); }}
          className={page === totalPages || totalPages === 0 ? 'pointer-events-none opacity-50' : 'cursor-pointer'}
        />
      </PaginationItem>
    );

    return items;
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="flex-1 transition-all duration-300 ease-in-out w-full">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 lg:py-8 space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-foreground">All Notes</h1>
              <p className="text-muted-foreground mt-1">
                {pagination?.total || 0} {(pagination?.total || 0) === 1 ? 'note' : 'notes'}
              </p>
            </div>
            <Button onClick={handleCreateNote} variant="outline" className="gap-2" size="lg">
              <Plus className="h-4 w-4" />
              New Note
            </Button>
          </div>

          {/* Filters and Search */}
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search notes..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>
            <div className="flex gap-2">
              <Select value={sortBy} onValueChange={(value: any) => setSortBy(value)}>
                <SelectTrigger className="w-[145px]">
                  <SelectValue placeholder="Sort by" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="updated">Last Updated</SelectItem>
                  <SelectItem value="created">Date Created</SelectItem>
                  <SelectItem value="title">Title</SelectItem>
                </SelectContent>
              </Select>
              <Tabs value={viewMode} onValueChange={(value: any) => setViewMode(value)}>
                <TabsList>
                  <TabsTrigger value="grid">
                    <Grid3x3 className="h-4 w-4" />
                  </TabsTrigger>
                  <TabsTrigger value="list">
                    <List className="h-4 w-4" />
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </div>

          {/* Filter Tabs */}
          <Tabs value={filter} onValueChange={(value: any) => setFilter(value)}>
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="pinned" className="gap-2">
                <Star className="h-3 w-3" />
                Pinned
              </TabsTrigger>
              <TabsTrigger value="owned">My Notes</TabsTrigger>
              <TabsTrigger value="shared">Shared</TabsTrigger>
            </TabsList>
          </Tabs>

          {/* Notes Grid/List */}
          {isLoading ? (
            <div className={viewMode === 'grid' ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4' : 'space-y-4'}>
              {[...Array(6)].map((_, i) => (
                <Skeleton key={i} className={viewMode === 'grid' ? 'h-48' : 'h-24'} />
              ))}
            </div>
          ) : notes.length === 0 ? (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
              className="flex flex-col items-center justify-center py-16 text-center"
            >
              <motion.div
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.1, duration: 0.3 }}
                className="rounded-full bg-muted p-6 mb-4"
              >
                <Search className="h-8 w-8 text-muted-foreground" />
              </motion.div>
              <h3 className="text-xl font-semibold mb-2 text-foreground">No notes found</h3>
              <p className="text-muted-foreground mb-6 max-w-sm">
                {searchQuery
                  ? 'Try adjusting your search or filters'
                  : 'Get started by creating your first note'}
              </p>
              {!searchQuery && (
                <Button onClick={handleCreateNote} className="gap-2 transition-all hover:scale-105">
                  <Plus className="h-4 w-4" />
                  Create Note
                </Button>
              )}
            </motion.div>
          ) : (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className={viewMode === 'grid' ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4' : 'space-y-4'}
              >
                <AnimatePresence mode='popLayout'>
                  {notes.map((note) => (
                    <NoteCard
                      key={note._id}
                      note={note}
                      onEdit={(noteId) => navigate(`/edit-note/${noteId}`)}
                      onDelete={handleDeleteNote}
                      onPin={handlePinNote}
                      viewMode={viewMode}
                    />
                  ))}
                </AnimatePresence>
              </motion.div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="py-6 mt-4 border-t">
                  <Pagination>
                    <PaginationContent>
                      {renderPaginationItems()}
                    </PaginationContent>
                  </Pagination>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}