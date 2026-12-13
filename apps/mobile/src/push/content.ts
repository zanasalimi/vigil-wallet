/**
 * The only text a notification from Vigil ever carries. It is identical for every flag and
 * both personas, so a lock screen reveals nothing about balances, addresses or counts.
 */
export const alertNotification = Object.freeze({
  title: 'Vigil',
  body: 'Vigil has a new alert',
  channelId: 'security-alerts',
  channelName: 'Security alerts',
});
