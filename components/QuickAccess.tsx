import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Icon } from './Icon';
import { getTheme } from '@/utils';

interface QuickAccessProps {
  onOpenChat: () => void;
  onOpenHistory: () => void;
  hasUnread?: boolean;
  hasChatPeerTyping?: boolean;
  onOpenStatus: () => void;
  isDarkMode: boolean;
}

export const QuickAccess: React.FC<QuickAccessProps> = React.memo(({
  onOpenChat,
  onOpenHistory,
  hasUnread = false,
  hasChatPeerTyping = false,
  onOpenStatus,
  isDarkMode,
}) => {
  const theme = getTheme(isDarkMode);

  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: theme.text, fontSize: 19, fontWeight: '800' }}>Quick actions</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {([
          [hasChatPeerTyping ? 'Typing…' : hasUnread ? 'Chat • New' : 'Chat', 'chat', onOpenChat],
          ['Status', 'layers', onOpenStatus],
          ['History', 'history', onOpenHistory],
        ] as const).map(([label, icon, press]) => (
          <TouchableOpacity key={icon} onPress={press} accessibilityRole="button"
            style={{ flex: 1, alignItems: 'center', paddingVertical: 16, borderRadius: 14, gap: 6, backgroundColor: theme.surfaceAlt }}>
            <Icon name={icon} size={24} color={theme.text} />
            <Text style={{ color: theme.text, fontWeight: '700' }}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
});
