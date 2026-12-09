import NetInfo from '@react-native-community/netinfo';

import type { ConnectivitySource } from './access';

/**
 * The device's connection as the system reports it. A link that is up but known not to reach
 * the internet counts as offline; an unknown state is not treated as an outage.
 */
export const netInfoConnectivity: ConnectivitySource = {
  subscribe: (listener) =>
    NetInfo.addEventListener((state) => {
      listener(state.isConnected !== false && state.isInternetReachable !== false);
    }),
};
