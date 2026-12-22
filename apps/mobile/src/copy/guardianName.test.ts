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

  it('reads naturally in the guardian explanation', () => {
    expect(vaultTabCopy.guardian.explain(yourGuardian, 48)).toMatch(
      /^Lost your guardian's phone, or want someone else\?/,
    );
    expect(vaultTabCopy.guardian.explain('Sam', 48)).toMatch(/^Lost Sam's phone/);
  });
});
