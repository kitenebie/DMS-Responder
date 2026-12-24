import 'react-native-gesture-handler';
import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Switch,
  StatusBar,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Alert,
  useWindowDimensions,
  Platform,
  AppState as RNAppState,
  Linking,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationContainer, DarkTheme, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { ThemeProvider, useTheme } from './components/ThemeContext';
import { LoginForm } from './components/LoginForm';
import { Map, type MapProvider } from './components/Map';
import { IncomingModal } from './components/IncomingModal';
import { IncidentDetails } from './components/IncidentDetails';
import { StatusTracker } from './components/StatusTracker';
import { ChatScreen } from './components/ChatScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { useRouteStore } from './components/routeStore';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { QuickAccess } from './components/QuickAccess';
import { Icon } from './components/Icon';
import { navigationRef, navigate } from './components/lib/NavigationService';
import { getCredentials, login, logout, refreshLogin } from './components/lib/auth';
import { api } from './components/lib/axios';
import { syncResponderAccount } from './components/lib/auth';
import { startResponderRealtime } from './lib/responderRealtime';
import { refreshBoundary } from './lib/boundary';
import NetInfo from '@react-native-community/netinfo';
import { motionStatus, type Motion } from './lib/motion';
import { UnitTeam } from './components/UnitTeam';
import { locationQueue } from './lib/locationQueue';
import { locationService, type LocationCoords } from './components/services/locationService';
import {
  MARKER_OPTIONS,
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
  setResponderChatTyping,
} from './src/mockData';
import { AppState as ResponderAppState, IncidentStatus, Incident, ChatMessage } from './src/types';
import { RootStackParamList } from './src/navigation/types';
import { getTheme } from './src/utils';
import AsyncStorage from '@react-native-async-storage/async-storage';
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
  const detailsYRef = useRef(0);
  const statusTrackerYRef = useRef(0);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const { theme: appearance, toggleTheme: handleToggleTheme } = useTheme();
  const isDarkMode = appearance === 'dark';
  const theme = getTheme(isDarkMode);
  const [isAutoLoggingIn, setIsAutoLoggingIn] = useState(true);
  const [userName, setUserName] = useState(DEFAULT_CONFIG.responder_name);
  const [unitId, setUnitId] = useState<number | null>(null);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [isNavigationReady, setIsNavigationReady] = useState(false);
  const [chatScreenMode, setChatScreenMode] = useState<'live' | 'history'>('live');
  const [historyChatMessages, setHistoryChatMessages] = useState<ChatMessage[]>([]);
  const historyReportId = useRef<number | null>(null);
  const [revision, setRevision] = useState(0);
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
  const [seen, setSeen] = useState<Record<string, number>>({});
  const chatKey = currentUserId && state.activeIncident?.id
    ? 'responder.read.' + currentUserId + '.' + state.activeIncident.id : null;
  const latest = { citizen: 0, dispatcher: 0 };
  for (const message of state.chatMessages) {
    if (message.isUser) continue;
    const tab = message.peer_is_citizen || message.sender_id === state.activeIncident?.citizen_id
      ? 'citizen' : 'dispatcher';
    latest[tab] = Math.max(latest[tab], Number(message.id) || 0);
  }
  useEffect(() => {
    let active = true;
    setSeen({});
    if (chatKey) void AsyncStorage.getItem(chatKey).then(value => {
      if (active && value) setSeen(JSON.parse(value));
    }).catch(() => {});
    return () => { active = false; };
  }, [chatKey]);
  const visibleTab = currentRoute === 'Chat' && chatScreenMode === 'live' ? activeChatTypingTarget : null;
  const visibleId = visibleTab ? latest[visibleTab] : 0;
  useEffect(() => {
    if (!chatKey || !visibleTab || !visibleId || visibleId <= (seen[visibleTab] ?? 0)) return;
    const next = { ...seen, [visibleTab]: visibleId };
    setSeen(next);
    void AsyncStorage.setItem(chatKey, JSON.stringify(next)).catch(() => {});
  }, [chatKey, visibleTab, visibleId, seen]);
  const unreadTabs = {
    citizen: latest.citizen > (seen.citizen ?? 0),
    dispatcher: latest.dispatcher > (seen.dispatcher ?? 0),
  };
  const chatButtonHasPeerTyping = chatPeerTypingByTab.citizen || chatPeerTypingByTab.dispatcher;

  const [incomingIncident, setIncomingIncident] = useState<Incident | null>(null);
  const [panel, setPanel] = useState<'More' | 'Map options' | 'Location history' | 'My team' | 'Confirm' | null>(null);
  const [offline, setOffline] = useState(false);
  const [gpsRevision, setGpsRevision] = useState(0);
  const historyOpen = useRef(false);
  const [pending, setPending] = useState<number | null>(null);
  const [lastBatch, setLastBatch] = useState<number | null>(null);
  const [motion, setMotion] = useState<Motion>('Standby');
  const backupUntil = useRef({ unit: 0, until: 0 });
  const [gpsReady, setGpsReady] = useState(false);
  const distanceM = useRouteStore(s => s.distanceM);
  const durationS = useRouteStore(s => s.durationS);
  const routeReportId = useRouteStore(s => s.routeReportId);
  const estimatedReport = useRef<string | null>(null);
  useEffect(() => {
    if (!routeReportId || routeReportId !== String(state.activeIncident?.id) ||
        estimatedReport.current === routeReportId || distanceM == null || durationS == null ||
        !/^\d+$/.test(routeReportId)) return;
    estimatedReport.current = routeReportId;
    api.post('/responder/team/performance/' + routeReportId + '/estimate', {
      estimate_m: Math.round(distanceM), estimate_s: Math.round(durationS),
    }).catch(() => {
      if (estimatedReport.current === routeReportId) estimatedReport.current = null;
    });
  }, [routeReportId, state.activeIncident?.id, distanceM, durationS]);
  const routeProfile = useRouteStore(s => s.routeProfile);
  const accent = theme.primary;
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [trackerCurrentStatus, setTrackerCurrentStatus] = useState<IncidentStatus>('Active');
  const [isLocationSynced, setIsLocationSynced] = useState(false);

  useEffect(() => {
    historyOpen.current = panel === 'Location history';
    if (panel !== 'Location history' || !currentUserId || !unitId) return;
    let active = true;
    AsyncStorage.getAllKeys().then(keys => {
      if (active) setPending(keys.filter(key => key.startsWith('gps.' + currentUserId + '.' + unitId + '.')).length);
    }).catch(() => { if (active) setPending(null); });
    return () => { active = false; };
  }, [panel, currentUserId, unitId, offline, gpsRevision]);

  const overlayPermissionPromptShownRef = useRef(false);
  const locationPermissionPromptShownRef = useRef(false);
  const stateRef = useRef(state);
  const chatScreenModeRef = useRef(chatScreenMode);
  const responderTypingSessionRef = useRef<ResponderChatTypingSession | null>(null);
  const pendingIncident = useRef(false);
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
    if (!isLoggedIn) return;
    if (incidentFetchInFlightRef.current) {
      pendingIncident.current = true;
      return;
    }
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
        if (stateRef.current.activeIncident || stateRef.current.showIncomingModal) resetIncidentState();
        else setIncomingIncident(null);
        return;
      }

      if (dismissedIncomingIncidentIdRef.current !== incident.id) {
        dismissedIncomingIncidentIdRef.current = null;
      }
      if (stateRef.current.activeIncident && stateRef.current.activeIncident.id !== incident.id) {
        resetIncidentState();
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
      // Keep the last confirmed assignment on transient errors.
      console.warn('Unable to refresh incoming incident; keeping current state:', error);
    } finally {
      incidentFetchInFlightRef.current = false;
      if (pendingIncident.current) {
        pendingIncident.current = false;
        void refreshIncomingIncidentRef.current();
      }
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
    setGpsReady(false);
    setMotion('Standby');
    setIsLocationSynced(false);
    setLastBatch(null);
    setPending(null);
    if (!isLoggedIn || !currentUserId || !unitId) return;
    let mounted = true;
    let watch: { remove: () => void } | null = null;
    const queue = locationQueue(AsyncStorage, (path, data) => api.post(path, data),
      currentUserId, unitId, setIsLocationSynced, confirmed => {
        if (confirmed) setLastBatch(Date.now());
        if (historyOpen.current) setGpsRevision(n => n + 1);
      });
    const unsubscribe = NetInfo.addEventListener(state => {
      setOffline(state.isConnected === false || state.isInternetReachable === false);
      queue.network(state.isConnected !== false);
    });
    void queue.flush();
    const timer = setInterval(queue.flush, 30_000);
    let previous: LocationCoords | undefined;
    let stale: ReturnType<typeof setTimeout> | undefined;
    void locationService.watchPosition(fix => {
      if (!mounted) return;
      const now = fix.capturedAtMs ?? Date.now();
      const seconds = previous ? (now - (previous.capturedAtMs ?? now)) / 1000 : 0;
      const standby = backupUntil.current.unit === unitId && backupUntil.current.until > Date.now();
      if (!standby && RNAppState.currentState === 'active') void queue.capture(fix);
      if ((previous && seconds <= 0) || Date.now() - now >= 20000) return;
      const meters = previous ? locationService.calculateDistance(previous, fix) : 0;
      const uncertainty = Math.hypot(previous?.accuracy ?? 5, fix.accuracy ?? 5);
      setMotion(motionStatus(fix.speed, meters, seconds, uncertainty));
      previous = fix;
      setGpsReady(true);
      clearTimeout(stale);
      stale = setTimeout(() => { previous = undefined; setGpsReady(false); }, 20000);
    }, () => { if (mounted) { setGpsReady(false); setIsLocationSynced(false); } }).then(sub => {
      if (!mounted) sub?.remove();
      else {
        watch = sub;
        if (sub && Platform.OS === 'android') void startOverlayLocationService();
      }
    });
    return () => {
      mounted = false;
      watch?.remove();
      clearTimeout(stale);
      queue.stop();
      unsubscribe();
      clearInterval(timer);
    };
  }, [isLoggedIn, currentUserId, unitId]);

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
    const id = state.activeIncident?.id;
    if (!id) return;
    let active = true;
    void fetchChatMessages(id).then(messages => {
      if (active) setState(prev => prev.activeIncident?.id === id ? { ...prev, chatMessages: messages } : prev);
    }).catch(() => console.warn('Unable to load incident chat'));
    return () => { active = false; };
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
        setUnitId(Number(userData?.user?.unit_id ?? userData?.unit_id) || null);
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
              setUnitId(Number(storedUser?.user?.unit_id ?? storedUser?.unit_id) || null);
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
    if (isLoggedIn) void refreshIncomingIncident();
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
    setChatPeerTypingByTab(EMPTY_CHAT_PEER_TYPING);
  }, [state.activeIncident?.id, chatScreenMode]);

  useEffect(() => stopResponderChatTyping, [stopResponderChatTyping]);
  useEffect(() => stopResponderChatTyping, [state.activeIncident?.id, stopResponderChatTyping]);

  const handleToggleMapFullscreen = useCallback(() => {
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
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
      historyReportId.current = Number(incidentId);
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

  const handleScrollToStatus = useCallback(() => {
    scrollViewRef.current?.scrollTo({
      y: Math.max(detailsYRef.current + statusTrackerYRef.current - 8, 0),
      animated: true,
    });
  }, []);

  const handleLogin = useCallback(
    async (userData: any) => {
      console.log('Login successful:', userData);
      setUserName(resolveUserName(userData));
      setCurrentUserId(Number(userData?.user?.id ?? userData?.id ?? 0) || null);
      setUnitId(Number(userData?.user?.unit_id ?? userData?.unit_id) || null);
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
    setPanel(null);
    setShowLogoutModal(false);
    await logout();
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
    setUnitId(null);
    setIsLocationSynced(false);
  }, [resetIncidentState]);

  useEffect(() => {
    if (!isLoggedIn || !currentUserId) return;
    let active = true;
    let chatRequest = 0;
    let assignmentTimer: ReturnType<typeof setTimeout> | undefined;
    const typingTimers: Partial<Record<ResponderChatParticipant, ReturnType<typeof setTimeout>>> = {};
    const refreshMessages = async (id?: number) => {
      const history = chatScreenModeRef.current === 'history';
      const reportId = history ? historyReportId.current : Number(stateRef.current.activeIncident?.id);
      if (!reportId || (id && Number(id) !== reportId)) return;
      const request = ++chatRequest;
      try {
        const messages = await fetchChatMessages(String(reportId));
        if (!active || request !== chatRequest) return;
        if (history && historyReportId.current === reportId) setHistoryChatMessages(messages);
        else if (!history) setState(prev => Number(prev.activeIncident?.id) === reportId
          ? { ...prev, chatMessages: messages } : prev);
      } catch { console.warn('Unable to refresh responder chat'); }
    };
    const stop = startResponderRealtime(currentUserId, event => {
      if (!active) return;
      const incident = stateRef.current.activeIncident;
      if (event.topic === 'gps-active' && event.unitId) {
        backupUntil.current = { unit: event.unitId, until: Date.now() + 10000 };
        setIsLocationSynced(true);
        return;
      }
      if (event.topic === 'disconnected') {
        setChatPeerTypingByTab(EMPTY_CHAT_PEER_TYPING);
      }
      if (event.topic === 'typing' && incident && Number(event.reportId) === Number(incident.id)) {
        const tab = event.senderId === Number(incident.dispatcher_id) ? 'dispatcher'
          : event.senderId === Number(incident.citizen_id ?? incident.receiver_id) ? 'citizen' : null;
        if (!tab) return;
        clearTimeout(typingTimers[tab]);
        const change = (typing: boolean) => setChatPeerTypingByTab(prev => ({ ...prev, [tab]: typing }));
        change(!!event.typing);
        if (event.typing) typingTimers[tab] = setTimeout(() => change(false), (event.ttl || 5) * 1000);
      }
      if (event.topic === 'chat' || event.topic === 'sync') void refreshMessages(event.reportId);
      if (event.topic === 'geofence' || event.topic === 'sync') void refreshBoundary();
      if (event.topic === 'assignment' || event.topic === 'sync') {
        clearTimeout(assignmentTimer);
        assignmentTimer = setTimeout(() => {
          setRevision(value => value + 1);
          void refreshIncomingIncidentRef.current();
        }, 100);
      }
    }, account => {
      backupUntil.current = { unit: 0, until: 0 };
      setUserName(account.name || DEFAULT_CONFIG.responder_name);
      void syncResponderAccount(account).then(() => {
        if (active) setUnitId(Number(account.unit_id) || null);
      }).catch(() => console.warn('Unable to sync account'));
    }, () => void confirmLogout());
    return () => {
      active = false;
      stop();
      clearTimeout(assignmentTimer);
      Object.values(typingTimers).forEach(timer => clearTimeout(timer));
    };
  }, [isLoggedIn, currentUserId, confirmLogout]);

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
  const chatScreenTitle = chatScreenMode === 'history' ? historyChatTitle : 'Incident chat';
  const chatScreenSubtitle = chatScreenMode === 'history' ? 'Historical conversation'
    : [state.activeIncident?.type, state.activeIncident?.location].filter(Boolean).join(' · ');

  const full = state.isMapFullscreen;
  const available = screenHeight - insets.top - insets.bottom;
  const [footerHeight, setFooterHeight] = useState(72);
  const mapHeight = full ? available - (state.activeIncident ? footerHeight : 0)
    : Math.max(224, available - (state.activeIncident ? 349 : 286));
  const [isMovingBearingEnabled, setIsMovingBearingEnabled] = useState(false);
  const [satellite, setSatellite] = useState(false);
  const [mapProvider, setMapProvider] = useState<MapProvider>('maplibre');
  const [isFollowingUser, setIsFollowingUser] = useState(true);

  const getNextStatusButton = useCallback(() => {
    const currentStatus = trackerCurrentStatus;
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

  const applyNextStatus = useCallback(async () => {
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
  const handleNextStatus = () => setPanel('Confirm');
  useEffect(() => {
    setPanel(null);
  }, [state.activeIncident?.id, trackerCurrentStatus, isLoggedIn]);

  // Navigate to MarkerSelect after login if no marker saved
  // MUST be before any early returns to comply with Rules of Hooks
  useEffect(() => {
    if (isLoggedIn && isNavigationReady && selectedMarkerKey === null) {
      navigate('MarkerSelect');
    }
  }, [isLoggedIn, isNavigationReady, selectedMarkerKey]);

  const handleMarkerSaved = useCallback((markerKey: MarkerKey) => {
    setSelectedMarkerKey(markerKey);
    const store = useRouteStore.getState();
    const mode = markerKey === 'man' ? 'foot' : 'driving';
    if (store.routeProfile !== mode) {
      store.clearRoute();
      store.setRouteProfile(mode);
    }
    navigate('Home');
  }, []);

  // Show loading screen while checking auto-login
  if (isAutoLoggingIn) {
    return (
      <>
        <View
          style={{
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: theme.background,
          }}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text style={{ color: theme.text, marginTop: 16 }}>
            Checking login status...
          </Text>
        </View>
      </>
    );
  }

  // Show login screen if not logged in
  if (!isLoggedIn) {
    return (
      <>
        <LoginForm onToggleTheme={handleToggleTheme} onLogin={handleLogin} isDarkMode={isDarkMode} />
      </>
    );
  }

  const unitLabel = MARKER_OPTIONS.find(m => m.key === selectedMarkerKey)?.label ?? 'Default arrow';
  const gpsLabel = offline ? 'Offline' : isLocationSynced && gpsReady ? 'GPS live' : gpsReady ? 'Sync pending' : 'Waiting for GPS';
  const gpsSummary = gpsReady ? gpsLabel + ' · ' + motion : gpsLabel;
  const routeEstimate = distanceM != null && durationS != null
    ? (distanceM < 10 ? 'Route under 10 m' : Math.max(1, Math.ceil(durationS / 60)) + ' min  ·  ' +
      (distanceM < 1000 ? Math.round(distanceM) + ' m' : (distanceM / 1000).toFixed(1) + ' km'))
    : null;
  const homeVisibility = { display: full ? 'none' : 'flex' } as const;
  const renderHeader = () => (
    <View style={{ ...homeVisibility, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 62, gap: 9 }}>
      <MaterialCommunityIcons name="shield-plus-outline" size={35} color={isDarkMode ? '#33D8FF' : '#0755DD'} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 19, fontWeight: '800', color: theme.text }}>IroRescue</Text>
        <Text style={{ fontSize: 13, color: theme.textSecondary }}>Responder</Text>
      </View>
      <TouchableOpacity accessibilityLabel="Switch theme" onPress={handleToggleTheme} style={{ padding: 12 }}>
        <Icon name={isDarkMode ? 'sun' : 'moon'} size={22} color={theme.text} />
      </TouchableOpacity>
      <TouchableOpacity accessibilityLabel="More" onPress={() => setPanel('More')} style={{ backgroundColor: theme.surfaceAlt, padding: 11, borderRadius: 30 }}>
        <Text style={{ fontWeight: '800', color: theme.text }}>{userName.trim().split(/\s+/).slice(0, 2).map(n => n[0]).join('').toUpperCase()}</Text>
      </TouchableOpacity>
    </View>
  );

  const menuRow = (title: string, icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'], action: () => void) => {
    const color = title === 'Log out' ? '#EF4456' : theme.text;
    return (
      <TouchableOpacity accessibilityRole="button" onPress={action} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 15, backgroundColor: theme.surfaceAlt }}>
        <MaterialCommunityIcons name={icon} size={22} color={color} />
        <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color }}>{title}</Text>
        <Icon name="chevron-right" color={theme.textSecondary} size={18} />
      </TouchableOpacity>
    );
  };
  const choice = (label: string, icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'], selected: boolean, onPress: () => void) => (
    <TouchableOpacity accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={onPress}
      style={{ flex: 1, flexDirection: 'row', gap: 7, alignItems: 'center', borderRadius: 14, borderWidth: 1.5,
        borderColor: selected ? isDarkMode ? '#29DBF8' : '#0755DD' : theme.border, backgroundColor: theme.surfaceAlt, padding: 12 }}>
      <MaterialCommunityIcons name={icon} size={22} color={theme.text} />
      <Text style={{ flexShrink: 1, fontWeight: '700', color: theme.text }}>{label}</Text>
    </TouchableOpacity>
  );
  const section = (label: string) => <Text style={{ color: theme.text, fontWeight: '700', fontSize: 16, marginTop: 6 }}>{label}</Text>;
  const profile = (mode: 'driving' | 'foot') => {
    if (mode !== routeProfile) {
      useRouteStore.getState().clearRoute();
      useRouteStore.getState().setRouteProfile(mode);
    }
  };

  const renderHomeScreen = () => {
    return (
          <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]}>
            <StatusBar
              barStyle={isDarkMode ? 'light-content' : 'dark-content'}
              backgroundColor={theme.background}
            />
            {renderHeader()}

            <ScrollView
              ref={scrollViewRef}
              style={styles.mainContent}
              contentContainerStyle={{ paddingBottom: full ? 0 : 16 }}
              showsVerticalScrollIndicator={false}
              scrollEnabled={!full}>
              <View key="map-stage">
                {!full && !state.activeIncident && (
                  <View style={{ marginHorizontal: 17, marginVertical: 10, gap: 5 }}>
                    <Text style={{ color: theme.text, fontSize: 25, fontWeight: '800' }}>{userName}</Text>
                    <Text style={{ color: theme.textSecondary, fontSize: 16 }}>Unit {unitId} · {unitLabel}</Text>
                  </View>
                )}
                <View style={{ ...homeVisibility, flexDirection: 'row', paddingHorizontal: 14, paddingBottom: 10, gap: 8 }}>
                  <TouchableOpacity accessibilityLabel="Map options" onPress={() => setPanel('Map options')} style={[styles.summaryChip, { backgroundColor: theme.surfaceAlt }]}>
                    <Icon name="layers" size={18} color={theme.text} />
                    <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.text, fontWeight: '700' }}>{state.activeIncident ? 'Unit ' + (unitId ?? '') : 'On standby'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setPanel('Location history')} style={[styles.summaryChip, { flex: 1.6, backgroundColor: theme.surfaceAlt }]}>
                    <Icon name="my-location" size={18} color={offline || !gpsReady ? '#E78D15' : '#10B981'} />
                    <Text adjustsFontSizeToFit numberOfLines={1} style={{ flexShrink: 1, color: theme.text, fontWeight: '700' }}>{gpsSummary}</Text>
                  </TouchableOpacity>
                </View>

                <View style={{ marginHorizontal: full || state.activeIncident ? 0 : 14 }}>
                  <Map
                    isDarkMode={isDarkMode}
                    isFullscreen={full}
                    isActive={currentRoute === 'Home' && !state.showIncomingModal}
                    incident={state.activeIncident}
                    onToggleFullscreen={full ? handleRestoreMapSize : handleToggleMapFullscreen}
                    onRestoreSize={handleRestoreMapSize}
                    onOptions={() => setPanel('Map options')}
                    mapHeight={mapHeight}
                    isMovingBearingEnabled={isMovingBearingEnabled}
                    onMovingBearingChange={setIsMovingBearingEnabled}
                    isFollowingUser={isFollowingUser}
                    onFollowingUserChange={setIsFollowingUser}
                    markerKey={selectedMarkerKey}
                    satellite={satellite}
                    mapProvider={mapProvider}
                    onMapProviderChange={setMapProvider}
                  />
                </View>
              </View>

              {state.activeIncident && (
                <View style={[styles.sheet, homeVisibility, { backgroundColor: theme.surface }]}>
                  <View style={{ alignSelf: 'center', width: 42, height: 4, backgroundColor: theme.textSecondary, borderRadius: 4 }} />
                  <TouchableOpacity accessibilityLabel="Show incident details" onPress={() => scrollViewRef.current?.scrollTo({ y: Math.max(0, detailsYRef.current - 140) })}>
                    <Text style={{ color: theme.text, fontWeight: '700', fontSize: 16 }}>
                      <Text style={{ color: '#18BF78' }}>●  </Text>{['Active','Ongoing'].includes(trackerCurrentStatus) ? 'Responding' : trackerCurrentStatus}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', marginTop: 12 }}>
                      <View style={{ backgroundColor: theme.surfaceAlt, padding: 11, borderRadius: 12 }}>
                        <Icon name={state.activeIncident.icon || 'warning'} size={25} color={theme.text} />
                      </View>
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text numberOfLines={1} style={{ color: theme.text, fontSize: 22, fontWeight: '800' }}>{state.activeIncident.type}</Text>
                        <Text numberOfLines={1} style={{ color: theme.textSecondary }}>{state.activeIncident.location}</Text>
                      </View>
                      <Icon name="chevron-right" size={18} color={theme.textSecondary} />
                    </View>
                  </TouchableOpacity>
                  {!!routeEstimate && <Text style={{ backgroundColor: theme.surfaceAlt, padding: 10, borderRadius: 12, color: theme.text, fontWeight: '700' }}>◷   {distanceM != null && distanceM >= 10 ? 'ETA ' : ''}{routeEstimate}</Text>}
                  <View style={{ flexDirection: 'row', gap: 12 }}>
                    <TouchableOpacity style={[styles.actionButton, { backgroundColor: theme.surfaceAlt }]} onPress={handleOpenChat}>
                      <Icon name="chat" size={20} color={theme.text} />
                      <Text style={[styles.actionButtonText, { color: theme.text }]}>{chatButtonHasPeerTyping ? 'Typing…' : 'Chat'}</Text>
                      {(unreadTabs.citizen || unreadTabs.dispatcher) && <View accessible accessibilityLabel="Unread messages" style={{ backgroundColor: '#ED3047', width: 12, height: 12, borderRadius: 6 }} />}
                    </TouchableOpacity>
                    {nextStatusButton && <TouchableOpacity style={[styles.actionButton, { backgroundColor: accent }]} onPress={handleNextStatus}>
                      <Icon name="check" size={20} color="white" />
                      <Text style={styles.actionButtonText}>{nextStatusButton.label}</Text>
                    </TouchableOpacity>}
                  </View>
                </View>
              )}
              {state.activeIncident ? (
                <View onLayout={event => { detailsYRef.current = event.nativeEvent.layout.y; }} style={{ ...homeVisibility, marginHorizontal: 14, marginTop: 20, gap: 14 }}>
                  <IncidentDetails
                    incident={state.activeIncident}
                    responderName={userName}
                    isDarkMode={isDarkMode}
                  />

                  <QuickAccess
                    onOpenChat={handleOpenChat}
                    onOpenHistory={handleOpenHistory}
                    onOpenStatus={handleScrollToStatus}
                    hasUnread={unreadTabs.citizen || unreadTabs.dispatcher}
                    hasChatPeerTyping={chatButtonHasPeerTyping}
                    isDarkMode={isDarkMode}
                  />
                  <View
                    onLayout={(event) => {
                      statusTrackerYRef.current = event.nativeEvent.layout.y;
                    }}>
                    <StatusTracker
                      revision={revision}
                      incidentId={state.activeIncident.id}
                      onUpdateStatus={handleUpdateStatus}
                      isDarkMode={isDarkMode}
                    />
                  </View>

                </View>
              ) : null}
            </ScrollView>
            {full && state.activeIncident && (
              <View onLayout={event => setFooterHeight(event.nativeEvent.layout.height)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, backgroundColor: theme.surface }}>
                <TouchableOpacity onPress={handleOpenChat} accessibilityLabel="Chat" style={{ padding: 8 }}>
                  <Icon name="chat" color={theme.text} size={23} />
                </TouchableOpacity>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800', flex: 1 }}>{routeEstimate ?? state.activeIncident.type}</Text>
                {nextStatusButton && <TouchableOpacity style={[styles.actionButton, { backgroundColor: accent }]} onPress={handleNextStatus}>
                  <Text style={styles.actionButtonText}>{nextStatusButton.label}</Text>
                </TouchableOpacity>}
              </View>
            )}
            {!full && !state.activeIncident && <View style={{ flexDirection: 'row', backgroundColor: theme.surface, borderTopWidth: 1, borderColor: theme.border }}>
              {([
                ['Home', 'home', () => scrollViewRef.current?.scrollTo({ y: 0 })],
                ['Chats', 'message-outline', handleOpenChat],
                ['History', 'history', handleOpenHistory],
                ['More', 'dots-horizontal', () => setPanel('More')],
              ] as const).map(([label, icon, press]) => (
                <TouchableOpacity key={label} accessibilityRole="button" onPress={press} style={{ flex: 1, alignItems: 'center', paddingVertical: 9, gap: 3 }}>
                  <MaterialCommunityIcons name={icon} size={23} color={label === 'Home' ? accent : theme.textSecondary} />
                  <Text style={{ color: theme.text, fontSize: 12 }}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>}
            <Modal transparent visible={panel !== null} animationType="slide" onRequestClose={() => setPanel(null)}>
              <View style={{ flex: 1, backgroundColor: '#02091588', justifyContent: 'flex-end' }}>
                <TouchableOpacity accessibilityLabel="Close" style={{ flex: 1 }} onPress={() => setPanel(null)} />
                <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: '85%', flexGrow: 0, backgroundColor: theme.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}
                  contentContainerStyle={{ gap: 10, padding: 20, paddingBottom: insets.bottom + 20 }}>
                  <View style={{ alignSelf: 'center', borderRadius: 4, backgroundColor: theme.textSecondary, width: 46, height: 4 }} />
                  <Text style={{ fontSize: 24, color: theme.text, fontWeight: '800' }}>
                    {panel === 'Confirm' ? nextStatusButton?.status === 'Arrived' ? 'Confirm arrival?' : 'Confirm status update?' : panel}
                  </Text>
                  {panel === 'Confirm' && nextStatusButton && <>
                    <Text style={{ color: theme.textSecondary, fontSize: 16 }}>Mark {state.activeIncident?.type} #{state.activeIncident?.id} as {nextStatusButton.label}?</Text>
                    <View style={styles.optionPair}>
                      <TouchableOpacity onPress={() => setPanel(null)} style={[styles.actionButton, { backgroundColor: theme.surfaceAlt }]}>
                        <Text style={[styles.actionButtonText, { color: theme.text }]}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => { setPanel(null); void applyNextStatus(); }} style={[styles.actionButton, { backgroundColor: accent }]}>
                        <Text style={styles.actionButtonText}>Confirm</Text>
                      </TouchableOpacity>
                    </View>
                  </>}
                  {panel === 'More' && <>
                    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 8 }}>
                      <MaterialCommunityIcons name="account-circle" size={50} color="#3182F6" />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontWeight: '800', fontSize: 19 }}>{userName}</Text>
                        <Text style={{ color: theme.textSecondary }}>Unit {unitId} · {unitLabel}</Text>
                      </View>
                    </View>
                    {!!unitId && menuRow('My team', 'account-group', () => setPanel('My team'))}
                    {menuRow('Change marker', 'ambulance', () => { setPanel(null); navigate('MarkerSelect'); })}
                    {menuRow('Map options', 'map-outline', () => setPanel('Map options'))}
                    {menuRow('Appearance · ' + (isDarkMode ? 'Dark' : 'Light'), isDarkMode ? 'weather-night' : 'white-balance-sunny', handleToggleTheme)}
                    {menuRow('GPS status · ' + gpsSummary, 'crosshairs-gps', () => setPanel('Location history'))}
                    {menuRow('Log out', 'logout', () => { setPanel(null); handleLogout(); })}
                  </>}
                  {panel === 'My team' && !!unitId && !!currentUserId && (
                    <UnitTeam key={unitId} userId={currentUserId} unitId={unitId} dark={isDarkMode} close={() => setPanel(null)} />
                  )}
                  {panel === 'Map options' && <>
                    {section('Map engine')}
                    <View style={styles.optionPair}>
                      {choice('Google Maps', 'google-maps', mapProvider === 'google', () => setMapProvider('google'))}
                      {choice('MapLibre', 'layers-outline', mapProvider === 'maplibre', () => { setMapProvider('maplibre'); setSatellite(false); })}
                    </View>
                    {section('Map tiles')}
                    <View style={styles.optionPair}>
                      {choice('Street', 'road-variant', !satellite || mapProvider !== 'google', () => setSatellite(false))}
                      {choice('Satellite', 'satellite-variant', satellite && mapProvider === 'google', () => { setMapProvider('google'); setSatellite(true); })}
                    </View>
                    <Text style={{ color: theme.textSecondary }}>Satellite uses Google Maps.</Text>
                    {section('Travel mode')}
                    <View style={styles.optionPair}>
                      {choice('Driving', 'car-outline', routeProfile === 'driving', () => profile('driving'))}
                      {choice('Walking', 'walk', routeProfile === 'foot', () => profile('foot'))}
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      {section('Follow location')}
                      <Switch accessibilityLabel="Follow location" value={isFollowingUser} onValueChange={setIsFollowingUser} />
                    </View>
                  </>}
                  {panel === 'Location history' && <>
                    <Text style={{ color: theme.text, fontSize: 17 }}>{gpsSummary}</Text>
                    <Text style={{ color: theme.text }}>{pending == null ? 'Checking storage…' : pending + ' points pending'}</Text>
                    {lastBatch !== null && <Text style={{ color: theme.textSecondary }}>Last batch this session · {new Date(lastBatch).toLocaleTimeString()}</Text>}
                    <Text style={{ color: theme.textSecondary }}>Saved on this device. Uploads automatically when online.</Text>
                  </>}
                  {panel !== 'Confirm' && <TouchableOpacity style={{ backgroundColor: accent, padding: 16, borderRadius: 14 }} onPress={() => setPanel(null)}>
                    <Text style={{ textAlign: 'center', color: 'white', fontWeight: '800' }}>Done</Text>
                  </TouchableOpacity>}
                </ScrollView>
              </View>
            </Modal>
          </SafeAreaView>
    );
  };

  return (
    <>
      <NavigationContainer
        theme={isDarkMode ? DarkTheme : DefaultTheme}
        ref={navigationRef}
        onReady={() => {
          setIsNavigationReady(true);
          // Replay only requests made before the navigator mounted. Focus events must not navigate back.
          if (state.showChat) navigate('Chat');
          else if (state.showHistory) navigate('History');
        }}
        onStateChange={() => setCurrentRoute(navigationRef.getCurrentRoute()?.name)}>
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
                unreadTabs={chatScreenMode === 'live' ? unreadTabs : undefined}
                typingTabs={chatScreenMode === 'live' ? chatPeerTypingByTab : undefined}
                typingLabel={
                  state.activeChatTab === 'dispatcher'
                    ? 'Dispatcher is typing...'
                    : 'Citizen is typing...'
                }
                chatTabs={
                  chatScreenMode === 'live'
                    ? [
                        { key: 'dispatcher', label: 'Dispatch' },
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
                revision={revision}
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
                showBackButton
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
    </>
  );
};

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppContent />
      </ThemeProvider>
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
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 16, gap: 12 },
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
  optionPair: { flexDirection: 'row', gap: 10 },
  summaryChip: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, padding: 11, borderRadius: 13 },
  mapPanel: {
    padding: 10,
    borderWidth: 1,
    borderRadius: 22,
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
