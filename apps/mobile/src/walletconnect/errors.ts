/** The build has no valid WalletConnect project id, so the client cannot start. */
export class ProjectIdMissingError extends Error {
  constructor() {
    super('project_id_missing');
    this.name = 'ProjectIdMissingError';
  }
}

/** The client has no session for the topic an answer was meant for: its dapp left or it was deleted. */
export class SessionGoneError extends Error {
  constructor() {
    super('session_gone');
    this.name = 'SessionGoneError';
  }
}
