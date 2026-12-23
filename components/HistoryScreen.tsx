import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  StatusBar,
  ScrollView,
  Image,
  FlatList,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HistoryFilter, HistoricalIncident } from '@/types';
import { formatDate, formatTime, getTheme } from '@/utils';
import {
  fetchHistoricalIncidents,
  STATUS_FLOW,
  HISTORY_PAGE_SIZE,
} from '@/mockData';
import { Icon } from './Icon';

interface HistoryScreenProps {
  revision: number;
  onBack: () => void;
  onOpenChat: (incidentId: string) => Promise<void> | void;
  isDarkMode: boolean;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  revision,
  onBack,
  onOpenChat,
  isDarkMode,
}) => {
  const [searchText, setSearchText] = useState('');
  const [picker, setPicker] = useState<keyof HistoryFilter | null>(null);
  const [filter, setFilter] = useState<HistoryFilter>({ type: 'all', status: 'all' });
  const [incidents, setIncidents] = useState<HistoricalIncident[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [totalCount, setTotalCount] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const theme = getTheme(isDarkMode);
  const loadingRef = useRef(loading);
  const loadingMoreRef = useRef(loadingMore);
  const hasMoreRef = useRef(hasMore);
  const nextOffsetRef = useRef(nextOffset);
  const filteredCountRef = useRef(0);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  useEffect(() => {
    loadingMoreRef.current = loadingMore;
  }, [loadingMore]);

  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);

  useEffect(() => {
    nextOffsetRef.current = nextOffset;
  }, [nextOffset]);

  const withTimeout = useCallback(async (offset: number) => {
    return Promise.race([
      fetchHistoricalIncidents({ limit: HISTORY_PAGE_SIZE, offset }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('History request timed out')), 12000)
      ),
    ]);
  }, []);

  const loadInitialHistory = useCallback(async () => {
    loadingRef.current = true;
    setLoading(true);
    setLoadError(null);
    try {
      const page = await withTimeout(0);
      setIncidents(page.items);
      setTotalCount(page.total);
      setHasMore(page.hasMore);
      setNextOffset(page.nextOffset);
    } catch {
      setIncidents([]);
      setTotalCount(0);
      setHasMore(false);
      setNextOffset(null);
      setLoadError('Failed to load history. Please try again.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [withTimeout]);

  const loadMoreHistory = useCallback(async () => {
    if (
      loadingRef.current ||
      loadingMoreRef.current ||
      !hasMoreRef.current ||
      nextOffsetRef.current === null
    ) {
      return;
    }

    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const offset = nextOffsetRef.current;
      if (offset === null) {
        return;
      }
      const page = await withTimeout(offset);
      setIncidents((prev) => {
        const existing = new Set(prev.map((item) => item.id));
        const merged = [...prev];
        page.items.forEach((item) => {
          if (!existing.has(item.id)) {
            merged.push(item);
          }
        });
        return merged;
      });
      setTotalCount(page.total);
      setHasMore(page.hasMore);
      setNextOffset(page.nextOffset);
    } catch {
      setLoadError('Failed to load more history.');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [withTimeout]);

  useEffect(() => {
    void loadInitialHistory();
  }, [loadInitialHistory, revision]);

  const incidentTypes = useMemo(() => {
    return [...new Set(incidents.map((incident) => incident.type))];
  }, [incidents]);

  const filteredIncidents = useMemo(() => {
    let result = incidents;

    if (searchText) {
      const search = searchText.toLowerCase();
      result = result.filter(
        (incident) =>
          String(incident.id).toLowerCase().includes(search) ||
          incident.type.toLowerCase().includes(search) ||
          incident.location.toLowerCase().includes(search) ||
          (incident.description ?? '').toLowerCase().includes(search)
      );
    }

    if (filter.type !== 'all') {
      result = result.filter((incident) => incident.type === filter.type);
    }

    if (filter.status !== 'all') {
      result = result.filter((incident) => incident.status === filter.status);
    }

    return result;
  }, [searchText, filter, incidents]);

  useEffect(() => {
    filteredCountRef.current = filteredIncidents.length;
  }, [filteredIncidents.length]);

  const loadMoreHistoryRef = useRef<() => void>(() => {});
  useEffect(() => {
    loadMoreHistoryRef.current = () => {
      void loadMoreHistory();
    };
  }, [loadMoreHistory]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: { index: number | null }[] }) => {
      if (filteredCountRef.current === 0) {
        return;
      }

      const lastVisibleIndex = viewableItems.reduce((max, viewableItem) => {
        if (typeof viewableItem.index !== 'number') {
          return max;
        }
        return Math.max(max, viewableItem.index);
      }, -1);

      if (lastVisibleIndex >= filteredCountRef.current - 1) {
        loadMoreHistoryRef.current();
      }
    }
  ).current;

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 60,
  }).current;

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const renderIncident = ({ item: incident, index }: { item: HistoricalIncident; index: number }) => {
    const day = formatDate(incident.timeReported);
    const first = index === 0 || day !== formatDate(filteredIncidents[index - 1].timeReported);
    const expanded = expandedIds.includes(String(incident.id));
    const done = ['Completed', 'Cleared'].includes(incident.status);
    const badge = done ? '#08774D' : ['Pending', 'Ongoing', 'Arrived'].includes(incident.status) ? '#1654C4' : '#B4233A';
    return (
      <View>
        {first && <Text style={{ color: theme.textSecondary, fontSize: 15, fontWeight: '700', marginBottom: 10 }}>
          {day === formatDate(today.toISOString()) ? 'Today' : day === formatDate(yesterday.toISOString()) ? 'Yesterday' : day}
        </Text>}
        <View style={[styles.incidentCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => toggleExpanded(String(incident.id))}
            style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <Icon name={incident.type === 'SOS' ? 'warning' : 'document'} size={22} color={incident.type === 'SOS' ? '#F04454' : theme.text} />
            <View style={{ flex: 1, gap: 5 }}>
              <Text numberOfLines={expanded ? undefined : 2} style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>{incident.type}</Text>
              <Text style={{ color: theme.textSecondary }} numberOfLines={expanded ? undefined : 1}>{incident.location}</Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{formatTime(incident.timeReported)} · #{incident.id}</Text>
            </View>
            <View style={[styles.statusBadge, { backgroundColor: badge }]}>
              <Text style={styles.statusText}>{incident.status}</Text>
            </View>
            <Icon name="chevron-right" size={17} color={theme.textSecondary} />
          </TouchableOpacity>
          {expanded && (
            <View style={[styles.expandedSection, { borderTopColor: theme.border }]}>
              {!!incident.description && <Text style={[styles.expandedValue, { color: theme.text }]}>{incident.description}</Text>}
              <TouchableOpacity onPress={() => void onOpenChat(String(incident.id))}
                style={{ borderRadius: 12, padding: 13, backgroundColor: theme.primary, marginVertical: 12 }}>
                <Text style={{ textAlign: 'center', color: 'white', fontWeight: '700' }}>View chat</Text>
              </TouchableOpacity>
          <Text style={[styles.expandedLabel, { color: theme.textSecondary }]}>
            Time Completed
          </Text>
          <Text style={[styles.expandedValue, { color: theme.text }]}>
            {incident.time_completed
              ? `${formatDate(incident.time_completed)} at ${formatTime(incident.time_completed)}`
              : 'Not completed'}
          </Text>

          <Text style={[styles.expandedLabel, { color: theme.textSecondary }]}>
            Action Taken
          </Text>
          <Text style={[styles.expandedValue, { color: theme.text }]}>
            {incident.actions_taken || 'None'}
          </Text>
          <Text style={[styles.expandedLabel, { color: theme.textSecondary }]}>
            Additional Notes
          </Text>
          <Text style={[styles.expandedValue, { color: theme.text }]}>
            {incident.additional_notes || 'None'}
          </Text>

          <Text style={[styles.expandedLabel, { color: theme.textSecondary }]}>Photo</Text>
          {incident.photo_path ? (
            <Image
              source={{ uri: incident.photo_path }}
              style={styles.photoPreview}
              resizeMode="cover"
            />
          ) : (
            <Text style={[styles.expandedValue, { color: theme.text }]}>None</Text>
          )}
            </View>
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.background }]}
      edges={['top', 'bottom']}>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={theme.background}
      />
      <View
        style={[
          styles.header,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}>
        <TouchableOpacity
          onPress={onBack}
          hitSlop={8}
          style={[styles.backButton, { backgroundColor: theme.surfaceAlt }]}>
          <Icon name="chevron-left" size={24} color={theme.text} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <View style={[styles.avatar, { backgroundColor: theme.primary }]}>
            <Icon name="history" size={22} color="#fff" />
          </View>
          <View>
            <Text style={[styles.headerTitle, { color: theme.text }]}>Incident History</Text>
            <Text style={[styles.headerSubtitle, { color: theme.textSecondary }]}>
              {filteredIncidents.length}
              {totalCount > 0 ? ` of ${totalCount}` : ''} records
            </Text>
          </View>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      <View
        style={[
          styles.filterSection,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}>
        <View style={[styles.searchContainer, { backgroundColor: theme.surfaceAlt }]}>
          <Icon name="search" size={20} color={theme.textSecondary} />
          <TextInput
            style={[styles.searchInput, { color: theme.text }]}
            placeholder="Search incidents..."
            placeholderTextColor={theme.textSecondary}
            value={searchText}
            onChangeText={setSearchText}
          />
        </View>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          {(['type', 'status'] as const).map(key => (
            <TouchableOpacity key={key} accessibilityRole="button" accessibilityState={{ expanded: picker === key }}
              onPress={() => setPicker(picker === key ? null : key)}
              style={{ padding: 12, borderRadius: 12, flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: theme.surfaceAlt }}>
              <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontWeight: '700' }}>
                {filter[key] === 'all' ? key === 'type' ? 'Type' : 'Status' : filter[key]}
              </Text>
              <Icon name="chevron-right" size={16} color={theme.text} />
            </TouchableOpacity>
          ))}
        </View>
        {picker && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pickerContainer}>
            {['all', ...(picker === 'type' ? incidentTypes : Array.from(new Set([...STATUS_FLOW, ...incidents.map(i => i.status)])))].map(value => (
              <TouchableOpacity key={value} onPress={() => { setFilter({ ...filter, [picker]: value }); setPicker(null); }}
                style={[styles.pickerItem, { backgroundColor: filter[picker] === value ? theme.primary : theme.surfaceAlt }]}>
                <Text style={{ color: filter[picker] === value ? 'white' : theme.text }}>{value === 'all' ? 'All' : value}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </View>

      <FlatList
        initialNumToRender={7}
        windowSize={5}
        data={filteredIncidents}
        keyExtractor={(item) => item.id}
        renderItem={renderIncident}
        style={[styles.listContainer, { backgroundColor: theme.background }]}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        ListEmptyComponent={
          loading ? (
            <View style={styles.emptyState}>
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Loading history...
              </Text>
            </View>
          ) : loadError ? (
            <View style={styles.emptyState}>
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>{loadError}</Text>
            </View>
          ) : (
            <View style={styles.emptyState}>
              <Icon name="document" size={48} color={theme.textSecondary} />
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                No incidents found
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.footerLoader}>
              <ActivityIndicator size="small" color={theme.primary} />
              <Text style={[styles.footerText, { color: theme.textSecondary }]}>
                Loading more...
              </Text>
            </View>
          ) : null
        }
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
  },
  headerCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#3B82F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 17,
    fontWeight: 'bold',
  },
  headerSubtitle: {
    color: '#64748B',
    fontSize: 12,
  },
  headerSpacer: {
    width: 44,
  },
  filterSection: {
    padding: 16,
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    color: '#0F172A',
    fontSize: 15,
  },
  filterRow: {
    marginTop: 4,
  },
  filterWrapper: {
    gap: 8,
  },
  filterLabel: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '600',
  },
  pickerContainer: {
    flexDirection: 'row',
    gap: 8,
  },
  pickerItem: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
  },
  pickerItemActive: {
    backgroundColor: '#3B82F6',
  },
  pickerText: {
    color: '#64748B',
    fontSize: 13,
  },
  pickerTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  listContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  listContent: {
    padding: 16,
    gap: 12,
  },
  footerLoader: {
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  footerText: {
    fontSize: 12,
    color: '#94A3B8',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    gap: 16,
  },
  emptyText: {
    color: '#94A3B8',
    fontSize: 16,
  },
  incidentCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  incidentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  incidentHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  incidentId: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '600',
  },
  incidentType: {
    color: '#64748B',
    fontSize: 13,
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  chatButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  incidentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  incidentLocation: {
    color: '#475569',
    fontSize: 14,
    flex: 1,
  },
  incidentTime: {
    color: '#94A3B8',
    fontSize: 12,
    marginBottom: 8,
  },
  incidentDescription: {
    color: '#64748B',
    fontSize: 13,
    lineHeight: 18,
  },
  expandButton: {
    marginTop: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandButtonText: {
    fontSize: 12,
    fontWeight: '600',
  },
  expandedSection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 6,
  },
  expandedLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  expandedValue: {
    fontSize: 12,
    marginBottom: 6,
  },
  photoPreview: {
    width: '100%',
    height: 160,
    borderRadius: 8,
  },
});
