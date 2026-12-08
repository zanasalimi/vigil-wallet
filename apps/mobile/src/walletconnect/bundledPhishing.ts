import { PhishingList } from './phishing';
import snapshot from './phishingSnapshot.json';

/**
 * The lists shipped with the app. They apply from the first launch, before any sync, and carry
 * the cursor the backend continues from.
 */
export function bundledPhishingList(): PhishingList {
  return PhishingList.fromSnapshot(snapshot);
}
