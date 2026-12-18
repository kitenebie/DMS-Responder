import 'react-native-gesture-handler';
import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StatusBar,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Alert,
  Image,
  useWindowDimensions,
  Platform,
  AppState as RNAppState,
  Linking,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { ThemeProvider } from './components/ThemeContext';
import { LoginForm } from './components/LoginForm';
import { Map, type MapProvider } from './components/Map';
import { FullscreenMapScreen } from './components/FullscreenMapScreen';
import { IncomingModal } from './components/IncomingModal';
import { IncidentDetails } from './components/IncidentDetails';
import { StatusTracker } from './components/StatusTracker';
import { ChatScreen } from './components/ChatScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { ActionBar } from './components/ActionBar';
import { QuickAccess } from './components/QuickAccess';
import { Icon } from './components/Icon';
import { navigationRef, navigate } from './components/lib/NavigationService';
import { getCredentials, login, logout, refreshLogin } from './components/lib/auth';
import { api, stopLocationUpdates } from './components/lib/axios';
import { locationService, type LocationCoords } from './components/services/locationService';
import {
  MarkerSelectScreen,
  ASYNC_STORAGE_MARKER_KEY,
  type MarkerKey,
} from './components/MarkerSelectScreen';
import {
  fetchIncomingIncident,
  fetchChatMessages,
  addChatMessage,
  DEFAULT_CONFIG,
  STATUS_COLORS,
  updateReportStatus,
  fetchReportStatus,
  getCurrentStatus,
  getResponderChatPeerTyping,
  setResponderChatTyping,
} from './src/mockData';
import { AppState as ResponderAppState, IncidentStatus, Incident, ChatMessage } from './src/types';
import { RootStackParamList } from './src/navigation/types';
import { getTheme } from './src/utils';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Background from 'Background';
import * as Location from 'expo-location';
import {
  startOverlayLocationService,
  stopOverlayLocationService,
  setOverlayBubbleVisible,
} from './components/services/OverlayLocationService';
import type { FirebaseMessagingTypes } from '@react-native-firebase/messaging';
import FirebaseNotificationService from './services/FirebaseNotificationService';

const Stack = createNativeStackNavigator<RootStackParamList>();

type ResponderChatParticipant = 'citizen' | 'dispatcher';

type ResponderChatTypingSession = {
  reportId: number;
  peerId: number;
  conversationTarget: ResponderChatParticipant;
  lastPingAt: number;
};

const EMPTY_CHAT_PEER_TYPING: Record<ResponderChatParticipant, boolean> = {
  citizen: false,
  dispatcher: false,
};

const AppContent = () => {
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const scrollViewRef = useRef<ScrollView>(null);
  const statusTrackerYRef = useRef(0);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(true);
  const theme = getTheme(isDarkMode);
  const [isAutoLoggingIn, setIsAutoLoggingIn] = useState(true);
  const [userName, setUserName] = useState(DEFAULT_CONFIG.responder_name);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [isNavigationReady, setIsNavigationReady] = useState(false);
  const [chatScreenMode, setChatScreenMode] = useState<'live' | 'history'>('live');
  const [historyChatMessages, setHistoryChatMessages] = useState<ChatMessage[]>([]);
  const [historyChatTitle, setHistoryChatTitle] = useState('Incident Chat');
  const [currentRoute, setCurrentRoute] = useState<string | undefined>('Home');
  const [selectedMarkerKey, setSelectedMarkerKey] = useState<string | null>(null);
  const [chatPeerTypingByTab, setChatPeerTypingByTab] = useState<Record<ResponderChatParticipant, boolean>>(
    EMPTY_CHAT_PEER_TYPING
  );

  const [state, setState] = useState<ResponderAppState>({
    showIncomingModal: false,
    activeIncident: null,
    currentStatus: 'Active',
    isMapFullscreen: false,
    showChat: false,
    showHistory: false,
    isDarkMode: isDarkMode,
    chatMessages: [],
    activeChatTab: 'citizen',
    newMessage: '',
    historySearch: '',
    historyFilter: { type: 'all', status: 'all' },
    reportForm: {
      actionsTaken: '',
      timeArrived: '',
      timeCompleted: '',
      additionalNotes: '',
    },
  });
  const activeChatTypingTarget: ResponderChatParticipant =
    state.activeChatTab === 'dispatcher' ? 'dispatcher' : 'citizen';
  const chatPeerIsTyping = chatPeerTypingByTab[activeChatTypingTarget];
  const chatButtonHasPeerTyping = chatPeerTypingByTab.citizen || chatPeerTypingByTab.dispatcher;

  const [incomingIncident, setIncomingIncident] = useState<Incident | null>(null);
  const [isMapInteracting, setIsMapInteracting] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [trackerCurrentStatus, setTrackerCurrentStatus] = useState<IncidentStatus>('Active');
  const [isLocationSynced, setIsLocationSynced] = useState(false);

  // Graceful fallback: If location doesn't sync within 6 seconds, proceed anyway
  useEffect(() => {
    if (isLoggedIn && !isLocationSynced) {
      const timer = setTimeout(() => {
        console.warn('[Location] Sync timeout reached. Proceeding to app.');
        setIsLocationSynced(true);
      }, 6000);
      return () => clearTimeout(timer);
    }
  }, [isLoggedIn, isLocationSynced]);
  const overlayPermissionPromptShownRef = useRef(false);
  const locationPermissionPromptShownRef = useRef(false);
  const stateRef = useRef(state);
  const chatScreenModeRef = useRef(chatScreenMode);
  const responderTypingSessionRef = useRef<ResponderChatTypingSession | null>(null);
  const incidentFetchInFlightRef = useRef(false);
  const dismissedIncomingIncidentIdRef = useRef<string | null>(null);
  const refreshIncomingIncidentRef = useRef<() => Promise<void>>(async () => {});
  const openReportChatFromOverlayRef = useRef<(reportId: number) => Promise<void>>(async () => {});

  const resolveUserName = useCallback((userData: any) => {
    return (
      userData?.user?.name ??
      userData?.user?.full_name ??
      userData?.name ??
      DEFAULT_CONFIG.responder_name
    );
  }, []);

  const resetIncidentState = useCallback(() => {
    setIncomingIncident(null);
    dismissedIncomingIncidentIdRef.current = null;
    setTrackerCurrentStatus('Active');
    setChatScreenMode('live');
    setHistoryChatMessages([]);
    setHistoryChatTitle('Incident Chat');
    setChatPeerTypingByTab(EMPTY_CHAT_PEER_TYPING);
    setState((prev) => ({
      ...prev,
      showIncomingModal: false,
      activeIncident: null,
      currentStatus: 'Active',
      showChat: false,
      chatMessages: [],
      activeChatTab: 'citizen',
      reportForm: {
        actionsTaken: '',
        timeArrived: '',
        timeCompleted: '',
        additionalNotes: '',
      },
    }));
  }, []);

  const buildOverlayIncident = useCallback((reportId: number): Incident => {
    return {
      id: String(reportId),
      type: `Report #${reportId}`,
      location: 'Unknown',
      coordinates: null,
      timeReported: new Date().toISOString(),
      description: '',
      priority: 'Medium',
      caller: 'Unknown',
      callerPhone: '',
      icon: 'warning',
      report_attachment: '',
      isAccepted: true,
      receiver_id: null,
      dispatcher_id: null,
      citizen_id: null,
    };
  }, []);

  const openReportChatFromOverlay = useCallback(
    async (reportId: number) => {
      if (!Number.isFinite(reportId) || reportId <= 0) {
        return;
      }

      const activeMatch = String(state.activeIncident?.id ?? '').match(/\d+/);
      const activeReportId = activeMatch ? Number(activeMatch[0]) : 0;
      let incidentForChat: Incident | null =
        activeReportId === reportId ? state.activeIncident : null;

      if (!incidentForChat) {
        try {
          const latestIncident = await fetchIncomingIncident();
          const latestMatch = String(latestIncident?.id ?? '').match(/\d+/);
          const latestReportId = latestMatch ? Number(latestMatch[0]) : 0;
          if (latestReportId === reportId) {
            incidentForChat = latestIncident;
          }
        } catch (error) {
          console.warn('Unable to resolve latest incident for overlay chat:', error);
        }
      }

      const resolvedIncident = incidentForChat ?? buildOverlayIncident(reportId);
      const messages = await fetchChatMessages(String(reportId));

      setIncomingIncident(resolvedIncident);
      setChatScreenMode('live');
      setState((prev) => ({
        ...prev,
        showIncomingModal: false,
        activeIncident: resolvedIncident,
        showChat: true,
        activeChatTab: 'citizen',
        chatMessages: messages,
      }));
      navigate('Chat');
    },
    [buildOverlayIncident, state.activeIncident]
  );

  const syncOverlayStateForAppState = useCallback(
    async (nextState: string) => {
      if (Platform.OS !== 'android') {
        return;
      }

      if (!isLoggedIn) {
        await stopOverlayLocationService();
        return;
      }

      if (nextState === 'active') {
        // Refresh the authenticated token even if the service is already running.
        const startStatus = await startOverlayLocationService();
        if (startStatus !== 'started') {
          return;
        }
        await setOverlayBubbleVisible(false);
        return;
      }

      // App went to background/inactive — refresh its config and show the bubble.
      const startStatus = await startOverlayLocationService();
      if (startStatus !== 'started') {
        return;
      }
      await setOverlayBubbleVisible(true);
    },
    [isLoggedIn]
  );

  const refreshIncomingIncident = useCallback(async () => {
    if (!isLoggedIn || incidentFetchInFlightRef.current) return;
    incidentFetchInFlightRef.current = true;
    try {
      const incident = await fetchIncomingIncident();
      const incidentIdNum = Number(incident?.id ?? 0);
      const hasValidIncident = Number.isFinite(incidentIdNum) && incidentIdNum > 0;
      console.info('[IncomingReport] display check', {
        reportId: incident?.id ?? null,
        hasValidIncident,
        isAccepted: incident?.isAccepted,
        dismissedReportId: dismissedIncomingIncidentIdRef.current,
      });

      if (!hasValidIncident) {
        dismissedIncomingIncidentIdRef.current = null;
        resetIncidentState();
        return;
      }

      if (dismissedIncomingIncidentIdRef.current !== incident.id) {
        dismissedIncomingIncidentIdRef.current = null;
      }
      setIncomingIncident(incident);

      if (incident.isAccepted === true) {
        setState((prev) => ({
          ...prev,
          showIncomingModal: false,
          activeIncident: incident,
          currentStatus: 'Active',
        }));
      } else {
        const showIncomingModal = dismissedIncomingIncidentIdRef.current !== incident.id;
        console.info('[IncomingReport] modal visibility', { reportId: incident.id, visible: showIncomingModal });
        setState((prev) => ({
          ...prev,
          showIncomingModal,
        }));
      }
    } catch (error) {
      // A failed poll is not evidence that the active report disappeared.
      console.warn('Unable to refresh incoming incident; keeping current state:', error);
    } finally {
      incidentFetchInFlightRef.current = false;
    }
  }, [isLoggedIn, resetIncidentState]);

  const handleForegroundNotification = useCallback(
    async (remoteMessage: FirebaseMessagingTypes.RemoteMessage) => {
      const notificationType = remoteMessage.data?.notification_type ?? '';
      const reportIdRaw =
        remoteMessage.data?.report_id ??
        remoteMessage.data?.incident_id ??
        remoteMessage.data?.reportId;
      const reportId = Number(reportIdRaw);
      const currentState = stateRef.current;
      const isLiveChatVisible = currentState.showChat && chatScreenModeRef.current === 'live';

      if (notificationType === 'new_message' && Number.isFinite(reportId) && reportId > 0) {
        const activeReportId = Number(currentState.activeIncident?.id ?? 0);
        if (isLiveChatVisible || activeReportId === reportId) {
          try {
            const messages = await fetchChatMessages(String(reportId));
            setState((prev) => {
              const currentActiveReportId = Number(prev.activeIncident?.id ?? 0);
              if (currentActiveReportId !== reportId) {
                return prev;
              }

              return {
                ...prev,
                chatMessages: messages,
              };
            });
          } catch (error) {
            console.warn('Failed to refresh chat after foreground notification:', error);
          }
        }
      }

      await refreshIncomingIncidentRef.current();
    },
    []
  );

  const handleNotificationOpen = useCallback(
    async (remoteMessage: FirebaseMessagingTypes.RemoteMessage) => {
      const notificationType = remoteMessage.data?.notification_type ?? '';
      const reportIdRaw =
        remoteMessage.data?.report_id ??
        remoteMessage.data?.incident_id ??
        remoteMessage.data?.reportId;
      const reportId = Number(reportIdRaw);

      if (notificationType === 'new_message' && Number.isFinite(reportId) && reportId > 0) {
        await openReportChatFromOverlayRef.current(reportId);
        return;
      }

      await refreshIncomingIncidentRef.current();
    },
    []
  );

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    chatScreenModeRef.current = chatScreenMode;
  }, [chatScreenMode]);

  useEffect(() => {
    refreshIncomingIncidentRef.current = refreshIncomingIncident;
  }, [refreshIncomingIncident]);

  useEffect(() => {
    openReportChatFromOverlayRef.current = openReportChatFromOverlay;
  }, [openReportChatFromOverlay]);

  useEffect(() => {
    if (!isNavigationReady) {
      return;
    }

    const currentRoute = navigationRef.getCurrentRoute()?.name;
    if (state.showChat && currentRoute !== 'Chat') {
      navigate('Chat');
      return;
    }

    if (state.showHistory && currentRoute !== 'History') {
      navigate('History');
    }
  }, [isNavigationReady, state.showChat, state.showHistory]);

  useEffect(() => {
    const shouldTrackLocation = isLoggedIn;

    if (!shouldTrackLocation) {
      stopLocationUpdates();
      return;
    }

    let isMounted = true;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let isSending = false;

    // Cache coordinates and metadata from the same location fix.
    let cachedLocation: LocationCoords | undefined;

    let watchSub: { remove: () => void } | null = null;
    locationService
      .watchPosition(
        (loc) => {
          cachedLocation = loc;
          if (isMounted) {
            setIsLocationSynced(true);
          }
        },
        (err) => console.log('[Location] Watch error:', err)
      )
      .then((sub) => {
        if (isMounted) watchSub = sub;
        else sub?.remove();
      });

    intervalId = setInterval(() => {
      if (!isMounted || !cachedLocation || !currentUserId || isSending) return;
      isSending = true;
      const { latitude, longitude, heading, accuracy, capturedAtMs } = cachedLocation;
      const payload: { lat: number; lng: number; degree?: number; accuracy_m?: number; captured_at_ms?: number } = {
        lat: latitude,
        lng: longitude,
      };
      if (typeof heading === 'number' && Number.isFinite(heading)) {
        payload.degree = heading;
      }
      if (typeof accuracy === 'number' && accuracy >= 0 && accuracy <= 100_000) {
        payload.accuracy_m = accuracy;
      }
      if (typeof capturedAtMs === 'number' && Number.isSafeInteger(capturedAtMs) && capturedAtMs > 0) {
        payload.captured_at_ms = capturedAtMs;
      }
      const timeoutId = setTimeout(() => {
        isSending = false;
      }, 12000);
      console.info('[LocationSave] Sending responder location to database API', payload);
      void api.post('/responder/location', payload)
        .then((response) => {
          console.info('[LocationSave] Save API response', {
            status: response.status,
            data: response.data,
          });
        })
        .catch((error: any) => {
          console.error('[LocationSave] Failed to save responder location', {
            status: error.response?.status,
            data: error.response?.data,
            message: error.message,
          });
        })
        .finally(() => {
          clearTimeout(timeoutId);
          isSending = false;
        });
    }, 3000);

    return () => {
      isMounted = false;
      watchSub?.remove();
      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, [isLoggedIn, currentUserId]);

  useEffect(() => {
    if (Platform.OS !== 'android') {
      return;
    }

    void syncOverlayStateForAppState(RNAppState.currentState);

    const appStateSubscription = RNAppState.addEventListener('change', (nextState) => {
      void syncOverlayStateForAppState(nextState);
    });

    return () => {
      appStateSubscription.remove();
    };
  }, [syncOverlayStateForAppState]);

  useEffect(() => {
    void FirebaseNotificationService.initialize({
      onForegroundMessage: (remoteMessage) => handleForegroundNotification(remoteMessage),
      onNotificationOpened: (remoteMessage) => handleNotificationOpen(remoteMessage),
    });

    return () => {
      FirebaseNotificationService.cleanup();
    };
  }, [handleForegroundNotification, handleNotificationOpen]);

  useEffect(() => {
    if (!isLoggedIn) {
      return;
    }

    void FirebaseNotificationService.syncCurrentToken();
  }, [isLoggedIn]);

  useEffect(() => {
    setTrackerCurrentStatus('Active');
  }, [state.activeIncident?.id]);

  // Auto-login on app start
  useEffect(() => {
    const attemptAutoLogin = async () => {
      try {
        const credentials = await getCredentials();
        const userData = credentials?.email && credentials?.password
          ? await login(credentials.email, credentials.password, true)
          : await refreshLogin();
        await AsyncStorage.removeItem('credentials');
        setUserName(resolveUserName(userData));
        setCurrentUserId(Number(userData?.user?.id ?? userData?.id ?? 0) || null);
        // Check for saved marker before navigating
        const savedMarker = await AsyncStorage.getItem(ASYNC_STORAGE_MARKER_KEY);
        setSelectedMarkerKey(savedMarker);
        setIsLoggedIn(true);
        if (!savedMarker) {
          // Will navigate to MarkerSelect after nav ready
        }
      } catch (error) {
        const status = (error as any)?.response?.status;
        if (status === 401 || status === 403) {
          await AsyncStorage.removeItem('credentials');
          console.warn('[Auth] Saved login is no longer valid. Sign in again.');
        } else {
          console.log('Auto-login failed:', error);
        }
        if ((error as any)?.response?.status >= 500) {
          try {
            const [storedUserEntry, refreshTokenEntry] = await AsyncStorage.multiGet(['user', 'refresh_token']);
            const storedUser = storedUserEntry[1] ? JSON.parse(storedUserEntry[1]) : null;
            if (storedUser?.user && refreshTokenEntry[1]) {
              setUserName(resolveUserName(storedUser));
              setCurrentUserId(Number(storedUser.user.id ?? storedUser.id ?? 0) || null);
              setSelectedMarkerKey(await AsyncStorage.getItem(ASYNC_STORAGE_MARKER_KEY));
              setIsLoggedIn(true);
              console.warn('[Auth] Restored cached session after refresh server error.');
            }
          } catch (restoreError) {
            console.warn('[Auth] Could not restore cached session:', restoreError);
          }
        }
      } finally {
        setIsAutoLoggingIn(false);
      }
    };

    attemptAutoLogin();
  }, [resolveUserName]);

  useEffect(() => {
    if (!isLoggedIn) return;
    void refreshIncomingIncident();
    const intervalId = setInterval(() => {
      void refreshIncomingIncident();
    }, 5000);
    return () => clearInterval(intervalId);
  }, [isLoggedIn, refreshIncomingIncident]);

  const handleAcceptIncident = useCallback(() => {
    if (!incomingIncident) return;
    dismissedIncomingIncidentIdRef.current = incomingIncident.id;
    setTrackerCurrentStatus('Active');
    setState((prev) => ({
      ...prev,
      showIncomingModal: false,
      activeIncident: incomingIncident,
      currentStatus: 'Active',
      activeChatTab: 'citizen',
    }));
  }, [incomingIncident]);

  const handleDismissIncident = useCallback(() => {
    dismissedIncomingIncidentIdRef.current = incomingIncident?.id ?? null;
    setState((prev) => ({
      ...prev,
      showIncomingModal: false,
    }));
  }, [incomingIncident?.id]);

  const handleUpdateStatus = useCallback(
    (newStatus: IncidentStatus) => {
      console.log('handleUpdateStatus called with:', newStatus);
      setTrackerCurrentStatus(newStatus);
      if (newStatus === 'Cleared') {
        resetIncidentState();
        return;
      }
    },
    [resetIncidentState]
  );

  const stopResponderChatTyping = useCallback(() => {
    const session = responderTypingSessionRef.current;
    if (!session) return;

    responderTypingSessionRef.current = null;
    void setResponderChatTyping(
      session.reportId,
      false,
      session.peerId,
      session.conversationTarget
    ).catch(() => {});
  }, []);

  const handleResponderChatTyping = useCallback(
    (isTyping: boolean) => {
      const reportId = Number(state.activeIncident?.id);
      const conversationTarget = state.activeChatTab === 'dispatcher' ? 'dispatcher' : 'citizen';
      const peerId =
        conversationTarget === 'dispatcher'
          ? state.activeIncident?.dispatcher_id ?? null
          : state.activeIncident?.citizen_id ?? state.activeIncident?.receiver_id ?? null;

      if (!Number.isFinite(reportId) || reportId <= 0 || !peerId || peerId <= 0) {
        if (!isTyping) stopResponderChatTyping();
        return;
      }

      const session = responderTypingSessionRef.current;
      if (!isTyping) {
        stopResponderChatTyping();
        return;
      }

      const isSameConversation =
        session?.reportId === reportId &&
        session.peerId === peerId &&
        session.conversationTarget === conversationTarget;
      if (session && isSameConversation) {
        if (Date.now() - session.lastPingAt >= 2000) {
          session.lastPingAt = Date.now();
          void setResponderChatTyping(reportId, true, peerId, conversationTarget).catch(() => {});
        }
        return;
      }

      stopResponderChatTyping();
      responderTypingSessionRef.current = {
        reportId,
        peerId,
        conversationTarget,
        lastPingAt: Date.now(),
      };
      void setResponderChatTyping(reportId, true, peerId, conversationTarget).catch(() => {});
    },
    [state.activeChatTab, state.activeIncident, stopResponderChatTyping]
  );

  useEffect(() => {
    if (chatScreenMode !== 'live') {
      setChatPeerTypingByTab(EMPTY_CHAT_PEER_TYPING);
      return;
    }

    const reportId = Number(state.activeIncident?.id);
    const peers: Array<[ResponderChatParticipant, number | null]> = [
      ['citizen', state.activeIncident?.citizen_id ?? state.activeIncident?.receiver_id ?? null],
      ['dispatcher', state.activeIncident?.dispatcher_id ?? null],
    ];
    const validPeers = peers.filter(
      (entry): entry is [ResponderChatParticipant, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0
    );

    if (!Number.isFinite(reportId) || reportId <= 0 || validPeers.length === 0) {
      setChatPeerTypingByTab(EMPTY_CHAT_PEER_TYPING);
      return;
    }

    let disposed = false;
    const refresh = async () => {
      if (RNAppState.currentState !== 'active') return;

      try {
        const typingStates = await Promise.allSettled(
          validPeers.map(([, peerId]) => getResponderChatPeerTyping(reportId, peerId))
        );
        if (disposed) return;

        const nextTyping = { ...EMPTY_CHAT_PEER_TYPING };
        typingStates.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            nextTyping[validPeers[index][0]] = result.value;
          }
        });
        setChatPeerTypingByTab(nextTyping);
      } catch {
        if (!disposed) setChatPeerTypingByTab(EMPTY_CHAT_PEER_TYPING);
      }
    };

    const subscription = RNAppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void refresh();
      if (nextState !== 'active') setChatPeerTypingByTab(EMPTY_CHAT_PEER_TYPING);
    });
    void refresh();
    const interval = setInterval(() => void refresh(), 2500);

    return () => {
      disposed = true;
      clearInterval(interval);
      subscription.remove();
    };
  }, [
    chatScreenMode,
    state.activeIncident?.citizen_id,
    state.activeIncident?.dispatcher_id,
    state.activeIncident?.id,
    state.activeIncident?.receiver_id,
  ]);

  useEffect(() => stopResponderChatTyping, [stopResponderChatTyping]);
  useEffect(() => stopResponderChatTyping, [state.activeIncident?.id, stopResponderChatTyping]);

  const handleToggleMapFullscreen = useCallback(() => {
    setState((prev) => ({
      ...prev,
      isMapFullscreen: true,
    }));
  }, []);

  const handleRestoreMapSize = useCallback(() => {
    setState((prev) => ({
      ...prev,
      isMapFullscreen: false,
    }));
  }, []);

  const handleOpenChat = useCallback(async () => {
    const reportId = state.activeIncident?.id ?? '';
    const reportIdNum = Number(reportId);
    if (!Number.isFinite(reportIdNum) || reportIdNum <= 0) {
      Alert.alert('No active report', 'Accept a dispatch first before opening live chat.');
      return;
    }

    try {
      const messages = await fetchChatMessages(String(reportIdNum));
      setChatScreenMode('live');
      setState((prev) => ({
        ...prev,
        showChat: true,
        chatMessages: messages,
        activeChatTab: prev.activeChatTab ?? 'citizen',
      }));
      navigate('Chat');
    } catch (error) {
      console.warn('Failed to open live chat:', error);
      Alert.alert('Error', 'Failed to load chat messages. Please try again.');
    }
  }, [state.activeIncident?.id]);

  const handleCloseChat = useCallback(() => {
    stopResponderChatTyping();
    setState((prev) => ({
      ...prev,
      showChat: false,
    }));
  }, [stopResponderChatTyping]);

  const handleOpenHistory = useCallback(() => {
    setState((prev) => ({
      ...prev,
      showHistory: true,
    }));
    navigate('History');
  }, []);

  const handleCloseHistory = useCallback(() => {
    setState((prev) => ({
      ...prev,
      showHistory: false,
    }));
  }, []);

  const handleOpenHistoryChat = useCallback(async (incidentId: string) => {
    try {
      const messages = await fetchChatMessages(incidentId);
      setHistoryChatMessages(messages);
      setHistoryChatTitle(`Incident #${incidentId}`);
      setChatScreenMode('history');
      setState((prev) => ({
        ...prev,
        showChat: true,
      }));
      navigate('Chat');
    } catch (error) {
      console.warn('Failed to open history chat:', error);
      Alert.alert('Error', 'Failed to load history chat. Please try again.');
    }
  }, []);

  const handleToggleTheme = useCallback(() => {
    setIsDarkMode((prev) => !prev);
  }, []);

  const handleScrollToStatus = useCallback(() => {
    scrollViewRef.current?.scrollTo({
      y: Math.max(statusTrackerYRef.current - 8, 0),
      animated: true,
    });
  }, []);

  const handleLogin = useCallback(
    async (userData: any) => {
      console.log('Login successful:', userData);
      setUserName(resolveUserName(userData));
      setCurrentUserId(Number(userData?.user?.id ?? userData?.id ?? 0) || null);
      const savedMarker = await AsyncStorage.getItem(ASYNC_STORAGE_MARKER_KEY);
      setSelectedMarkerKey(savedMarker);
      setIsLocationSynced(false);
      setIsLoggedIn(true);
    },
    [resolveUserName]
  );

  const handleLogout = useCallback(() => {
    setShowLogoutModal(true);
  }, []);

  const confirmLogout = useCallback(async () => {
    setShowLogoutModal(false);
    await logout();
    stopLocationUpdates();
    await stopOverlayLocationService();
    resetIncidentState();
    setState((prev) => ({
      ...prev,
      showHistory: false,
      isMapFullscreen: false,
      historySearch: '',
      historyFilter: { type: 'all', status: 'all' },
      newMessage: '',
    }));
    setIsLoggedIn(false);
    setIsNavigationReady(false);
    setUserName(DEFAULT_CONFIG.responder_name);
    setCurrentUserId(null);
    setIsLocationSynced(false);
  }, [resetIncidentState]);

  const cancelLogout = useCallback(() => {
    setShowLogoutModal(false);
  }, []);

  const renderLogoutModal = () => (
    <Modal transparent visible={showLogoutModal} animationType="fade" onRequestClose={cancelLogout}>
      <TouchableOpacity style={styles.modalOverlay} onPress={cancelLogout}>
        <TouchableOpacity
          style={[
            styles.modalContent,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
          onPress={(e) => e.stopPropagation()}>
          <Text style={[styles.modalTitle, { color: theme.text }]}>Logout</Text>
          <Text style={[styles.modalMessage, { color: theme.textSecondary }]}>
            Are you sure you want to logout?
          </Text>
          <View style={styles.modalButtons}>
            <TouchableOpacity
              style={[
                styles.modalButton,
                styles.cancelButton,
                { backgroundColor: theme.surfaceAlt },
              ]}
              onPress={cancelLogout}>
              <Text style={[styles.cancelButtonText, { color: theme.text }]}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.modalButton, styles.confirmButton]}
              onPress={confirmLogout}>
              <Text style={styles.confirmButtonText}>Logout</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );

  const handleSendMessage = useCallback(
    async (message: string, images: string[]) => {
      const reportIdRaw = state.activeIncident?.id;
      const reportIdNum = Number(reportIdRaw);
      if (!Number.isFinite(reportIdNum) || reportIdNum <= 0) {
        console.warn('Invalid report id for chat send:', reportIdRaw);
        return;
      }

      if (!message.trim() && images.length === 0) return;

      const reportTitle = state.activeIncident?.type ?? 'Incident';
      const conversationTarget = state.activeChatTab === 'dispatcher' ? 'dispatcher' : 'citizen';
      const receiverId =
        conversationTarget === 'dispatcher'
          ? (state.activeIncident?.dispatcher_id ?? undefined)
          : (state.activeIncident?.citizen_id ?? undefined);
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const tempIds: number[] = [];

      try {
        if (images.length > 0) {
          const optimisticMessages = images.map((imageUri, idx) => {
            const tempId = Date.now() + idx;
            tempIds.push(tempId);
            return {
              id: tempId,
              sender: DEFAULT_CONFIG.responder_name,
              message: message.trim() || 'Photo message',
              time: nowTime,
              isUser: true,
              image: imageUri,
              sender_id: currentUserId ?? undefined,
              receiver_id: receiverId ?? undefined,
              peer_id: receiverId ?? undefined,
              sender_is_citizen: false,
              sender_is_responder: true,
              peer_is_citizen: conversationTarget === 'citizen',
              peer_is_responder: false,
              status: 'sending' as const,
            };
          });
          setState((prev) => ({
            ...prev,
            chatMessages: [...prev.chatMessages, ...optimisticMessages],
          }));
          for (const imageUri of images) {
            await addChatMessage(reportIdNum, {
              report_id: reportIdNum,
              name: reportTitle,
              message: message.trim() || 'Photo message',
              sender: 'user',
              timestamp: new Date().toISOString(),
              image: imageUri,
              receiver_id: receiverId,
              conversation_target: conversationTarget,
            });
          }
        } else {
          const tempId = Date.now();
          tempIds.push(tempId);
          setState((prev) => ({
            ...prev,
            chatMessages: [
              ...prev.chatMessages,
              {
                id: tempId,
                sender: DEFAULT_CONFIG.responder_name,
                message: message.trim(),
                time: nowTime,
                isUser: true,
                sender_id: currentUserId ?? undefined,
                receiver_id: receiverId ?? undefined,
                peer_id: receiverId ?? undefined,
                sender_is_citizen: false,
                sender_is_responder: true,
                peer_is_citizen: conversationTarget === 'citizen',
                peer_is_responder: false,
                status: 'sending',
              },
            ],
          }));
          await addChatMessage(reportIdNum, {
            report_id: reportIdNum,
            name: reportTitle,
            message: message.trim(),
            sender: 'user',
            timestamp: new Date().toISOString(),
            receiver_id: receiverId,
            conversation_target: conversationTarget,
          });
        }

        const updatedChats = await fetchChatMessages(String(reportIdNum));
        setState((prev) => ({
          ...prev,
          chatMessages: updatedChats.map((chat) =>
            chat.isUser ? { ...chat, status: 'sent' } : chat
          ),
        }));
      } catch (err) {
        console.warn('Failed to send message:', err);
        if (tempIds.length > 0) {
          setState((prev) => ({
            ...prev,
            chatMessages: prev.chatMessages.map((msg) =>
              tempIds.includes(msg.id) ? { ...msg, status: 'failed' } : msg
            ),
          }));
        }
        Alert.alert('Error', 'Failed to send message. Please try again.');
      }
    },
    [currentUserId, state.activeChatTab, state.activeIncident]
  );
  const handleChangeChatTab = useCallback((tab: 'dispatcher' | 'citizen') => {
    stopResponderChatTyping();
    setState((prev) => ({
      ...prev,
      activeChatTab: tab,
    }));
  }, [stopResponderChatTyping]);

  const filteredChatMessages = useMemo(() => {
    const activeTab = state.activeChatTab ?? 'citizen';
    const selfId = currentUserId;
    const dispatcherId = state.activeIncident?.dispatcher_id ?? null;
    const citizenId = state.activeIncident?.citizen_id ?? state.activeIncident?.receiver_id ?? null;

    if (!selfId) {
      return state.chatMessages;
    }

    return state.chatMessages.filter((msg) => {
      const senderId = msg.sender_id ?? null;
      const receiverId = msg.receiver_id ?? null;
      const peerId = msg.peer_id ?? (senderId === selfId ? receiverId : senderId);
      const peerIsCitizen =
        typeof msg.peer_is_citizen === 'boolean'
          ? msg.peer_is_citizen
          : senderId === selfId
            ? msg.receiver_is_citizen
            : msg.sender_is_citizen;

      if (activeTab === 'dispatcher') {
        if (dispatcherId) {
          return peerId === dispatcherId;
        }

        return typeof peerIsCitizen === 'boolean' ? peerIsCitizen === false : true;
      }

      if (citizenId) {
        return peerId === citizenId;
      }

      return typeof peerIsCitizen === 'boolean' ? peerIsCitizen === true : true;
    });
  }, [
    currentUserId,
    state.activeChatTab,
    state.activeIncident?.citizen_id,
    state.activeIncident?.dispatcher_id,
    state.activeIncident?.receiver_id,
    state.chatMessages,
  ]);

  const chatMessagesForScreen =
    chatScreenMode === 'history' ? historyChatMessages : filteredChatMessages;
  const chatScreenTitle =
    chatScreenMode === 'history'
      ? historyChatTitle
      : state.activeChatTab === 'dispatcher'
        ? 'Dispatcher Chat'
        : 'Citizen Chat';
  const chatScreenSubtitle =
    chatScreenMode === 'history'
      ? 'Historical conversation'
      : state.activeChatTab === 'dispatcher'
        ? 'Dispatcher conversation'
        : 'Citizen conversation';

  const isStatusCompleted = trackerCurrentStatus === 'Completed';
  const mapShouldBeFullscreen = state.isMapFullscreen;
  const portraitMapHeight = Math.min(Math.max(screenHeight * 0.4, 280), 440);
  const [isMovingBearingEnabled, setIsMovingBearingEnabled] = useState(false);
  const [mapProvider, setMapProvider] = useState<MapProvider>('google');
  const [isFollowingUser, setIsFollowingUser] = useState(true);

  const getNextStatusButton = useCallback(() => {
    const currentStatus = trackerCurrentStatus;
    console.log('getNextStatusButton - currentStatus:', currentStatus);
    if (currentStatus === 'Active' || currentStatus === 'Ongoing') {
      return {
        label: 'Arrived',
        status: 'Arrived' as IncidentStatus,
        color: '#F59E0B',
        icon: 'location',
      };
    }
    if (currentStatus === 'Arrived') {
      return {
        label: 'Completed',
        status: 'Completed' as IncidentStatus,
        color: '#10B981',
        icon: 'check',
      };
    }
    if (currentStatus === 'Completed') {
      return {
        label: 'Cleared',
        status: 'Cleared' as IncidentStatus,
        color: '#6B7280',
        icon: 'cleared-report',
      };
    }
    return null;
  }, [trackerCurrentStatus]);

  const handleNextStatus = useCallback(async () => {
    const nextStatus = getNextStatusButton();
    if (nextStatus) {
      try {
        const normalizedIncidentId = state.activeIncident?.id;
        console.log('handleNextStatus - nextStatus:', nextStatus);
        const success = await updateReportStatus({
          status: nextStatus.status,
          reportId: normalizedIncidentId ?? undefined,
        });
        console.log('updateReportStatus success:', success);
        if (success) {
          // Refresh the tracker after every successful transition, including Completed.
          const statusData = await fetchReportStatus(normalizedIncidentId ?? undefined);
          if (statusData) {
            const currentStatus = getCurrentStatus(statusData);
            console.log('Fetched currentStatus:', currentStatus);
            handleUpdateStatus(currentStatus);
          }
        }
      } catch (error) {
        console.error('Error updating status:', error);
        Alert.alert('Error', 'Failed to update status. Please try again.');
      }
    }
  }, [getNextStatusButton, handleUpdateStatus, state.activeIncident?.id]);

  const nextStatusButton = getNextStatusButton();

  // Navigate to MarkerSelect after login if no marker saved
  // MUST be before any early returns to comply with Rules of Hooks
  useEffect(() => {
    if (isLoggedIn && isNavigationReady && selectedMarkerKey === null) {
      navigate('MarkerSelect');
    }
  }, [isLoggedIn, isNavigationReady, selectedMarkerKey]);

  const handleMarkerSaved = useCallback((markerKey: MarkerKey) => {
    setSelectedMarkerKey(markerKey);
    navigate('Home');
  }, []);

  // Show loading screen while checking auto-login
  if (isAutoLoggingIn) {
    return (
      <ThemeProvider>
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: theme.background,
          }}>
          <ActivityIndicator size="large" color={DEFAULT_CONFIG.primary_color} />
          <Text style={{ color: theme.text, marginTop: 16 }}>
            Checking login status...
          </Text>
        </View>
      </ThemeProvider>
    );
  }

  // Show login screen if not logged in
  if (!isLoggedIn) {
    return (
      <ThemeProvider>
        <LoginForm onLogin={handleLogin} isDarkMode={isDarkMode} />
      </ThemeProvider>
    );
  }

  // Show the loading screen until the device returns its first location.
  if (isLoggedIn && !isLocationSynced) {
    return (
      <ThemeProvider>
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: theme.background,
          }}>
          <ActivityIndicator size="large" color={DEFAULT_CONFIG.primary_color} />
          <Text
            style={{
              color: theme.text,
              marginTop: 16,
              fontWeight: 'bold',
            }}>
            Getting current location...
          </Text>
        </View>
      </ThemeProvider>
    );
  }

  const renderStatusBadge = () => {
    if (state.activeIncident) {
      const badgeStatus = trackerCurrentStatus;
      const color = STATUS_COLORS[badgeStatus] || STATUS_COLORS.Pending;
      return (
        <View style={[styles.statusBadge, { backgroundColor: color }]}>
          <Text style={styles.statusBadgeText}>{badgeStatus}</Text>
        </View>
      );
    }
    // When no active incident — show car icon button to open marker selector
    return (
      <TouchableOpacity
        style={[styles.markerPickerBtn, { backgroundColor: theme.surfaceAlt }]}
        onPress={() => navigate('MarkerSelect')}
        activeOpacity={0.8}>
        <Icon name="car" size={20} color={DEFAULT_CONFIG.primary_color} />
      </TouchableOpacity>
    );
  };

  const renderHeader = (overlay = false) => (
    <View
      style={[
        styles.header,
        { backgroundColor: theme.surface, borderBottomColor: theme.surfaceAlt },
        overlay && { paddingTop: insets.top },
        overlay && styles.headerOverlay,
      ]}>
      <View style={styles.headerLeft}>
        <View style={[styles.headerIcon, { backgroundColor: DEFAULT_CONFIG.primary_color }]}>
          <Image source={require('./assets/icon.png')} style={styles.headerLogo} />
        </View>
        <View style={styles.headerIdentity}>
          <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
            {DEFAULT_CONFIG.app_title}
          </Text>
          <Text style={[styles.headerSubtitle, { color: theme.textSecondary }]} numberOfLines={1}>
            {userName}
          </Text>
          <View style={[styles.headerRole, { backgroundColor: isDarkMode ? '#0B2852' : '#DBEAFE' }]}>
            <Icon name="walk" size={14} color="#2788FF" />
            <Text style={styles.headerRoleText}>Responder</Text>
          </View>
        </View>
      </View>
      <View style={styles.headerRight}>
        <TouchableOpacity
          onPress={handleLogout}
          style={[styles.logoutButton, { backgroundColor: theme.surfaceAlt }]}>
          <Icon name="logout" size={17} color={theme.text} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleToggleTheme}
          style={[styles.themeButton, { backgroundColor: theme.surfaceAlt }]}>
          <Icon name={isDarkMode ? 'moon' : 'sun'} size={22} color={theme.text} />
        </TouchableOpacity>
        {renderStatusBadge()}
      </View>
    </View>
  );

  const formatIncidentTime = (timestamp?: string | null) => {
    if (!timestamp) {
      return 'Monitoring';
    }

    try {
      return new Date(timestamp.replace(' ', 'T')).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return 'Monitoring';
    }
  };

  const renderSectionHeader = (eyebrow: string, title: string, subtitle: string) => (
    <View style={styles.sectionHeaderBlock}>
      <Text style={[styles.sectionEyebrow, { color: DEFAULT_CONFIG.primary_color }]}>
        {eyebrow}
      </Text>
      <Text style={[styles.sectionTitle, { color: theme.text }]}>{title}</Text>
      <Text style={[styles.sectionSubtitle, { color: theme.textSecondary }]}>{subtitle}</Text>
    </View>
  );

  const renderHeroMetric = (label: string, value: string) => (
    <View
      style={[
        styles.heroMetricCard,
        { backgroundColor: theme.background, borderColor: theme.surfaceAlt },
      ]}>
      <View
        style={[
          styles.metricIcon,
          {
            backgroundColor:
              label === 'Status'
                ? isDarkMode
                  ? '#063B3A'
                  : '#D8F6EE'
                : isDarkMode
                  ? '#0B2852'
                  : '#DBEAFE',
          },
        ]}>
        <Icon
          name={label === 'Status' ? 'check' : label === 'Responder' ? 'walk' : 'clock'}
          size={21}
          color={label === 'Status' ? '#11D6BE' : '#2788FF'}
        />
      </View>
      <Text
        style={[
          styles.heroMetricLabel,
          { color: label === 'Status' ? '#11D6BE' : theme.textSecondary },
        ]}>
        {label}
      </Text>
      <Text style={[styles.heroMetricValue, { color: theme.text }]} numberOfLines={2}>
        {value}
      </Text>
      <Text style={[styles.heroMetricDetail, { color: theme.textSecondary }]} numberOfLines={1}>
        {label === 'Status' ? 'Ready to respond' : label === 'Responder' ? 'On duty' : 'Just now'}
      </Text>
    </View>
  );

  const renderHomeScreen = () => {
    return (
      <View style={{ flex: 1 }}>
        {/* Always mounted Fullscreen Map, hidden when not active */}
        <View
          style={[
            { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 999 },
            state.isMapFullscreen ? { display: 'flex' } : { display: 'none' },
          ]}>
          <FullscreenMapScreen
            isDarkMode={isDarkMode}
            theme={theme}
            headerComponent={renderHeader(true)}
            incident={state.activeIncident}
            onToggleFullscreen={handleRestoreMapSize}
            isStatusCompleted={isStatusCompleted}
            isActive={state.isMapFullscreen}
            nextStatusButton={nextStatusButton}
            onNextStatus={handleNextStatus}
            onOpenChat={handleOpenChat}
            markerKey={selectedMarkerKey}
            mapProvider={mapProvider}
            onMapProviderChange={setMapProvider}
            isMovingBearingEnabled={isMovingBearingEnabled}
            onMovingBearingChange={setIsMovingBearingEnabled}
            isFollowingUser={isFollowingUser}
            onFollowingUserChange={setIsFollowingUser}
          />
        </View>

        {/* Normal layout, Map is hidden when fullscreen is active */}
        <View
          style={[{ flex: 1 }, state.isMapFullscreen ? { display: 'none' } : { display: 'flex' }]}>
          <Background />
          <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]}>
            <StatusBar
              barStyle={isDarkMode ? 'light-content' : 'dark-content'}
              backgroundColor={theme.background}
            />
            {renderHeader()}

            <ScrollView
              ref={scrollViewRef}
              style={styles.mainContent}
              contentContainerStyle={[
                styles.mainContentContainer,
                { paddingBottom: Math.max(insets.bottom, 16) + 24 },
              ]}
              showsVerticalScrollIndicator={false}
              scrollEnabled={!isMapInteracting}>
              <View style={styles.homeStack}>
                <View style={styles.operationCards}>
                  <View style={[styles.operationCard, styles.operationCardReady]}>
                    <View style={[styles.operationIcon, { backgroundColor: isDarkMode ? '#052D35' : '#D8F6EE' }]}>
                      <Icon name="layers" size={25} color="#11D6BE" />
                    </View>
                    <View style={styles.operationCopy}>
                      <Text style={[styles.operationLabel, { color: theme.textSecondary }]}>
                        Operation mode
                      </Text>
                      <Text
                        style={[styles.operationTitle, { color: theme.text }]}
                        numberOfLines={1}>
                        {state.activeIncident ? 'Responding' : 'Standby Mode'}
                      </Text>
                      <Text
                        style={[styles.operationSubtitle, { color: theme.textSecondary }]}
                        numberOfLines={1}>
                        {state.activeIncident
                          ? `Report #${state.activeIncident.id}`
                          : 'Ready for deployment'}
                      </Text>
                    </View>
                  </View>

                  <View style={[styles.operationCard, styles.operationCardMap]}>
                    <View style={[styles.operationIcon, { backgroundColor: isDarkMode ? '#0B2852' : '#DBEAFE' }]}>
                      <Icon name="my-location" size={25} color="#2788FF" />
                    </View>
                    <View style={styles.operationCopy}>
                      <Text style={[styles.operationLabel, { color: theme.textSecondary }]}>
                        Live map
                      </Text>
                      <Text
                        style={[styles.operationTitle, { color: theme.text }]}
                        numberOfLines={1}>
                        {isLocationSynced ? 'Ready' : 'Connecting'}
                      </Text>
                      <Text
                        style={[styles.operationSubtitle, { color: theme.textSecondary }]}
                        numberOfLines={1}>
                        {isLocationSynced ? 'Tracking active' : 'Syncing location'}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.liveDot,
                        { backgroundColor: isLocationSynced ? '#11D6BE' : '#F59E0B' },
                      ]}
                    />
                  </View>
                </View>

                <View
                  style={[
                    styles.mapPanel,
                    { borderColor: theme.border, backgroundColor: theme.background },
                  ]}>
                  <Map
                    isDarkMode={isDarkMode}
                    isFullscreen={false}
                    isActive={!state.isMapFullscreen}
                    incident={state.activeIncident}
                    onToggleFullscreen={isStatusCompleted ? () => {} : handleToggleMapFullscreen}
                    onRestoreSize={() => {}}
                    onMapPress={() => setIsMapInteracting(true)}
                    onMapRelease={() => setIsMapInteracting(false)}
                    showFullscreenToggle={!isStatusCompleted}
                    mapHeight={portraitMapHeight}
                    containerStyle={styles.heroMap}
                    isMovingBearingEnabled={isMovingBearingEnabled}
                    onMovingBearingChange={setIsMovingBearingEnabled}
                    isFollowingUser={isFollowingUser}
                    onFollowingUserChange={setIsFollowingUser}
                    markerKey={selectedMarkerKey}
                    mapProvider={mapProvider}
                    onMapProviderChange={setMapProvider}
                  />
                </View>
              </View>

              {/* Action Buttons - Show only when there's an active incident */}
              {state.activeIncident && nextStatusButton && (
                <View
                  style={styles.actionButtonsContainer}
                  key={`buttons-${nextStatusButton.label}`}>
                  <TouchableOpacity
                    style={[styles.actionButton, { backgroundColor: nextStatusButton.color }]}
                    onPress={handleNextStatus}>
                    <Icon name={nextStatusButton.icon as any} size={20} color="#fff" />
                    <Text style={styles.actionButtonText}>{nextStatusButton.label}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionButton, { backgroundColor: '#10B981' }]}
                    onPress={handleOpenChat}>
                    <Icon name="chat" size={20} color="#fff" />
                    <Text style={styles.actionButtonText}>Chats</Text>
                  </TouchableOpacity>
                </View>
              )}

              <View style={[styles.heroMetricsRow, styles.homeMetrics]}>
                {renderHeroMetric(
                  'Status',
                  state.activeIncident ? trackerCurrentStatus : 'Available'
                )}
                {renderHeroMetric('Responder', userName)}
                {renderHeroMetric(
                  'Last Update',
                  state.activeIncident
                    ? formatIncidentTime(state.activeIncident.timeReported)
                    : 'Monitoring'
                )}
              </View>

              {state.activeIncident ? (
                <>
                  {trackerCurrentStatus !== 'Completed' && (
                    <>
                      {renderSectionHeader(
                        'Fast Access',
                        'Quick Actions',
                        'Open the tools you need first while actively responding.'
                      )}
                      <QuickAccess
                        onOpenChat={handleOpenChat}
                        onOpenHistory={handleOpenHistory}
                        onOpenStatus={handleScrollToStatus}
                        hasChatPeerTyping={chatButtonHasPeerTyping}
                        currentStatus={trackerCurrentStatus}
                        isDarkMode={isDarkMode}
                        onUpdateStatus={handleUpdateStatus}
                      />
                    </>
                  )}

                  {renderSectionHeader(
                    'Dispatch Summary',
                    'Incident Details',
                    'Review the assigned report, timeline, and responder reference info.'
                  )}
                  <IncidentDetails
                    incident={state.activeIncident}
                    responderName={DEFAULT_CONFIG.responder_name}
                    isDarkMode={isDarkMode}
                  />

                  {renderSectionHeader(
                    'Progress',
                    'Status Timeline',
                    'Update the incident as the team moves from dispatch to completion.'
                  )}
                  <View
                    onLayout={(event) => {
                      statusTrackerYRef.current = event.nativeEvent.layout.y;
                    }}>
                    <StatusTracker
                      incidentId={state.activeIncident.id}
                      onUpdateStatus={handleUpdateStatus}
                      isDarkMode={isDarkMode}
                    />
                  </View>

                  {renderSectionHeader(
                    'Communication',
                    'Team Actions',
                    'Jump into report chat or open previously handled incident history.'
                  )}
                  <ActionBar
                    onOpenChat={handleOpenChat}
                    onOpenHistory={handleOpenHistory}
                    hasChatPeerTyping={chatButtonHasPeerTyping}
                  />
                </>
              ) : (
                <>
                  {renderSectionHeader(
                    'Standby Queue',
                    'No Active Report',
                    'Stay ready while the system continues monitoring for new incidents.'
                  )}
                  <View
                    style={[
                      styles.emptyStateCard,
                      { backgroundColor: theme.surface, borderColor: theme.surfaceAlt },
                    ]}>
                    <View
                      style={[
                        styles.emptyStateIconWrap,
                        { backgroundColor: theme.background, borderColor: theme.surfaceAlt },
                      ]}>
                      <Icon name="history" size={22} color={DEFAULT_CONFIG.primary_color} />
                    </View>
                    <Text style={[styles.emptyStateTitle, { color: theme.text }]}>
                      No active report assigned
                    </Text>
                    <Text style={[styles.emptyStateBody, { color: theme.textSecondary }]}>
                      Keep the live map visible, confirm your location is updating, and use history
                      to review previous responses while waiting for the next dispatch.
                    </Text>
                    <TouchableOpacity
                      style={[
                        styles.emptyStateButton,
                        { backgroundColor: DEFAULT_CONFIG.primary_color },
                      ]}
                      onPress={handleOpenHistory}>
                      <Icon name="history" size={18} color="#fff" />
                      <Text style={styles.emptyStateButtonText}>Open History</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </View>
    );
  };

  return (
    <ThemeProvider>
      <NavigationContainer ref={navigationRef} onReady={() => setIsNavigationReady(true)}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Home">{() => renderHomeScreen()}</Stack.Screen>
          <Stack.Screen
            name="Chat"
            listeners={{
              focus: () => {
                setState((prev) => ({ ...prev, showChat: true }));
              },
              blur: () => {
                handleCloseChat();
                if (chatScreenModeRef.current === 'history') {
                  setChatScreenMode('live');
                  setHistoryChatMessages([]);
                  setHistoryChatTitle('Incident Chat');
                }
              },
            }}>
            {({ navigation }) => (
              <ChatScreen
                messages={chatMessagesForScreen}
                onBack={() => {
                  handleCloseChat();
                  if (navigation.canGoBack()) {
                    navigation.goBack();
                  } else {
                    navigation.navigate('Home');
                  }
                }}
                onSendMessage={handleSendMessage}
                isDarkMode={isDarkMode}
                readOnly={chatScreenMode === 'history'}
                onTypingChange={chatScreenMode === 'live' ? handleResponderChatTyping : undefined}
                peerIsTyping={chatScreenMode === 'live' && chatPeerIsTyping}
                typingTabs={chatScreenMode === 'live' ? chatPeerTypingByTab : undefined}
                typingLabel={
                  state.activeChatTab === 'dispatcher'
                    ? 'Dispatcher is typing...'
                    : 'Citizen is typing...'
                }
                chatTabs={
                  chatScreenMode === 'live'
                    ? [
                        { key: 'dispatcher', label: 'Dispatcher' },
                        { key: 'citizen', label: 'Citizen' },
                      ]
                    : undefined
                }
                activeChatTab={
                  chatScreenMode === 'live' ? (state.activeChatTab ?? 'citizen') : undefined
                }
                onChangeChatTab={chatScreenMode === 'live' ? handleChangeChatTab : undefined}
                title={chatScreenTitle}
                subtitle={chatScreenSubtitle}
              />
            )}
          </Stack.Screen>
          <Stack.Screen
            name="History"
            listeners={{
              focus: () => {
                setState((prev) => ({ ...prev, showHistory: true }));
              },
              blur: handleCloseHistory,
            }}>
            {({ navigation }) => (
              <HistoryScreen
                onBack={() => navigation.goBack()}
                onOpenChat={handleOpenHistoryChat}
                isDarkMode={isDarkMode}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="MarkerSelect" options={{ animation: 'slide_from_bottom' }}>
            {({ navigation }) => (
              <MarkerSelectScreen
                isDarkMode={isDarkMode}
                onSave={handleMarkerSaved}
                initialMarker={selectedMarkerKey}
                showBackButton={selectedMarkerKey !== null}
                onBack={() => navigation.goBack()}
              />
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>

      {incomingIncident !== null && (
        <IncomingModal
          visible={state.showIncomingModal}
          incident={incomingIncident}
          isDarkMode={isDarkMode}
          onAccept={handleAcceptIncident}
          onDismiss={handleDismissIncident}
        />
      )}

      {renderLogoutModal()}
    </ThemeProvider>
  );
};

export default function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  fullscreenContainer: {
    flex: 1,
    position: 'relative',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderBottomWidth: 0,
    backgroundColor: 'transparent',
  },
  headerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerIdentity: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerRole: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 3,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    backgroundColor: '#0B2852',
  },
  headerRoleText: {
    color: '#2788FF',
    fontSize: 11,
    fontWeight: '700',
  },
  logoutButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIcon: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#1D70D4',
  },
  headerLogo: {
    width: 64,
    height: 64,
    borderRadius: 40,
    resizeMode: 'contain',
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '700',
  },
  headerSubtitle: {
    fontSize: 14,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  themeButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 16,
  },
  statusBadgeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
  },
  markerPickerBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mainContent: {
    flex: 1,
  },
  mainContentContainer: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 14,
    gap: 14,
  },
  homeStack: {
    gap: 14,
  },
  heroMap: {
    borderRadius: 16,
  },
  operationCards: {
    flexDirection: 'row',
    gap: 10,
  },
  operationCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 90,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 19,
    borderWidth: 1,
  },
  operationCardReady: {
    backgroundColor: 'rgba(0, 192, 170, 0.08)',
    borderColor: '#00A995',
  },
  operationCardMap: {
    backgroundColor: 'rgba(25, 111, 220, 0.09)',
    borderColor: '#1670D4',
  },
  operationIcon: {
    width: 54,
    height: 54,
    flexShrink: 0,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  operationCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  operationLabel: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  operationTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  operationSubtitle: {
    fontSize: 10,
  },
  liveDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  mapPanel: {
    padding: 10,
    borderWidth: 1,
    borderRadius: 22,
  },
  heroMetricsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  homeMetrics: {
    marginTop: 14,
  },
  heroMetricCard: {
    flex: 1,
    minHeight: 142,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 14,
    gap: 4,
  },
  metricIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 3,
  },
  heroMetricLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  heroMetricValue: {
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 19,
  },
  heroMetricDetail: {
    fontSize: 12,
  },
  sectionHeaderBlock: {
    gap: 2,
    marginTop: 2,
  },
  sectionEyebrow: {
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  sectionSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 24,
    width: '80%',
    borderWidth: 1,
    borderColor: '#334155',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 16,
    textAlign: 'center',
  },
  modalMessage: {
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
    backgroundColor: '#334155',
  },
  confirmButton: {
    backgroundColor: '#EF4444',
  },
  cancelButtonText: {
    color: '#F8FAFC',
    fontWeight: '600',
  },
  confirmButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  emptyStateCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 22,
    alignItems: 'center',
    gap: 12,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  emptyStateIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyStateTitle: {
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptyStateBody: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
  },
  emptyStateButton: {
    marginTop: 4,
    minWidth: 180,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyStateButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '800',
  },
  actionButtonsContainer: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 12,
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 4,
  },
  actionButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  fullscreenActionButtons: {
    position: 'absolute',
    bottom: 16,
    left: 16,
    right: 88,
    flexDirection: 'row',
    gap: 12,
  },
});
