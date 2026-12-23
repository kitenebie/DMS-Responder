import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Incident } from '@/types';
import { formatTime, getTheme } from '@/utils';
import { DEFAULT_CONFIG } from '@/mockData';
import { Icon } from './Icon';

interface IncidentDetailsProps {
  incident: Incident;
  responderName?: string;
  isDarkMode: boolean;
}

export const IncidentDetails: React.FC<IncidentDetailsProps> = React.memo(({
  incident,
  responderName = DEFAULT_CONFIG.responder_name,
  isDarkMode,
}) => {
  const theme = getTheme(isDarkMode);
  return (
    <View style={[styles.container, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={{ fontSize: 21, fontWeight: '800', color: theme.text }}>Incident details</Text>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', marginVertical: 14 }}>
        <Icon name={incident.icon || 'warning'} size={29} color={theme.text} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: theme.textSecondary }}>#{incident.id}</Text>
          <Text style={{ color: theme.text, fontSize: 19, fontWeight: '800' }}>{incident.type}</Text>
        </View>
      </View>
      {([
        ['location', 'Location', incident.location],
        ['clock', 'Reported', incident.timeReported ? formatTime(incident.timeReported) : 'N/A'],
        ['document', 'Note', incident.description],
      ] as const).map(([icon, label, value]) => value ? (
        <View key={label} style={{ flexDirection: 'row', gap: 8, paddingVertical: 13, borderTopWidth: 1, borderColor: theme.border }}>
          <Icon name={icon} color={theme.textSecondary} size={18} />
          <Text style={{ width: 77, color: theme.textSecondary }}>{label}</Text>
          <Text style={{ flex: 1, color: theme.text, fontWeight: '600' }}>{value}</Text>
        </View>
      ) : null)}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#334155',
  },
});
