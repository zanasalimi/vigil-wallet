/** The EAS project the push token is issued for; null until the app is linked to one. */
export function easProjectId(extra: unknown): string | null {
  if (typeof extra !== 'object' || extra === null || !('eas' in extra)) return null;
  const { eas } = extra;
  if (typeof eas !== 'object' || eas === null || !('projectId' in eas)) return null;
  return typeof eas.projectId === 'string' && eas.projectId !== '' ? eas.projectId : null;
}
