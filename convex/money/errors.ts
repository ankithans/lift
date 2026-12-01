export class StatementError extends Error {
  constructor(
    readonly code: 'password' | 'wrong-password' | 'unreadable' | 'unsupported' | 'empty' | 'too-large',
    message: string,
  ) {
    super(message);
  }
}
