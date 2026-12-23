// Metro-only compatibility for USB development. Let actual requests determine reachability.
const unknown = { type: 'unknown', isConnected: null, isInternetReachable: null };
export default {
  fetch: async () => unknown,
  addEventListener(listener) {
    listener(unknown);
    return () => {};
  },
};
