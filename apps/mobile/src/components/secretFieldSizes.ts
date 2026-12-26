import { Platform } from 'react-native';

import { theme } from '../theme';

// The native field draws its own rows, so a screen has to give it room. These add up the heights
// the field lays out on both platforms, which are the design kit's: pills, the strength meter,
// rule lines with a gap between them, a line for the outcome, and the button.
const pill = theme.size['field-pill'];
const button = theme.size['button-lg'];
const meter = 17;
const ruleLine = 18;
const ruleGap = 7;
const outcomeLine = 28;
const errorLine = 20;
const belowRules = theme.space['4'];
const aboveBlock = theme.space['3'];
const aboveButton = theme.space['2'];
// SwiftUI sets the same rows a little taller than the budget above. A field given less room than
// it lays out is clipped, and a tap on the clipped part, the button, never reaches it.
const iosExtra = Platform.OS === 'ios' ? theme.space['3'] : 0;

function rules(count: number): number {
  return ruleLine * count + ruleGap * (count - 1);
}

function pair(ruleCount: number): number {
  return (
    pill * 2 +
    aboveBlock * 2 +
    meter +
    rules(ruleCount) +
    belowRules +
    outcomeLine +
    aboveButton +
    button +
    iosExtra
  );
}

/** The new password and its repeat, the meter, two rules and the button. */
export const secretPairHeight = pair(2);

/** As the pair, with the extra rule that the password must differ from the main one. */
export const secretPairDifferentHeight = pair(3);

/** The current password with its error line above a new pair of two rules. */
export const secretReplaceHeight = pill + theme.space['1.5'] * 2 + errorLine + secretPairHeight;
