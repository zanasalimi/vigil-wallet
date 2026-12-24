import { vaultFlowCopy } from './vaultFlows';
import { inSentence, vaultTabCopy, yourGuardian } from './vaults';

describe('a stand-in name inside a sentence', () => {
  it('drops the capital of the stand-ins and leaves real names alone', () => {
    expect(inSentence(yourGuardian)).toBe('your guardian');
    expect(inSentence('The owner')).toBe('the owner');
    expect(inSentence('Sam')).toBe('Sam');
    expect(inSentence('iPhone Pro')).toBe('iPhone Pro');
  });

  it('reads naturally in the early release copy without a name', () => {
    const text = vaultFlowCopy.earlyRelease;
    expect(text.heading(yourGuardian)).toBe('Release now with your guardian');
    expect(text.askTitle(yourGuardian)).toBe('Ask your guardian yourself');
    expect(`Hold to ${text.holdVerb(yourGuardian)}`).toBe('Hold to sign and ask your guardian');
    expect(text.stepApprove(yourGuardian)).toBe('Your guardian approves on their phone');
    expect(text.waitNote(yourGuardian, 24)).toContain('If your guardian doesn');
  });

  it('keeps a real name as typed', () => {
    expect(vaultFlowCopy.earlyRelease.heading('Sam')).toBe('Release now with Sam');
    expect(vaultFlowCopy.earlyRelease.askTitle('Sam')).toBe('Ask Sam yourself');
  });

  it('speaks of the guardian, not their phone label, in the guardian explanation', () => {
    // The guardian's label is its platform ("Android phone"), which reads wrong as a person.
    expect(vaultTabCopy.guardian.explain).toMatch(
      /^Lost your guardian's phone, or want someone else\?/,
    );
  });

  it('asks for the current guardian, as the replacement does, and promises no wait', () => {
    const text = vaultTabCopy.guardian.explain;
    expect(text).toContain('Your guardian approves the change once');
    expect(text).not.toMatch(/wait|can stop/);
  });

  it('does not say the owner is told when a guardian leaves, since nothing tells them', () => {
    const text = vaultTabCopy.detail.leaveBody('The owner');
    expect(text).toContain("Vigil doesn't tell the owner");
    expect(text).not.toContain('will be told');
  });
});

describe('the handover code', () => {
  it('sends the new guardian to the one entry that reads it', () => {
    // Join someone's vault expects a pairing invite and refuses a handover code.
    expect(vaultFlowCopy.handover.body).toContain(vaultTabCopy.guarding.guardAgain);
    expect(vaultFlowCopy.handover.body).not.toContain(vaultTabCopy.guarding.join);
  });
});
