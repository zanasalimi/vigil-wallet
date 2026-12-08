import type { Binding, Protection } from './signedRequest';

const maxDifficulty = 24;

interface RequestParts {
  origin: string;
  method: string;
  path: string;
  query: string;
  timestamp: bigint;
  body: ArrayBuffer;
}

/**
 * The functions of the Rust core the app calls, spelled as the contract's TypeScript surface
 * spells them. The request functions are optional so a build whose core predates them
 * reports every request as unavailable instead of failing to start.
 */
export interface CoreFunctions {
  canonicalRequest?: (parts: RequestParts) => {
    bytes: ArrayBuffer;
    requestHash: ArrayBuffer;
    nonce: string;
  };
  /**
   * The contract's function is synchronous. A core that exports it as an async function
   * keeps the search off the JavaScript thread; a synchronous one blocks it for the
   * duration, which is why the caller always awaits.
   */
  solvePow?: (requestHash: ArrayBuffer, difficulty: number) => ArrayBuffer | Promise<ArrayBuffer>;
  verifySignedResponse: (
    envelope: ArrayBuffer,
    requestHash: ArrayBuffer,
    binding: Binding,
    chainTime: bigint | undefined,
  ) => { body: ArrayBuffer };
}

export function protectionFrom(core: CoreFunctions): Protection {
  return {
    canonicalRequest(parts) {
      if (core.canonicalRequest === undefined) throw new Error('request_protection_missing');
      const { requestHash, nonce } = core.canonicalRequest(parts);
      return { requestHash, nonce };
    },
    async solvePow(requestHash, difficulty) {
      if (core.solvePow === undefined) throw new Error('request_protection_missing');
      if (difficulty > maxDifficulty) throw new Error('difficulty_too_high');
      // One turn of the event loop first, so a pending state can paint before a synchronous
      // core call takes the thread.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return core.solvePow(requestHash, difficulty);
    },
    verify(envelope, requestHash, binding) {
      return core.verifySignedResponse(envelope, requestHash, binding, undefined).body;
    },
  };
}
