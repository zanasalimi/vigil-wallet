import { useNetInfo } from '@react-native-community/netinfo';

/** True only when the phone knows it has no connection; an unknown state is treated as online. */
export function useOffline(): boolean {
  return useNetInfo().isConnected === false;
}
