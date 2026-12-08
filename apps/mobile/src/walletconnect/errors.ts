/** The build has no valid WalletConnect project id, so the client cannot start. */
export class ProjectIdMissingError extends Error {
  constructor() {
    super('project_id_missing');
    this.name = 'ProjectIdMissingError';
  }
}
