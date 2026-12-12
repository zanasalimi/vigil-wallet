import { useAnnounceChange } from './a11y';

/**
 * Speaks a message when it changes, on iOS only. Android reads the same text through the
 * live region on the node that shows it, so the two never talk over each other.
 */
export function Announce({ message }: { message: string | null | undefined }) {
  useAnnounceChange(message);
  return null;
}
