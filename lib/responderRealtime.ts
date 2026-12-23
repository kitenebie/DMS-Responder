import NetInfo from '@react-native-community/netinfo';
import Echo from 'laravel-echo';
import Pusher from 'pusher-js';
import { AppState } from 'react-native';
import { api } from '../components/lib/axios';
import { invalidateNetwork } from './Domain';

export type Change = {
  topic: string;
  unitId?: number;
  reportId?: number;
  senderId?: number;
  typing?: boolean;
  ttl?: number;
};
export type Account = { id: number; name: string; unit_id: number | null; status: string };

export function startResponderRealtime(
  userId: number,
  receive: (event: Change) => void,
  updateAccount: (account: Account) => void,
  denied: () => void
) {
  let echo: Echo<'reverb'> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let attempts = 0;
  let network = '';
  let disposed = false;

  function stop() {
    generation++;
    clearTimeout(retry);
    echo?.disconnect();
    echo = undefined;
    receive({ topic: 'disconnected' });
  }

  async function connect() {
    if (disposed) return;
    stop();
    if (!network || AppState.currentState !== 'active') return;
    const current = generation;
    const reconnect = () => {
      if (current !== generation) return;
      stop();
      if (attempts < 5) retry = setTimeout(connect, 1000 * 2 ** attempts++);
    };
    try {
      const { data, config } = await api.get('/responder/realtime');
      if (current !== generation) return;
      if (Number(data.account?.id) !== userId || data.channel !== 'mobile.' + userId) return;
      if (['disabled', 'blocked', 'declined', 'suspended'].includes(String(data.account.status).toLowerCase())) {
        denied();
        return;
      }
      updateAccount(data.account);
      const url = new URL(data.socket_url || config.baseURL);
      const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
      echo = new Echo({
        broadcaster: 'reverb',
        key: data.key,
        Pusher: 'Pusher' in Pusher ? (Pusher.Pusher as typeof Pusher) : Pusher,
        wsHost: url.hostname,
        wsPort: port,
        wssPort: port,
        wsPath: '/mobile-ws',
        forceTLS: url.protocol === 'https:',
        enabledTransports: ['ws', 'wss'],
        disableStats: true,
        withoutInterceptors: true,
        channelAuthorization: {
          customHandler({ socketId, channelName }, callback) {
            api.post('/responder/realtime/auth', { socket_id: socketId, channel_name: channelName })
              .then(({ data }) => callback(null, data))
              .catch(error => callback(error, null));
          },
        },
      });
      const subscribed = new Set<string>();
      for (const channel of [data.channel, 'mobile.catalog']) {
        echo.private(channel)
          .listen('.mobile.changed', (event: Change) => {
            if (current !== generation) return;
            if (event.topic === 'account') void connect();
            else receive(event);
          })
          .subscribed(() => {
            if (current !== generation) return;
            subscribed.add(channel);
            if (subscribed.size === 2) {
              subscribed.clear();
              attempts = 0;
              receive({ topic: 'sync' });
            }
          })
          .error(reconnect);
      }
    } catch (error: any) {
      if (current !== generation) return;
      if ([401, 403].includes(error.response?.status)) denied();
      else reconnect();
    }
  }

  const unsubscribe = NetInfo.addEventListener(state => {
    const next = state.isConnected === false ? '' : state.type;
    if (network === next) return;
    network = next;
    invalidateNetwork();
    attempts = 0;
    void connect();
  });
  const listener = AppState.addEventListener('change', () => {
    attempts = 0;
    void connect();
  });
  return () => {
    disposed = true;
    listener.remove();
    unsubscribe();
    stop();
  };
}
