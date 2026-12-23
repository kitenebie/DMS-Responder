import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Pressable,
} from 'react-native';
import { IncidentStatus, ReportStatus } from '@/types';
import {
  STATUS_FLOW,
  fetchReportStatus,
  updateReportStatus,
  getCurrentStatus,
} from '@/mockData';
import { getTheme } from '@/utils';
import { Icon } from './Icon';

interface StatusTrackerProps {
  revision?: number;
  incidentId?: string | null;
  onUpdateStatus: (status: IncidentStatus) => void;
  isDarkMode: boolean;
  currentStatus?: IncidentStatus;
}

const formatTime = (timestamp: string | null): string => {
  if (!timestamp) return 'N/A';
  try {
    // Handle both formats: "2026-02-06 00:11:04" and "2026-02-06T00:02:23.000000Z"
    const date = new Date(timestamp.replace(' ', 'T'));
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return 'N/A';
  }
};

// Get timestamp for a status
const getTimestamp = (status: string, reportStatus: ReportStatus | null): string | null => {
  switch (status) {
    case 'Ongoing':
      return reportStatus?.ongoing_at || null;
    case 'Arrived':
      return reportStatus?.arrived_at || null;
    case 'Completed':
      return reportStatus?.completed_at || null;
    case 'Cleared':
      return reportStatus?.cleared_at || null;
    case 'Cancelled':
      return reportStatus?.declined_at || null;
    default:
      return reportStatus?.created_at || null;
  }
};

export const StatusTracker: React.FC<StatusTrackerProps> = React.memo(({
  revision,
  incidentId,
  onUpdateStatus,
  isDarkMode,
}) => {
  const theme = getTheme(isDarkMode);
  const normalizedIncidentId = incidentId ?? undefined;
  const [reportStatus, setReportStatus] = useState<ReportStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<IncidentStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Refresh status from API
  const refreshStatus = async () => {
    try {
      const statusData = await fetchReportStatus(normalizedIncidentId);

      // Validate that Incident.id matches ReportStatus.report_id
      if (statusData && incidentId) {
        const incidentIdNum = parseInt(incidentId, 10);
        if (statusData.report_id !== incidentIdNum) {
          console.error(
            `Status mismatch: Incident.id (${incidentId}) does not match ReportStatus.report_id (${statusData.report_id})`
          );
          setStatusError('Status mismatch: Report does not match current incident');
          setReportStatus(null);
          return;
        }
      }

      setStatusError(null);
      setReportStatus(statusData);
    } catch (error) {
      console.error('Error refreshing status:', error);
      setStatusError('Failed to load status');
    }
  };

  // Handle status update
  const handleUpdateStatus = (status: IncidentStatus) => {
    setPendingStatus(status);
    setConfirmModalVisible(true);
  };

  // Confirm and execute status update
  const confirmStatusUpdate = async () => {
    if (!pendingStatus || updating) return;

    setConfirmModalVisible(false);
    setUpdating(true);
    console.log(`Updating status to: ${pendingStatus}`);

    try {
      const success = await updateReportStatus({
        status: pendingStatus,
        reportId: normalizedIncidentId,
      });
      if (success) {
        console.log('Status updated successfully, calling onUpdateStatus with:', pendingStatus);
        // Notify parent component FIRST
        onUpdateStatus(pendingStatus);
        // Refresh status from API
        await refreshStatus();
      }
    } catch (error) {
      console.error('Error updating status:', error);
    } finally {
      setUpdating(false);
      setPendingStatus(null);
    }
  };

  // Cancel status update
  const cancelStatusUpdate = () => {
    setConfirmModalVisible(false);
    setPendingStatus(null);
  };

  useEffect(() => {
    let isMounted = true;

    const loadStatus = async () => {
      setLoading(true);
      console.log('Loading status...');

      // Add timeout
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error('Request timeout')), 10000);
      });

      try {
        const fetchPromise = fetchReportStatus(normalizedIncidentId);
        const statusData = (await Promise.race([
          fetchPromise,
          timeoutPromise,
        ])) as ReportStatus | null;

        if (isMounted) {
          console.log('Status data received:', statusData);

          // Validate that Incident.id matches ReportStatus.report_id
          if (statusData && incidentId) {
            const incidentIdNum = parseInt(incidentId, 10);
            if (statusData.report_id !== incidentIdNum) {
              console.error(
                `Status mismatch: Incident.id (${incidentId}) does not match ReportStatus.report_id (${statusData.report_id})`
              );
              setStatusError('Status mismatch: Report does not match current incident');
              setReportStatus(null);
              setLoading(false);
              return;
            }
          }

          setStatusError(null);
          setReportStatus(statusData);
          setLoading(false);
        }
      } catch (error: any) {
        console.error('Error loading status:', error.message);
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    loadStatus();

    return () => {
      isMounted = false;
    };
  }, [incidentId, normalizedIncidentId, revision]);

  const currentStatus = getCurrentStatus(reportStatus);
  const currentIndex = STATUS_FLOW.indexOf(currentStatus);

  useEffect(() => {
    if (reportStatus) {
      console.log('Current Status in StatusTracker:', currentStatus);
      onUpdateStatus(currentStatus);
    }
  }, [reportStatus, currentStatus, onUpdateStatus]);

  const visibleStatuses = currentIndex < 0 ? STATUS_FLOW : STATUS_FLOW.slice(0, Math.max(4, currentIndex + 2));

  if (loading) {
    return (
      <View
        style={[styles.container, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.header}>
          <Icon name="clock" size={20} color="#FBBF24" />
          <Text style={[styles.title, { color: theme.text }]}>Status Timeline</Text>
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color="#FBBF24" />
          <Text style={[styles.loadingText, { color: theme.textSecondary }]}>
            Loading status...
          </Text>
        </View>
      </View>
    );
  }

  // Show error if status mismatch
  if (statusError) {
    return (
      <View
        style={[styles.container, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <View style={styles.header}>
          <Icon name="clock" size={20} color="#FBBF24" />
          <Text style={[styles.title, { color: theme.text }]}>Status Timeline</Text>
        </View>
        <View style={styles.errorContainer}>
          <Icon name="alert" size={24} color="#EF4444" />
          <Text style={[styles.errorText, { color: '#EF4444' }]}>{statusError}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={styles.header}>
        <Icon name="clock" size={20} color="#FBBF24" />
        <Text style={[styles.title, { color: theme.text }]}>Status Timeline</Text>
      </View>

      <View>
        {visibleStatuses.map((status, index) => {
          const timestamp = getTimestamp(status, reportStatus);
          const done = index <= currentIndex;
          const next = currentIndex >= 0 && index === currentIndex + 1;
          const dot = done ? '#0EAD64' : next ? theme.primary : theme.border;
          return (
            <TouchableOpacity key={status} accessibilityRole="button"
              disabled={!next || updating || timestamp != null}
              onPress={() => handleUpdateStatus(status as IncidentStatus)}
              style={{ flexDirection: 'row', gap: 14, paddingBottom: 18, minHeight: 62 }}>
              {index < visibleStatuses.length - 1 && <View style={{ position: 'absolute', top: 16, bottom: -6, left: 12, width: 2, backgroundColor: done ? dot : theme.border }} />}
              <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 3, borderColor: dot, backgroundColor: done ? dot : theme.surface, alignItems: 'center', justifyContent: 'center' }}>
                {done && <Icon name="check" size={16} color="white" />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 17 }}>{status}</Text>
                <Text style={{ color: theme.textSecondary }}>{timestamp ? formatTime(timestamp) : next ? 'Next' : done ? 'Completed' : 'Later'}</Text>
              </View>
              {next && <Icon name="chevron-right" color={theme.text} size={21} />}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Confirmation Modal */}
      <Modal
        transparent
        visible={confirmModalVisible}
        animationType="fade"
        statusBarTranslucent
        onRequestClose={cancelStatusUpdate}>
        <View style={[styles.modalOverlay, { padding: 24 }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={cancelStatusUpdate} />
          <View
            style={[
              styles.modalContent,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Confirm status update?</Text>
            <Text style={[styles.modalMessage, { color: theme.textSecondary }]}>
              Do you want to update the status to {pendingStatus}?
            </Text>
            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[
                  styles.modalButton,
                  styles.cancelButton,
                  { backgroundColor: theme.surfaceAlt },
                ]}
                onPress={cancelStatusUpdate}>
                <Text style={[styles.cancelButtonText, { color: theme.text }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, styles.confirmButton, { backgroundColor: theme.primary }]}
                onPress={confirmStatusUpdate}>
                <Text style={styles.confirmButtonText}>Confirm</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
  },
  loadingContainer: {
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    color: '#64748B',
    fontSize: 14,
  },
  errorContainer: {
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  errorText: {
    color: '#DC2626',
    fontSize: 14,
    textAlign: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 24,
  },
  title: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: 'bold',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 24,
    width: '100%',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  modalTitle: {
    color: '#0F172A',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 16,
    textAlign: 'center',
  },
  modalMessage: {
    color: '#64748B',
    fontSize: 14,
    marginBottom: 24,
    textAlign: 'center',
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  modalButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  cancelButton: {
    backgroundColor: '#F1F5F9',
  },
  confirmButton: {
    backgroundColor: '#3B82F6',
  },
  cancelButtonText: {
    color: '#0F172A',
    fontWeight: '600',
  },
  confirmButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});
