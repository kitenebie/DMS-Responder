import React, { useState, useCallback } from 'react';
import {
  Image,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  StatusBar,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Icon } from './Icon';
import { getTheme } from '../src/utils';

export const MARKER_OPTIONS = [
  { key: 'car', label: 'Car', image: require('../assets/markers/car.png') },
  { key: 'ambulance', label: 'Ambulance', image: require('../assets/markers/ambulance.png') },
  { key: 'fireTruck', label: 'Fire Truck', image: require('../assets/markers/fireTruck.png') },
  { key: 'man', label: 'On Foot', image: require('../assets/markers/man.png') },
  { key: 'policeCar', label: 'Police Car', image: require('../assets/markers/policeCar.png') },
  { key: 'policeMotor', label: 'Police Motor', image: require('../assets/markers/policeMotor.png') },
  { key: 'ThreeWheeler', label: 'Three Wheeler', image: require('../assets/markers/threeWheeler.png') },
] as const;

export const getMarkerImage = (key?: string | null): number | undefined =>
  MARKER_OPTIONS.find(marker => marker.key === key)?.image;

export type MarkerKey = (typeof MARKER_OPTIONS)[number]['key'];

export const ASYNC_STORAGE_MARKER_KEY = 'selectedMarkerKey';

interface Props {
  isDarkMode: boolean;
  onSave: (markerKey: MarkerKey) => void;
  initialMarker?: string | null;
  showBackButton?: boolean;
  onBack?: () => void;
}

export const MarkerSelectScreen: React.FC<Props> = ({
  isDarkMode,
  onSave,
  initialMarker,
  showBackButton = false,
  onBack,
}) => {
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<MarkerKey | null>(
    MARKER_OPTIONS.find(marker => marker.key === initialMarker)?.key ?? null
  );
  const [saving, setSaving] = useState(false);

  const baseTheme = getTheme(isDarkMode);
  const theme = {
    ...baseTheme,
    bg: baseTheme.background,
    accent: isDarkMode ? '#38D9FF' : baseTheme.primary,
    accentLight: isDarkMode ? 'rgba(37,99,235,0.18)' : 'rgba(37,99,235,0.10)',
  };

  const handleSave = useCallback(async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await AsyncStorage.setItem(ASYNC_STORAGE_MARKER_KEY, selected);
      onSave(selected);
    } finally {
      setSaving(false);
    }
  }, [selected, onSave]);

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]}>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={theme.bg}
      />

      {/* Header */}
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        {showBackButton && onBack ? (
          <TouchableOpacity style={styles.backBtn} onPress={onBack}>
          <Icon name="chevron-left" size={22} color={theme.text} />
          </TouchableOpacity>
        ) : (
          <View style={styles.backBtn} />
        )}
        <View style={styles.headerCenter}>
          <Text style={[styles.headerTitle, { color: theme.text }]}>Choose marker</Text>
          <Text style={[styles.headerSub, { color: theme.textSecondary }]}>
            Select your response mode
          </Text>
        </View>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>

        {/* Grid */}
        <View style={styles.grid}>
          {MARKER_OPTIONS.map((marker) => {
            const isSelected = selected === marker.key;
            return (
              <TouchableOpacity
                key={marker.key}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                activeOpacity={0.8}
                onPress={() => setSelected(marker.key)}
                style={[
                  styles.card,
                  {
                    width: '100%',
                    backgroundColor: isSelected ? theme.accentLight : theme.surface,
                    borderColor: isSelected ? theme.accent : theme.border,
                  },
                ]}>
                <View style={[
                  styles.imageContainer,
                  { backgroundColor: isSelected ? theme.accentLight : theme.surfaceAlt },
                ]}>
                  <Image source={marker.image} resizeMode="contain" style={{ width: 32, height: 32 }} />
                </View>

                <Text style={[
                  styles.cardLabel,
                  {
                    color: isSelected ? theme.accent : theme.text,
                    fontWeight: isSelected ? '800' : '600',
                  },
                ]}>
                  {marker.label}
                </Text>

                {isSelected && (
                  <View style={[styles.selectedBadge, { backgroundColor: theme.accent }]}>
                    <MaterialCommunityIcons name="check" size={16} color="#fff" />
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>

      {/* Save button */}
      <View
        style={[
          styles.footer,
          {
            backgroundColor: theme.bg,
            borderTopColor: theme.border,
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}>
        <TouchableOpacity
          style={[styles.saveBtn, { backgroundColor: theme.primary }, (saving || !selected) && styles.saveBtnDisabled]}
          onPress={handleSave}
          activeOpacity={0.85}
          disabled={saving || !selected}>
          <Text style={styles.saveBtnText}>
            {saving ? 'Saving...' : 'Save selection'}
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    marginTop: 12,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'flex-start',
  },
  headerTitle: {
    fontSize: 25,
    fontWeight: '800',
  },
  headerSub: {
    fontSize: 14,
    marginTop: 2,
  },
  backBtn: {
    width: 40,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 22,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    gap: 16,
    paddingBottom: 24,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  card: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    alignItems: 'center',
    gap: 10,
  },
  selectedBadge: {
    marginLeft: 'auto',
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageContainer: {
    width: 36,
    height: 36,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardLabel: {
    fontSize: 16,
    textAlign: 'center',
  },
  footer: {
    padding: 16,
    borderTopWidth: 1,
  },
  saveBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    shadowColor: '#2563EB',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  saveBtnDisabled: {
    opacity: 0.6,
  },
  saveBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
});
