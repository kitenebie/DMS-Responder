import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, Image, TextInput, ActivityIndicator, ScrollView, Vibration } from 'react-native';
import { useAudioPlayer } from 'expo-audio';
import { Incident } from '@/types';
import { formatTime } from '@/utils';
import { getTheme } from '../src/utils';
import { Icon } from './Icon';
import { acceptIncident, declineIncident } from '@/mockData';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface IncomingModalProps {
  visible: boolean;
  incident: Incident;
  isDarkMode: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}

export const IncomingModal: React.FC<IncomingModalProps> = ({
  visible,
  incident,
  isDarkMode,
  onAccept,
  onDismiss,
}) => {
  const [showDeclineOptions, setShowDeclineOptions] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [showFullImage, setShowFullImage] = useState(false);
  const player = useAudioPlayer(require('../assets/alert.mp3'));
  const theme = getTheme(isDarkMode);
  const shown = React.useRef<{ id: string; at: number } | null>(null);

  useEffect(() => {
    if (visible) {
      player.loop = true;
      player.play();
    } else {
      try { player.pause(); player.seekTo(0); } catch {}
    }
    return () => {
      try { player.pause(); } catch {}
    };
  }, [visible]);

  useEffect(() => {
    if (visible) {
      // Vibrate continuously (wait 500ms, vibrate 1000ms, repeat)
      const pattern = [500, 1000];
      Vibration.vibrate(pattern, true);
    } else {
      Vibration.cancel();
    }
    return () => {
      Vibration.cancel();
    };
  }, [visible]);

  const stopAlert = () => {
    try { player.pause(); player.seekTo(0); } catch {}
  };

  const getStoredUserId = async (): Promise<string> => {
    try {
      const userData = await AsyncStorage.getItem('user');
      if (userData) {
        const parsedUser = JSON.parse(userData);
        return parsedUser.user?.id || '';
      }
      return '';
    } catch (error) {
      console.error('Error getting user data:', error);
      return '';
    }
  };

  const handleAccept = async () => {
    if (isLoading) return;
    const delay = shown.current?.id === String(incident.id) ? Math.round(performance.now() - shown.current.at) : undefined;
    setIsLoading(true);
    setError('');

    try {
      const userId = await getStoredUserId();
      if (!userId) {
        setError('Unable to get user ID');
        setIsLoading(false);
        return;
      }

      const success = await acceptIncident(userId, incident.id ?? '', delay);
      if (success) {
        stopAlert();
        setIsLoading(false);
        onAccept();
      } else {
        setError('Failed to accept incident');
        setIsLoading(false);
      }
    } catch {
      setError('Error accepting incident');
      setIsLoading(false);
    }
  };

  const handleDecline = async () => {
    if (!declineReason.trim()) {
      setError('Please enter a decline reason');
      return;
    }

    if (isLoading) return;
    setIsLoading(true);
    setError('');

    try {
      const userId = await getStoredUserId();
      if (!userId) {
        setError('Unable to get user ID');
        setIsLoading(false);
        return;
      }

      const success = await declineIncident(userId, incident.id ?? '', declineReason.trim());
      if (success) {
        stopAlert();
        setIsLoading(false);
        onDismiss();
      } else {
        setError('Failed to decline incident');
        setIsLoading(false);
      }
    } catch {
      setError('Error declining incident');
      setIsLoading(false);
    }
  };

  const handleDismiss = () => {
    if (!isLoading) {
      setShowDeclineOptions(false);
      setDeclineReason('');
      setError('');
      onDismiss();
    }
  };

  return (
    <>
    <Modal key={incident.id} transparent visible={visible} animationType="fade" statusBarTranslucent onShow={() => {
      if (shown.current?.id !== String(incident.id)) shown.current = { id: String(incident.id), at: performance.now() };
    }}>
      <View style={styles.overlay}>
        <View style={[styles.modal, { backgroundColor: theme.surface }]}>
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginTop: 16, backgroundColor: theme.textSecondary }} />
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerIconContainer}>
              <Icon name={incident.icon || 'warning'} size={24} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.headerTitle, { color: isDarkMode ? "#FF8383" : "#BD2020" }]}>{showDeclineOptions ? 'Decline assignment?' : 'New assignment'}</Text>
              <Text style={[styles.headerSubtitle, { color: theme.textSecondary }]}>#{incident.id} · {incident.priority} · {incident.timeReported ? formatTime(incident.timeReported) : 'N/A'}</Text>
            </View>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            <Text style={{ fontSize: 24, fontWeight: '800', color: theme.text }}>{incident.type}</Text>
            <View style={styles.infoCardHeader}>
              <Icon name="location" size={18} color="#EF4444" />
              <Text style={[styles.infoValue, { color: theme.text, flex: 1 }]}>{incident.location}</Text>
            </View>
          {/* Report Attachment */}
          {incident.report_attachment && (
            <View style={[styles.infoCard, { backgroundColor: theme.surfaceAlt }]}>
              <View style={styles.infoCardHeader}>
                <Icon name="image" size={16} color="#60A5FA" />
                <Text style={[styles.infoLabel, { color: theme.textSecondary }]}>Attachment</Text>
              </View>
              <TouchableOpacity onPress={() => setShowFullImage(true)}>
                <Image
                  source={{ uri: incident.report_attachment }}
                  style={styles.attachmentImage}
                  resizeMode="cover"
                />
              </TouchableOpacity>
            </View>
          )}

          {/* Content */}
            {/* Description */}
            <View style={[styles.infoCard, { backgroundColor: theme.surfaceAlt }]}>
              <View style={styles.infoCardHeader}>
                <Icon name="info" size={16} color="#C084FC" />
                <Text style={[styles.infoLabel, { color: theme.textSecondary }]}>Description</Text>
              </View>
              <Text style={[styles.descriptionText, { color: theme.text }]}>{incident.description}</Text>
            </View>

            {/* Error Message */}
            {error ? (
              <View style={styles.errorContainer}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            {/* Decline Reason Input */}
            {showDeclineOptions && (
              <View style={styles.declineContainer}>
                <Text style={[styles.declineLabel, { color: theme.textSecondary }]}>Reason for declining</Text>
                <TextInput
                  style={[styles.declineInput, { backgroundColor: theme.surfaceAlt, color: theme.text }]}
                  placeholder="Enter decline reason..."
                  placeholderTextColor="#9CA3AF"
                  value={declineReason}
                  onChangeText={setDeclineReason}
                  multiline
                  numberOfLines={3}
                  editable={!isLoading}
                />
              </View>
            )}
          </ScrollView>

          {/* Actions */}
          <View style={[styles.actions, !showDeclineOptions && { flexDirection: 'column-reverse' }]}>
            {showDeclineOptions ? (
              <>
                <TouchableOpacity
                  onPress={() => setShowDeclineOptions(false)}
                  style={[styles.cancelButton, { backgroundColor: theme.surfaceAlt }]}
                  disabled={isLoading}>
                  <Text style={[styles.cancelButtonText, { color: theme.text }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleDecline}
                  style={[styles.declineButton, isLoading && styles.buttonDisabled]}
                  disabled={isLoading}>
                  {isLoading ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Text style={styles.declineButtonText}>Confirm Decline</Text>
                    </>
                  )}
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  onPress={() => setShowDeclineOptions(true)}
                  style={[styles.declineOptionButton, { flex: 0, minHeight: 48, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }, isLoading && styles.buttonDisabled]}
                  disabled={isLoading}>
                  <Text style={[styles.declineOptionButtonText, { color: theme.text }]}>Decline</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleAccept}
                  style={[styles.acceptButton, { flex: 0, minHeight: 50, backgroundColor: theme.primary }, isLoading && styles.buttonDisabled]}
                  disabled={isLoading}>
                  {isLoading ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Text style={styles.acceptButtonText}>Accept assignment</Text>
                    </>
                  )}
                </TouchableOpacity>
              </>
            )}
          </View>
          </View>
      </View>
    </Modal>

    {/* Full Image Modal */}
    <Modal transparent visible={showFullImage} animationType="fade" onRequestClose={() => setShowFullImage(false)}>
      <TouchableOpacity
        style={styles.fullImageOverlay}
        onPress={() => setShowFullImage(false)}
        activeOpacity={1}
      >
        <Image
          source={{ uri: incident.report_attachment || undefined }}
          style={styles.fullImage}
          resizeMode="contain"
        />
      </TouchableOpacity>
    </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 10, 24, 0.42)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  modal: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '90%',
    width: '100%',
    maxWidth: 560,
    overflow: 'hidden',
  },
  header: {
    paddingVertical: 16,
    paddingHorizontal: 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: 'bold',
  },
  headerSubtitle: {
    color: '#FECACA',
    fontSize: 13,
    marginTop: 2,
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    gap: 12,
  },
  infoCard: {
    backgroundColor: '#334155',
    borderRadius: 8,
    padding: 12,
    gap: 6,
  },
  infoCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  infoLabel: {
    color: '#9CA3AF',
    fontSize: 12,
  },
  infoValue: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  infoValueSmall: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  descriptionText: {
    color: '#fff',
    fontSize: 13,
    lineHeight: 20,
  },
  attachmentImage: {
    width: '100%',
    height: 200,
    marginTop: 8,
  },
  errorContainer: {
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
  },
  declineContainer: {
    marginTop: 8,
  },
  declineLabel: {
    color: '#9CA3AF',
    fontSize: 12,
    marginBottom: 8,
  },
  declineInput: {
    backgroundColor: '#334155',
    borderRadius: 8,
    padding: 12,
    color: '#fff',
    fontSize: 14,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 28,
  },
  dismissButton: {
    flex: 1,
    backgroundColor: '#475569',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  dismissButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  declineOptionButton: {
    flex: 1,
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  declineOptionButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  acceptButton: {
    flex: 1,
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  acceptButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  cancelButton: {
    flex: 1,
    backgroundColor: '#475569',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  cancelButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  declineButton: {
    flex: 1,
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  declineButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  fullImageOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.9)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullImage: {
    width: '100%',
    height: '100%',
  },
});
