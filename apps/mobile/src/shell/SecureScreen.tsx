import { useWallet } from '../wallet/context';
import { useSecureScreen } from './useSecureScreen';

/**
 * Blocks screenshots and recording for as long as it is mounted. It lets a part of a screen that
 * only sometimes shows what is about to be signed, such as one step of a flow, opt in on its own.
 */
export function SecureScreen() {
  useSecureScreen(useWallet().vault);
  return null;
}
