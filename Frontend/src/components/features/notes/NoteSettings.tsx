import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { Bell, Users, Info } from 'lucide-react';
import { useUpdateNoteSettings } from '@/hooks/api/useNotes';
import { toast } from 'sonner';
import type { Note } from '@/types/note.types';

interface NoteSettingsProps {
  note: Note;
  noteId: string;
}

const defaultSettings = {
  notifications: {
    joinLeave: true,
    collaboratorChanges: true,
  },
  realTime: {
    showCursors: true,
    showPresence: true,
  },
};

export function NoteSettings({ note, noteId }: NoteSettingsProps) {
  const updateNoteSettings = useUpdateNoteSettings();

  const [notificationSettings, setNotificationSettings] = useState({
    ...defaultSettings.notifications,
    ...note.settings?.notifications,
  });
  const [realTimeSettings, setRealTimeSettings] = useState({
    ...defaultSettings.realTime,
    ...note.settings?.realTime,
  });

  // Update state when note changes (deep-merge so partial server objects keep defaults)
  useEffect(() => {
    if (note.settings) {
      setNotificationSettings({
        ...defaultSettings.notifications,
        ...note.settings.notifications,
      });
      setRealTimeSettings({
        ...defaultSettings.realTime,
        ...note.settings.realTime,
      });
    }
  }, [note.settings]);

  const handleNotificationChange = async (key: keyof typeof notificationSettings, value: boolean) => {
    const updated = { ...notificationSettings, [key]: value };
    setNotificationSettings(updated);

    try {
      await updateNoteSettings.mutateAsync({
        noteId,
        settings: {
          notifications: updated,
        },
      });
      toast.success('Settings updated');
    } catch (error) {
      toast.error('Failed to update settings');
      setNotificationSettings(notificationSettings);
    }
  };

  const handleRealTimeChange = async (key: keyof typeof realTimeSettings, value: boolean) => {
    const updated = { ...realTimeSettings, [key]: value };
    setRealTimeSettings(updated);

    try {
      await updateNoteSettings.mutateAsync({
        noteId,
        settings: {
          realTime: updated,
        },
      });
      toast.success('Settings updated');
    } catch (error) {
      toast.error('Failed to update settings');
      setRealTimeSettings(realTimeSettings);
    }
  };

  return (
    <div className="space-y-4">
      {/* Info Banner */}
      <div className="flex items-start gap-3 p-3 rounded-lg bg-primary/5 border border-primary/20">
        <Info className="h-5 w-5 text-primary shrink-0 mt-0.5" />
        <div className="text-sm">
          <p className="font-medium text-foreground">Personal Settings</p>
          <p className="text-muted-foreground">
            These settings are saved for your account only. Other collaborators have their own settings.
          </p>
        </div>
      </div>

      {/* Notification Settings */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-primary" />
            <CardTitle className="text-lg">Notifications</CardTitle>
          </div>
          <CardDescription>
            Control what notifications you receive for this note
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="joinLeave">Join/Leave Alerts</Label>
              <p className="text-sm text-muted-foreground">
                Get notified when users join or leave this note
              </p>
            </div>
            <Switch
              id="joinLeave"
              checked={notificationSettings.joinLeave}
              onCheckedChange={(checked) => handleNotificationChange('joinLeave', checked)}
              disabled={updateNoteSettings.isPending}
            />
          </div>
          <Separator />
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="collaboratorChanges">Collaborator Changes</Label>
              <p className="text-sm text-muted-foreground">
                Get notified when collaborators are added or removed
              </p>
            </div>
            <Switch
              id="collaboratorChanges"
              checked={notificationSettings.collaboratorChanges}
              onCheckedChange={(checked) => handleNotificationChange('collaboratorChanges', checked)}
              disabled={updateNoteSettings.isPending}
            />
          </div>
        </CardContent>
      </Card>

      {/* Real-Time Collaboration Settings */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            <CardTitle className="text-lg">Real-Time Display</CardTitle>
          </div>
          <CardDescription>
            Control what you see during collaboration
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="showCursors">Show Cursors</Label>
              <p className="text-sm text-muted-foreground">
                Display other users' cursor positions in the editor
              </p>
            </div>
            <Switch
              id="showCursors"
              checked={realTimeSettings.showCursors}
              onCheckedChange={(checked) => handleRealTimeChange('showCursors', checked)}
              disabled={updateNoteSettings.isPending}
            />
          </div>
          <Separator />
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="showPresence">Show Active Users</Label>
              <p className="text-sm text-muted-foreground">
                Display who is currently viewing this note
              </p>
            </div>
            <Switch
              id="showPresence"
              checked={realTimeSettings.showPresence}
              onCheckedChange={(checked) => handleRealTimeChange('showPresence', checked)}
              disabled={updateNoteSettings.isPending}
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
